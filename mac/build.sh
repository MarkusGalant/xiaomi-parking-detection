#!/bin/bash
# Builds "dist/Xiaomi Parking Detection.app" for Apple silicon Macs and the .pkg installer
# next to it, which puts the app in /Applications for every user.
# With --dev the app saves the frames in which it finds a space to "~/Pictures/Xiaomi Parking Detection".
set -euo pipefail

DEV=NO
for option in "$@"; do
  case "$option" in
    --dev) DEV=YES ;;
    *)
      echo "Unknown option $option, only --dev is supported" >&2
      exit 1
      ;;
  esac
done

cd "$(dirname "$0")"
PROJECT="$(cd .. && pwd)"
VERSION="$(plutil -extract version raw -o - "$PROJECT/package.json")"
# Grows with every build and is shown in the app menu.
BUILD="$(date +%Y%m%d.%H%M)"
DIST="$PROJECT/dist"
NAME="$(plutil -extract CFBundleName raw -o - Info.plist)"
TARGET="$DIST/$NAME.app"
INSTALLER="$DIST/$NAME.pkg"

for needed in models/yolox_s.onnx vendor/go2rtc vendor/node node_modules; do
  if [ ! -e "$PROJECT/$needed" ]; then
    echo "Missing $needed, run: npm ci && npm run setup" >&2
    exit 1
  fi
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

APP="$WORK/app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$WORK/icon.iconset"
./compile.sh main.swift "$APP/Contents/MacOS/$NAME" &
COMPILE=$!
./compile.sh decode.swift "$PROJECT/vendor/decode"
swift icon.swift "$WORK/icon.png" "$APP/Contents/Resources/menu-bar.png"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$APP/Contents/Resources/icon.icns"
wait $COMPILE

cp Info.plist "$APP/Contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$BUILD" "$APP/Contents/Info.plist"
plutil -replace ParkingDev -bool "$DEV" "$APP/Contents/Info.plist"

# Code and model only: go2rtc.yaml with the Xiaomi login must never get in here.
INSIDE="$APP/Contents/Resources/app"
mkdir -p "$INSIDE/vendor/node/bin"
cp -R "$PROJECT"/{src,public,assets,models,package.json,package-lock.json,node_modules,LICENSE,THIRD_PARTY.md} "$INSIDE/"
cp "$PROJECT"/vendor/{go2rtc,decode} "$INSIDE/vendor/"
cp "$PROJECT/vendor/node/LICENSE" "$INSIDE/vendor/node/"
cp "$PROJECT/vendor/node/bin/node" "$INSIDE/vendor/node/bin/"
# Leaves out ESLint, Prettier and other development tools.
npm prune --prefix "$INSIDE" --omit=dev --offline --ignore-scripts --no-audit --no-fund >/dev/null
find "$INSIDE/node_modules" -type d -empty -delete
rm -rf "$INSIDE"/node_modules/onnxruntime-node/bin/napi-v*/{linux,win32}
chmod -R go+rX "$APP"

codesign --force -s - "$INSIDE/vendor/go2rtc" "$INSIDE/vendor/decode"
codesign --force -s - "$APP"

rm -rf "$DIST"
mkdir -p "$DIST" "$WORK/root"
cp -R "$APP" "$TARGET"

mv "$APP" "$WORK/root/$NAME.app"
pkgbuild --analyze --root "$WORK/root" "$WORK/components.plist" >/dev/null
# Otherwise the installer would update a copy found elsewhere instead of /Applications.
plutil -replace 0.BundleIsRelocatable -bool NO "$WORK/components.plist"
pkgbuild --root "$WORK/root" --component-plist "$WORK/components.plist" --install-location /Applications \
  --identifier local.xiaomi-parking-detection --version "$VERSION" \
  --ownership recommended "$INSTALLER" >/dev/null
echo "Done: $TARGET and $INSTALLER (version $VERSION, build $BUILD, dev: $DEV)"
