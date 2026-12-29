import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Camera and Xiaomi login. The app points this to a folder shared by all users of the computer. */
const shared = process.env.PARKING_SHARED ?? path.join(root, '.data');
const configFile = path.join(shared, 'go2rtc.yaml');
const uiPort = Number(process.env.PARKING_PORT ?? 3210);
const go2rtcPort = Number(process.env.PARKING_GO2RTC_PORT ?? 1984);

/** App settings. Times are in milliseconds. */
export const config = Object.freeze({
  /** Camera name in go2rtc (CAMERA variable); by default the one found in the Xiaomi account. */
  camera: process.env.CAMERA ?? null,
  /** The camera is woken only for a moment, once per interval, to save energy. */
  intervalMs: 30_000,
  /** Attempts and the delays between them must fit into intervalMs. */
  attempts: 2,
  retryDelayMs: 2_000,
  frameTimeoutMs: 12_000,
  /** When to show an error. The attempt goes on. Waking the camera and getting a frame takes 5 to 7 seconds. */
  slowAfterMs: 10_000,
  /** The longer side of a decoded frame, in pixels. */
  frameSize: 1920,
  decodeTimeoutMs: 10_000,
  decoder: path.join(root, 'vendor', 'decode'),
  /** Delay before the second frame that confirms a status change. */
  confirmDelayMs: 3_000,
  uiPort,
  /** Where to save the frames in which a space was found. Not saved by default. */
  photoFolder: process.env.PARKING_PHOTOS || null,
  modelFile: path.join(root, 'models', 'yolox_s.onnx'),
  /** Wakes the camera and puts it to sleep, using the login saved by go2rtc. */
  xiaomi: Object.freeze({ configFile, timeoutMs: 6_000 }),
  go2rtc: Object.freeze({
    url: `http://127.0.0.1:${go2rtcPort}`,
    binary: path.join(root, 'vendor', 'go2rtc'),
    configFile,
    /** The group may only read the shared settings, their owner may also change them. */
    configMode: process.env.PARKING_SHARED ? 0o640 : 0o600,
    startTimeoutMs: 10_000,
  }),
});
