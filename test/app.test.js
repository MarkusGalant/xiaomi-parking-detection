import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ParkingApp } from '../src/app.js';
import { createServer } from '../src/server.js';

const car = (x0, x1) => ({ type: 'car', score: 0.9, x0, y0: 0.7, x1, y1: 0.9 });
const viewA = Float32Array.of(1, 0);
const viewB = Float32Array.of(0, 1);
const all = [car(0, 0.3), car(0.32, 0.6), car(0.62, 0.92)];
const full = { cars: all, view: viewA };
const gap = { cars: [all[0], all[2]], view: viewA };
const otherView = { cars: all, view: viewB };
const empty = { cars: [], view: viewB };
const failure = new Error('failure');

const createApp = (options) =>
  new ParkingApp({
    detect: async () => full,
    playSound: () => {},
    intervalMs: 60_000,
    confirmDelayMs: 1,
    slowAfterMs: 1_000,
    attempts: 1,
    retryDelayMs: 1,
    ...options,
  });

/** Plays frames in order and returns the final status and the number of honks. */
async function play(frames, options) {
  const queue = [...frames];
  const log = [];
  let horns = 0;
  await new Promise((resolve) => {
    const app = createApp({
      takeFrame: async () => {
        log.push([app.state.status, horns]);
        if (!queue.length) {
          app.stop();
          resolve();
        }
        if (queue[0] === failure) throw queue.shift();
        return Buffer.alloc(1);
      },
      detect: async () => queue.shift(),
      intervalMs: 1,
      playSound: () => horns++,
      ...options,
    });
    app.start();
  });
  return log.at(-1);
}

test('honks after every check while there is a free space', async () => {
  assert.deepEqual(await play([full, full, gap, gap]), ['free', 1]);
  assert.deepEqual(await play([full, full, gap, gap, gap, gap]), ['free', 3]);
  assert.deepEqual(await play([full, full, gap, gap, full, full, full]), ['occupied', 1]);
});

test('saves one photo when a space is found, a failure to save does not stop monitoring', async () => {
  const photos = [];
  const savePhoto = async (frame) => {
    photos.push(frame);
    throw new Error('disk full');
  };
  assert.deepEqual(await play([full, full, gap, gap, gap, gap], { savePhoto }), ['free', 3]);
  assert.equal(photos.length, 1);
  assert.ok(Buffer.isBuffer(photos[0]));
  assert.deepEqual(await play([full, full, gap, full], { savePhoto }), ['occupied', 0]);
  assert.equal(photos.length, 1);
});

test('a single odd frame does not change the status', async () => {
  assert.deepEqual(await play([full, full, gap, full]), ['occupied', 0]);
});

test('a camera failure gives unknown and no honk', async () => {
  assert.deepEqual(await play([full, full, gap, gap, failure]), ['unknown', 1]);
  assert.deepEqual(await play([full, full, gap, gap, failure, gap]), ['free', 2]);
});

test('the row is found again after the view changes', async () => {
  assert.deepEqual(await play([full, full, otherView, otherView]), ['occupied', 0]);
  assert.deepEqual(await play([full, full, empty]), ['unknown', 0]);
});

test('no cars recognised in the row gives unknown and no honk', async () => {
  const unseen = { cars: [], view: viewA };
  assert.deepEqual(await play([full, full, unseen, unseen]), ['unknown', 0]);
  assert.deepEqual(await play([full, full, unseen, gap, gap]), ['free', 1]);
});

test('Check does a single check when stopped and skips the wait while monitoring', async () => {
  let frames = 0;
  const until = async (condition) => {
    for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(condition());
  };
  const app = createApp({
    takeFrame: async () => Buffer.of(++frames),
  });
  app.checkNow();
  assert.deepEqual([app.state.running, app.state.checking], [false, true]);
  await until(() => !app.state.checking);
  assert.deepEqual([app.state.status, app.state.hasResult, frames], ['occupied', true, 2]);

  app.start();
  await until(() => !app.state.checking);
  assert.equal(frames, 4);
  app.checkNow();
  await until(() => frames === 5 && !app.state.checking);
  assert.equal(app.state.running, true);
  app.stop();
  assert.deepEqual([app.state.running, app.state.status, app.state.hasResult], [false, 'unknown', false]);
});

test('the camera is released once after every check, also after a failure or Stop', async () => {
  const log = [];
  const releaseCamera = async () => void log.push('sleep');
  const takeFrame = async () => (log.push('frame'), Buffer.of(1));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  const app = createApp({ takeFrame, releaseCamera });
  app.checkNow();
  await settle();
  assert.deepEqual(log.splice(0), ['frame', 'frame', 'sleep']);

  const broken = createApp({ takeFrame: () => Promise.reject(failure), releaseCamera });
  broken.checkNow();
  await settle();
  assert.deepEqual([log.splice(0), broken.state.error], [['sleep'], 'failure']);

  // A new session waits until the stopped one has put the camera to sleep.
  let slow = true;
  const restarted = createApp({
    takeFrame,
    releaseCamera,
    detect: async () => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 10));
      slow = false;
      return full;
    },
  });
  restarted.start();
  await new Promise((resolve) => setTimeout(resolve, 2));
  restarted.stop();
  restarted.start();
  await settle();
  restarted.stop();
  assert.deepEqual(log, ['frame', 'sleep', 'frame', 'frame', 'sleep']);
});

test('a silent camera shows an error after slowAfterMs, a late frame clears it', async () => {
  let deliver;
  const app = createApp({
    takeFrame: () => new Promise((resolve) => (deliver = resolve)),
    slowAfterMs: 20,
  });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  app.checkNow();
  assert.equal(app.state.error, null);
  await wait(40);
  assert.deepEqual([app.state.error, app.state.checking], ['The camera is not responding', true]);
  deliver(Buffer.of(1));
  await wait(10);
  assert.equal(app.state.error, null);
  deliver(Buffer.of(2));
  await wait(10);
  assert.deepEqual([app.state.status, app.state.error], ['occupied', null]);
});

test('the server starts and stops monitoring and rejects invalid and foreign requests', async () => {
  const app = createApp({
    takeFrame: (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  });
  const server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const send = (method, path, body, headers) => fetch(url + path, { method, body, headers });
  try {
    assert.equal((await (await send('POST', '/api/start')).json()).running, true);
    assert.equal((await (await send('POST', '/api/stop')).json()).running, false);
    assert.equal((await send('PUT', '/api/line', '[{"x":0,"y":0.8},{"x":1,"y":0.8}]')).status, 200);
    assert.equal((await send('PUT', '/api/line', '[{"x":5,"y":0},{"x":1,"y":1}]')).status, 400);
    assert.equal((await send('POST', '/api/start', null, { Origin: 'https://example.com' })).status, 403);
    assert.equal((await fetch(`${url}/api/frame`)).status, 404);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
