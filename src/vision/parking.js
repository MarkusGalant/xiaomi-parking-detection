/**
 * @typedef {import('./detector.js').Car} Car
 * @typedef {{x: number, y: number}} Point
 * @typedef {[number, number]} Interval part of the line, 0 = start, 1 = end
 * @typedef {object} Row row of parked cars
 * @property {[Point, Point]} line line through the cars
 * @property {Interval} extent part of the line where cars are or have been seen
 * @property {number | null} carLength longest visible car as a fraction of the line. The longest,
 *   because a tree or a window frame may hide parts of the others.
 * @property {number} carsWidth total width of the cars when the row was found, Infinity if set by hand
 */

const MIN_LINE = 0.05;
const MIN_LENGTH_SCORE = 0.5;
/** A gap is a free space if it is at least this part of the longest visible car: most cars are shorter. */
const MIN_GAP = 0.9;
/** How far the centre of a car may be from the line (fraction of the car height). */
const MAX_DEVIATION = 0.35;
const MAX_HEIGHT_RATIO = 2.5;
/** Rows run along the frame. A steeper line joins a parked car with one passing on the far side of the road. */
const MAX_SLOPE = 0.5;

const centre = (car) => ({ x: (car.x0 + car.x1) / 2, y: (car.y0 + car.y1) / 2 });
const height = (car) => car.y1 - car.y0;
const width = (car) => car.x1 - car.x0;

/** How much more car width a newly found row needs to replace the known one. */
const BETTER_ROW = 1.2;

function isOnLine([from, to], car) {
  const { x, y } = centre(car);
  const lineY = from.y + ((to.y - from.y) * (x - from.x)) / (to.x - from.x);
  return Math.abs(lineY - y) <= MAX_DEVIATION * height(car);
}

/** @returns {value is [Point, Point]} */
export function isLine(value) {
  const isPoint = (p) => [p?.x, p?.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1);
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every(isPoint) &&
    Math.hypot(value[1].x - value[0].x, value[1].y - value[0].y) >= MIN_LINE
  );
}

/**
 * Part of the line covered by a car.
 * @param {[Point, Point]} line
 * @param {Car} car
 * @returns {Interval | null}
 */
export function coveredInterval([from, to], car) {
  let start = 0;
  let end = 1;
  for (const [origin, delta, low, high] of [
    [from.x, to.x - from.x, car.x0, car.x1],
    [from.y, to.y - from.y, car.y0, car.y1],
  ]) {
    if (delta === 0) {
      if (origin < low || origin > high) return null;
      continue;
    }
    const a = (low - origin) / delta;
    const b = (high - origin) / delta;
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  return start < end ? [start, end] : null;
}

/**
 * Finds the main row: the line through car centres with the largest total car width on it.
 * @param {Car[]} cars
 * @returns {Row | null} null if the frame has no two cars in a row
 */
export function findRow(cars) {
  let best = null;
  let bestWidth = 0;
  for (const [i, a] of cars.entries()) {
    for (const b of cars.slice(i + 1)) {
      const [p, q] = [centre(a), centre(b)];
      const ratio = height(a) / height(b);
      const distance = Math.abs(q.x - p.x);
      if (distance < Math.min(width(a), width(b)) / 2) continue;
      if (Math.max(ratio, 1 / ratio) > MAX_HEIGHT_RATIO) continue;
      const slope = (q.y - p.y) / (q.x - p.x);
      if (Math.abs(slope) > MAX_SLOPE) continue;

      const line = [
        { x: 0, y: p.y - slope * p.x },
        { x: 1, y: p.y + slope * (1 - p.x) },
      ];
      const total = cars.filter((car) => isOnLine(line, car)).reduce((sum, car) => sum + width(car), 0);
      if (total > bestWidth) [best, bestWidth] = [line, total];
    }
  }
  return best && updateRow({ line: best, extent: [1, 0], carLength: null, carsWidth: bestWidth }, cars);
}

/**
 * Extends the row with cars from a new frame of the same view.
 * @param {Row} row
 * @param {Car[]} cars
 * @returns {Row}
 */
export function updateRow(row, cars) {
  let [start, end] = row.extent;
  let { carLength } = row;
  for (const car of cars) {
    const interval = isOnLine(row.line, car) && coveredInterval(row.line, car);
    if (!interval) continue;
    start = Math.min(start, interval[0]);
    end = Math.max(end, interval[1]);
    if (car.type === 'car' && car.score >= MIN_LENGTH_SCORE) {
      carLength = Math.max(carLength ?? 0, interval[1] - interval[0]);
    }
  }
  return { ...row, extent: [start, end], carLength };
}

/**
 * Keeps the known row, unless the frame shows a clearly better one: the first frame may have caught
 * a passing car instead of the parked ones.
 * @param {Row | null} row
 * @param {Car[]} cars
 * @returns {Row | null}
 */
export function followRow(row, cars) {
  const found = findRow(cars);
  if (!row || (found && found.carsWidth > row.carsWidth * BETTER_ROW)) return found;
  return updateRow(row, cars);
}

/**
 * @param {Row} row
 * @param {Car[]} cars
 */
export const hasCars = ({ line }, cars) => cars.some((car) => isOnLine(line, car));

/**
 * Gaps in the row that fit a car.
 * @param {Row} row
 * @param {Car[]} cars
 * @returns {Interval[]}
 */
export function findFreeGaps({ line, extent, carLength }, cars) {
  if (carLength === null) return [];
  const covered = cars
    .map((car) => coveredInterval(line, car))
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let position = extent[0];
  for (const [start, end] of [...covered, [extent[1], extent[1]]]) {
    const gapEnd = Math.min(start, extent[1]);
    if (gapEnd - position >= carLength * MIN_GAP) gaps.push([position, gapEnd]);
    position = Math.max(position, end);
  }
  return gaps;
}
