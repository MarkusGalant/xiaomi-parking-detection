// Real model recognition on photos of parked cars, see test/fixtures/README.md.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ParkingApp } from '../src/app.js';
import { config } from '../src/config.js';
import { CarDetector } from '../src/vision/detector.js';
import { decodeFrame } from '../src/camera/frame.js';
import { findFreeGaps, findRow } from '../src/vision/parking.js';
import { isSameView } from '../src/vision/view.js';

const NAMES = ['occupied', 'free', 'empty', 'dark', 'turned'];

const fixture = (name) => fileURLToPath(new URL(`./fixtures/street/${name}.jpg`, import.meta.url));
const missing = [config.modelFile, config.decoder, ...NAMES.map(fixture)].filter((file) => !existsSync(file));
const skip = missing.length > 0 && `missing ${missing.join(', ')}`;

describe('recognition on photos', { skip }, () => {
  const results = {};

  before(async () => {
    const detector = await CarDetector.load(config.modelFile);
    for (const name of NAMES) {
      results[name] = await detector.detect(await decodeFrame(await readFile(fixture(name)), config));
    }
  });

  const hasSpace = (name, row = findRow(results[name].cars)) => findFreeGaps(row, results[name].cars).length > 0;
  const sameView = (name) => isSameView(results.occupied.view, results[name].view);

  test('occupied: all cars found, also the one behind a tree, no space', () => {
    assert.equal(results.occupied.cars.length, 4);
    assert.equal(hasSpace('occupied'), false);
  });

  test('free: same view, there is a space', () => {
    assert.equal(sameView('free'), true);
    assert.equal(hasSpace('free', findRow(results.occupied.cars)), true);
    // Also if the app was started after the car had left.
    assert.equal(hasSpace('free'), true);
  });

  test('empty: no cars, so without earlier frames the row is unknown', () => {
    assert.deepEqual(results.empty.cars, []);
    assert.equal(findRow(results.empty.cars), null);
  });

  test('dark: darkness changes neither the view nor the result', () => {
    assert.equal(sameView('dark'), true);
    assert.equal(hasSpace('dark'), false);
  });

  test('turned: the new view is noticed, still no space', () => {
    assert.equal(sameView('turned'), false);
    assert.equal(hasSpace('turned'), false);
  });

  /** Shows the images to the app in order. */
  async function play(names) {
    const queue = [...names];
    let horns = 0;
    let status;
    await new Promise((resolve) => {
      const app = new ParkingApp({
        takeFrame: async () => {
          status = app.state.status;
          if (queue.length) return queue.shift();
          app.stop();
          resolve();
          return names[0];
        },
        detect: async (name) => results[name],
        intervalMs: 1,
        confirmDelayMs: 1,
        slowAfterMs: 1_000,
        attempts: 1,
        retryDelayMs: 1,
        playSound: () => horns++,
      });
      app.start();
    });
    return { status, horns };
  }

  test('a car left: Free and a honk after every check', async () => {
    assert.deepEqual(await play(['occupied', 'occupied', 'free', 'free', 'free']), { status: 'free', horns: 2 });
  });

  test('it got dark or the camera was turned: no false honk', async () => {
    assert.deepEqual(await play(['occupied', 'occupied', 'dark', 'turned', 'turned']), {
      status: 'occupied',
      horns: 0,
    });
  });
});
