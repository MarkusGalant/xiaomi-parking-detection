# Xiaomi Parking Detection

[![CI](https://github.com/MarkusGalant/xiaomi-parking-detection/actions/workflows/ci.yml/badge.svg)](https://github.com/MarkusGalant/xiaomi-parking-detection/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS 14+, Apple silicon](https://img.shields.io/badge/platform-macOS%2014%2B%20%7C%20Apple%20silicon-lightgrey.svg)

A macOS menu bar app that watches street parking through a Xiaomi camera and plays a sound while there is
a free space.

<img src="docs/screenshot.png" width="700" alt="The app window: frames around the parked cars, a line along their row and the status Occupied" />

## Features

- **Automatic detection.** Finds the parked cars, the row they form and the gaps between them, without marking
  spaces by hand. If the camera is turned, the row is found again.
- **On-device recognition.** The neural network runs on your Mac. Frames are not sent to a recognition service.
- **Low camera usage.** The camera is woken for one short check every 30 seconds and sleeps in between.
- **Private by default.** The latest frame is kept in memory only. No photos or videos are saved.
- **Runs in the background.** Monitoring continues in the menu bar after the window is closed.
- **One setup per Mac.** All users of the Mac share the same camera and Xiaomi login.

> [!NOTE]
> This is an early version. It works with a live camera in short sessions; long unattended monitoring has not
> been tested yet.

## Requirements

- A Mac with Apple silicon and macOS 14 or later
- A Xiaomi camera [supported by go2rtc](https://github.com/AlexxIT/go2rtc/blob/master/internal/xiaomi/README.md),
  on the same network as the Mac. The app is developed and tested with the Mi 360° Home Security Camera 2K only.
- An internet connection: Xiaomi issues the camera keys for every connection

To build the app you also need [Node.js](https://nodejs.org) 22 or later and the Xcode Command Line Tools
(`xcode-select --install`).

## Installation

There is no ready-made download yet, so build the installer from source:

```bash
git clone https://github.com/MarkusGalant/xiaomi-parking-detection.git
cd xiaomi-parking-detection
npm ci
npm run setup
npm run build
npm run install:app
```

The last command opens the installer, which puts the app in `/Applications` and asks for an administrator password.

## Usage

1. Open **Xiaomi Parking Detection** and press **Check**.
2. The first time, press **Sign in to Xiaomi** and sign in under _Xiaomi_ on the page that opens. Then return to
   the app and press **Check** again.
3. Press **Start** to begin monitoring.

Closing the window keeps the app running. Click the **P** icon in the menu bar for a panel with the camera picture,
the status and the same buttons. Right-click the icon for a short menu.

The **P** has a green dot while monitoring and a red one if the camera is not available. Without monitoring it is dimmed
and has no dot. **Free** appears next to it while there is a space.

| Status   | Meaning                                                                         |
| -------- | ------------------------------------------------------------------------------- |
| Free     | There is a gap long enough for a car. A sound plays after every check.          |
| Occupied | No gap is long enough.                                                          |
| Unknown  | No row of cars has been found yet, or none of its cars is currently recognised. |
| Error    | The camera is not available or has not responded for 10 seconds.                |

### Camera placement

- Point the camera at the cars from the side, with at least two of them in view.
- Keep the view clear: railings and branches make cars harder to recognise.
- If the row is detected incorrectly, drag a line along the parking spaces on the picture.

## Limitations

- Only gaps between the outermost cars seen so far are reported, not the space beyond them.
- If every car leaves, the status is **Unknown** rather than **Free**.
- Driveways, crossings and other no-parking areas are not recognised.
- The row is detected less reliably at a sharp angle to the street.
- The camera sleeps between checks and after **Stop**, even if it was on before. While asleep, it does not record or
  detect motion.
- The app keeps the Mac from idle sleep while monitoring, but closing the lid stops the checks.

## How it works

```
wake camera → take a frame → detect cars → find their row → look for a gap → play a sound → camera sleeps
```

1. **Frame.** The app wakes the camera through the Xiaomi cloud, and [go2rtc](https://github.com/AlexxIT/go2rtc)
   takes a single frame.
2. **Cars.** [YOLOX-s](https://github.com/Megvii-BaseDetection/YOLOX), a pretrained neural network, detects cars,
   buses and trucks. It examines the whole frame and three overlapping parts of it, where partly hidden cars are
   easier to find.
3. **Row.** The app picks the line through the car centres that covers the most cars. The row is remembered until the
   camera is turned or a clearly better one is found.
4. **Gap.** A gap counts as free if it is at least 90% as long as the longest car seen in the row. Most cars are
   shorter, but a large one may not fit.
5. **Confirmation.** Passing cars can hide or reveal a gap, so every change of status is confirmed with a second frame
   3 seconds later.

## Privacy

- The Xiaomi cloud is used only to sign in, to find and connect to the camera, and to wake it and put it to sleep.
- Camera frames are not written to disk, except by the [development build](#saving-photos).
- The Xiaomi login is stored in `/Users/Shared/Xiaomi Parking Detection`. **All regular users of the Mac can read it**,
  but only the user who set it up can change it.

## Development

```bash
npm ci
npm run setup
npm start
```

`npm run setup` downloads go2rtc, the model and the bundled Node.js, verifies their checksums and compiles the frame
decoder. `npm start` runs the app in the browser and keeps its settings in `.data/`, which Git ignores.

| Command                  | Description                                                              |
| ------------------------ | ------------------------------------------------------------------------ |
| `npm start -- image.png` | Runs the app on an image instead of the camera                           |
| `npm run check`          | Runs the linters, the formatting check and the tests                     |
| `npm test`               | Runs the tests, including [real photos](test/fixtures/README.md) of cars |
| `npm run format`         | Formats the code with Prettier                                           |
| `npm run build`          | Builds the app and its installer into `dist`                             |
| `npm run build:dev`      | Builds the [development version](#saving-photos)                         |

See [package.json](package.json) for the remaining commands.

### Project structure

| Path                       | Purpose                                                  |
| -------------------------- | -------------------------------------------------------- |
| `src/main.js`              | Entry point                                              |
| `src/app.js`               | Monitoring loop, status and sound                        |
| `src/camera/`              | Camera connection, wake and sleep, frame decoding        |
| `src/vision/`              | Detection of cars, their row, free gaps and view changes |
| `src/server.js`, `public/` | Local web interface                                      |
| `mac/`                     | Native macOS shell, frame decoder, icons and installer   |
| `test/`                    | Tests and their photos                                   |

### Configuration

These environment variables apply when the app is run from source:

| Variable              | Description                                        | Default                     |
| --------------------- | -------------------------------------------------- | --------------------------- |
| `CAMERA`              | Camera name in go2rtc                              | found in the Xiaomi account |
| `PARKING_PORT`        | Port of the web interface                          | `3210`                      |
| `PARKING_GO2RTC_PORT` | Port of go2rtc                                     | `1984`                      |
| `PARKING_SHARED`      | Folder with the camera and the Xiaomi login        | `.data`                     |
| `PARKING_PHOTOS`      | Folder for [photos of free spaces](#saving-photos) | not set, nothing is saved   |

### Saving photos

To collect material for improving the detection, the development build saves one frame each time a space becomes free.
The photos are stored in `~/Pictures/Xiaomi Parking Detection` and are never deleted automatically. When running from
source, set `PARKING_PHOTOS` instead:

```bash
PARKING_PHOTOS=.data/photos npm start
```

## Contributing

Bug reports and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, in particular the
notes on photos and private data.

## License

Released under the [MIT License](LICENSE). The licenses of the bundled software are listed in
[THIRD_PARTY.md](THIRD_PARTY.md).

This project is not affiliated with or endorsed by Xiaomi.
