import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Camera, NoCameraError } from '../src/camera/camera.js';
import { parseBmp } from '../src/camera/frame.js';
import { config } from '../src/config.js';

const skip = !existsSync(config.decoder) && 'missing decoder, run: npm run setup';
const { signal } = new AbortController();

/** Stand-in for Go2rtc. */
const fake = (cameras, mp4) => ({
  lookups: 0,
  requested: [],
  async start() {},
  async addXiaomiCamera() {
    this.lookups++;
    return true;
  },
  listCameras: async () => cameras,
  cameraSource: async () => 'xiaomi://1:de@192.0.2.1?did=2',
  async fetchFrame(name) {
    this.requested.push(name);
    return mp4;
  },
});

/** Stand-in for XiaomiCloud that remembers the commands. */
const fakeCloud = (error) => ({
  commands: [],
  async setAwake(_, awake) {
    this.commands.push(awake);
    if (error) throw error;
  },
});

test('takes a frame and looks the camera address up once per launch', { skip }, async () => {
  const go2rtc = fake(['other', 'parking'], await readFile(new URL('./fixtures/frame.mp4', import.meta.url)));
  const camera = new Camera(go2rtc, fakeCloud(), config);
  assert.equal(parseBmp(await camera.takeFrame(signal)).width, 1916);
  await camera.takeFrame(signal);
  assert.deepEqual([go2rtc.requested, go2rtc.lookups], [['parking', 'parking'], 1]);
});

test('asks to add a camera when there is none', async () => {
  await assert.rejects(new Camera(fake([]), fakeCloud(), config).takeFrame(signal), NoCameraError);
});

test('wakes the camera for a frame and puts it to sleep once', async () => {
  const go2rtc = fake(['parking']);
  const cloud = fakeCloud();
  go2rtc.fetchFrame = async () => {
    assert.deepEqual(cloud.commands, [true]);
    throw new Error('no frame');
  };
  const camera = new Camera(go2rtc, cloud, config);
  await camera.sleep();
  assert.deepEqual(cloud.commands, []);
  await assert.rejects(camera.takeFrame(signal), /no frame/);
  await camera.sleep();
  await camera.sleep();
  assert.deepEqual(cloud.commands, [true, false]);
});

test('an interrupted wake command is still followed by sleep', async () => {
  const stop = new AbortController();
  const cloud = fakeCloud();
  const camera = new Camera(fake(['parking']), cloud, config);
  const { setAwake } = cloud;
  cloud.setAwake = async (...args) => {
    await setAwake.apply(cloud, args);
    stop.abort();
    args[2]?.throwIfAborted();
  };
  await assert.rejects(camera.takeFrame(stop.signal), { name: 'AbortError' });
  await camera.sleep();
  assert.deepEqual(cloud.commands, [true, false]);
});

test('reports why the camera could not be woken only if there is no frame', { skip }, async () => {
  const cloud = fakeCloud(new Error('no internet'));
  const go2rtc = fake(['parking'], await readFile(new URL('./fixtures/frame.mp4', import.meta.url)));
  const camera = new Camera(go2rtc, cloud, config);
  assert.equal(parseBmp(await camera.takeFrame(signal)).width, 1916);
  go2rtc.fetchFrame = async () => {
    throw new Error('not responding');
  };
  await assert.rejects(camera.takeFrame(signal), /no internet/);
});
