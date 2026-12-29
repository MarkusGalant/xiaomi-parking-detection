import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeDuplicates } from '../src/vision/detector.js';
import { findFreeGaps, findRow, followRow, updateRow } from '../src/vision/parking.js';

const car = (x0, y0, x1, y1, score = 0.9) => ({ type: 'car', score, x0, y0, x1, y1 });
// Real model output for a camera frame: a red, a grey and a white car.
const red = car(0.046, 0.693, 0.192, 0.934, 0.83);
const grey = car(0.354, 0.744, 0.684, 1, 0.92);
const white = car(0.695, 0.776, 0.847, 0.999, 0.66);
const street = [grey, red, white];

test('full row: no free space', () => {
  assert.deepEqual(findFreeGaps(findRow(street), street), []);
});

test('the middle car left: there is a space between its neighbours', () => {
  const [gap, ...rest] = findFreeGaps(findRow(street), [red, white]);
  assert.deepEqual(rest, []);
  assert.ok(Math.abs(gap[0] - red.x1) < 0.01 && Math.abs(gap[1] - white.x0) < 0.01);
});

test('a gap is free from 90% of the longest car', () => {
  const withGap = (gap) => [car(0, 0.7, 0.3, 0.9), car(0.3 + gap, 0.7, 0.6 + gap, 0.9)];
  const count = (gap) => findFreeGaps(findRow(withGap(gap)), withGap(gap)).length;
  assert.deepEqual([count(0.26), count(0.28)], [0, 1]);
});

test('everyone left: the row is remembered and there is a space', () => {
  assert.equal(findFreeGaps(findRow(street), []).length, 1);
});

test('a fully visible car at the end left: there is a space', () => {
  const cars = [car(0, 0.7, 0.3, 0.9), car(0.32, 0.7, 0.6, 0.9), car(0.62, 0.7, 0.92, 0.9)];
  assert.equal(findFreeGaps(findRow(cars), cars.slice(0, 2)).length, 1);
});

test('fewer than two cars: the row is unknown', () => {
  assert.equal(findRow([]), null);
  assert.equal(findRow([grey]), null);
});

test('a car on the far road does not join the row', () => {
  const far = car(0.23, 0.33, 0.37, 0.42);
  const row = findRow([...street, far]);
  assert.deepEqual(row, findRow(street));
  assert.deepEqual(updateRow(row, [far]), row);
});

test('a parked car and one passing on the far side of the road are not a row', () => {
  // Real model output: a parked grey car and a red one driving by, seen through a balcony railing.
  assert.equal(findRow([car(0.354, 0.768, 0.582, 0.984, 0.4), car(0.281, 0.405, 0.398, 0.509, 0.69)]), null);
});

test('a better row replaces the first one, but not a line drawn by hand', () => {
  const passing = [car(0.1, 0.3, 0.2, 0.4), car(0.3, 0.3, 0.4, 0.4)];
  const row = findRow(passing);
  assert.deepEqual(followRow(row, street), findRow(street));
  assert.deepEqual(followRow(findRow(street), passing), findRow(street));
  const drawn = { ...row, carsWidth: Infinity };
  assert.deepEqual(followRow(drawn, street).line, drawn.line);
});

test('removeDuplicates keeps the most confident of equal detections', () => {
  assert.deepEqual(
    removeDuplicates([car(0, 0, 0.5, 0.5, 0.6), car(0.01, 0, 0.5, 0.5, 0.9), red]).map((c) => c.score),
    [0.9, 0.83],
  );
});
