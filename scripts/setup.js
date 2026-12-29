// Prepares what is not in Git: downloads go2rtc, the car detection model and Node.js for the Mac app,
// and compiles the frame decoder.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const DOWNLOADS = [
  {
    target: 'models/yolox_s.onnx',
    url: 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx',
    sha256: 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
  },
  {
    target: 'vendor/go2rtc',
    url: 'https://github.com/AlexxIT/go2rtc/releases/download/v1.11.0/go2rtc_darwin_arm64.tar.gz',
    sha256: '9f05e7997efe15305b4287894925d0c422a3b98b685f741be711f265d509dbaf',
    extract: 'go2rtc_darwin_arm64',
  },
  {
    target: 'vendor/node',
    url: 'https://nodejs.org/dist/v26.15.1/node-v26.15.1-darwin-arm64.tar.gz',
    sha256: '61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515',
    extract: 'node-v26.15.1-darwin-arm64',
  },
];

/** Skips what is already there, unless its version in DOWNLOADS has changed. */
async function download({ target, url, sha256, extract }) {
  const destination = path.join(root, target);
  const stamp = `${destination}.sha256`;
  const installed = await readFile(stamp, 'utf8').catch(() => null);
  if (installed === sha256 && existsSync(destination)) return console.log(`✓ ${target} is up to date`);

  console.log(`↓ ${target} from ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== sha256) throw new Error(`${url}: checksum mismatch, got ${actual}`);

  await mkdir(path.dirname(destination), { recursive: true });
  // Inside the project, so that the final rename is atomic.
  const temp = await mkdtemp(path.join(root, '.setup-'));
  try {
    const file = path.join(temp, 'download');
    await writeFile(file, data);
    if (extract) execFileSync('/usr/bin/tar', ['-xzf', file, '-C', temp]);
    const result = extract ? path.join(temp, extract) : file;
    await rm(destination, { recursive: true, force: true });
    await rename(result, destination);
    await writeFile(stamp, sha256);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('Xiaomi Parking Detection supports only Macs with Apple silicon');
}
await Promise.all(DOWNLOADS.map(download));
console.log('⚙ vendor/decode from mac/decode.swift');
execFileSync('npm', ['run', '--silent', 'build:decoder'], { cwd: root, stdio: 'inherit' });
