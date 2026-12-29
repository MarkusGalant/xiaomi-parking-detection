// Starts the app:  node src/main.js [image]
// If an image is given, it is shown instead of the camera.
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { ParkingApp } from './app.js';
import { Camera } from './camera/camera.js';
import { decodeFrame } from './camera/frame.js';
import { Go2rtc } from './camera/go2rtc.js';
import { XiaomiCloud } from './camera/xiaomi.js';
import { config } from './config.js';
import { savePhoto } from './photos.js';
import { createServer } from './server.js';
import { CarDetector } from './vision/detector.js';

const openInBrowser = (url) => execFile('/usr/bin/open', [url], () => {});

async function main() {
  const shutdown = new AbortController();
  const { signal } = shutdown;
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => shutdown.abort());
  // The Mac app holds the other end of stdin: it closes even if the app crashes or is force quit.
  if (process.env.EXIT_WITH_PARENT) process.stdin.resume().once('close', () => shutdown.abort());

  const sample = process.argv[2] ? await decodeFrame(await readFile(process.argv[2]), config) : null;
  const go2rtc = new Go2rtc(config.go2rtc);
  const camera = new Camera(go2rtc, new XiaomiCloud(config.xiaomi), config);
  const detector = await CarDetector.load(config.modelFile);
  const app = new ParkingApp({
    ...config,
    takeFrame: sample ? async () => sample : (session) => camera.takeFrame(session),
    releaseCamera: () => camera.sleep(),
    detect: (frame) => detector.detect(frame),
    savePhoto: config.photoFolder ? (frame) => savePhoto(frame, config.photoFolder) : undefined,
    openSetup: () => openInBrowser(go2rtc.setupUrl),
  });

  const server = createServer(app);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.uiPort, '127.0.0.1', resolve);
    });
    const url = `http://127.0.0.1:${config.uiPort}`;
    console.log(`Interface: ${url}, stop with Ctrl+C`);
    if (!process.env.NO_OPEN) openInBrowser(url);
    if (!signal.aborted) await once(signal, 'abort');
  } finally {
    app.stop();
    server.close();
    server.closeAllConnections();
    go2rtc.stop();
    process.stdin.destroy();
  }
}

main().catch((error) => {
  const busy = error.code === 'EADDRINUSE';
  console.error(`Error: ${busy ? `port ${config.uiPort} is in use, is the app already running?` : error.message}`);
  process.exitCode = 1;
});
