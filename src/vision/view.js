const COLUMNS = 64;
const ROWS = 36;
/** Lower similarity means the camera was turned or moved. */
const MIN_SIMILARITY = 0.5;

/**
 * View signature: low-resolution edges of the scene. Edges rather than brightness,
 * so that a change of light does not count as a change of view.
 * @param {ReturnType<typeof import('../camera/frame.js').parseBmp>} image
 * @returns {Float32Array}
 */
export function viewSignature(image) {
  const grey = new Float32Array(COLUMNS * ROWS);
  const step = 4;
  for (let row = 0; row < ROWS; row++) {
    const [top, bottom] = [row, row + 1].map((n) => Math.floor((n * image.height) / ROWS));
    for (let column = 0; column < COLUMNS; column++) {
      const [left, right] = [column, column + 1].map((n) => Math.floor((n * image.width) / COLUMNS));
      let sum = 0;
      let count = 0;
      for (let y = top; y < bottom; y += step) {
        for (let x = left; x < right; x += step) {
          const at = image.offset(x, y);
          sum += image.data[at] + image.data[at + 1] + image.data[at + 2];
          count++;
        }
      }
      grey[row * COLUMNS + column] = Math.log(1 + sum / Math.max(1, count));
    }
  }
  const edges = new Float32Array(2 * (COLUMNS - 1) * (ROWS - 1));
  let i = 0;
  for (let row = 0; row < ROWS - 1; row++) {
    for (let column = 0; column < COLUMNS - 1; column++) {
      const at = row * COLUMNS + column;
      edges[i++] = grey[at + 1] - grey[at];
      edges[i++] = grey[at + COLUMNS] - grey[at];
    }
  }
  return edges;
}

/** @returns {number} 1 = same view, about 0 = a completely different one */
export function similarity(a, b) {
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / (Math.sqrt(aa * bb) || 1);
}

export const isSameView = (a, b) => similarity(a, b) >= MIN_SIMILARITY;
