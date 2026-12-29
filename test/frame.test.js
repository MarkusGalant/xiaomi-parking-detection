import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { config } from '../src/config.js';
import { decodeFrame, parseBmp, toAppleCompatible } from '../src/camera/frame.js';
import { CarDetector } from '../src/vision/detector.js';

test('toAppleCompatible replaces hev1 with hvc1 and keeps the input intact', () => {
  const input = Buffer.from('\0\0\0\x1cftypiso5....hev1....', 'latin1');
  assert.equal(toAppleCompatible(input).indexOf('hvc1'), input.indexOf('hev1'));
  assert.ok(input.includes('hev1'));
});

test('toAppleCompatible rejects data that is not MP4', () => {
  assert.throws(() => toAppleCompatible(Buffer.from('junkjunkjunk')), /unknown data/);
});

const skip = !existsSync(config.decoder) && 'missing decoder, run: npm run setup';

test('decodeFrame reads an H.265 frame as go2rtc sends it', { skip }, async () => {
  const mp4 = await readFile(new URL('./fixtures/frame.mp4', import.meta.url));
  assert.ok(mp4.includes('hev1'));
  const { width, height, data, offset } = parseBmp(await decodeFrame(toAppleCompatible(mp4), config));
  assert.deepEqual([width, height], [1916, 300]);
  // The leftmost car is red, the road above it is grey.
  const isRed = (x, y) => data[offset(x, y) + 2] - data[offset(x, y)] > 50;
  assert.deepEqual([isRed(150, 210), isRed(300, 30)], [true, false]);
});

const skipModel = skip || (!existsSync(config.modelFile) && 'missing model, run: npm run setup');

test('the cars are found on a frame as go2rtc sends it', { skip: skipModel }, async () => {
  const mp4 = await readFile(new URL('./fixtures/frame.mp4', import.meta.url));
  const detector = await CarDetector.load(config.modelFile);
  const { cars } = await detector.detect(await decodeFrame(toAppleCompatible(mp4), config));
  assert.equal(cars.length, 4);
});

test('decodeFrame reports a frame it cannot read', { skip }, async () => {
  await assert.rejects(decodeFrame(Buffer.from('junk'), config), /Could not read the camera frame/);
});

test('parseBmp rejects other formats', () => {
  assert.throws(() => parseBmp(Buffer.alloc(54)), /Unsupported image format/);
});
