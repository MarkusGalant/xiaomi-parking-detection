import ort from 'onnxruntime-node';
import { parseBmp } from '../camera/frame.js';
import { viewSignature } from './view.js';

const INPUT = 640; // YOLOX-s input size
const STRIDES = [8, 16, 32];
const VALUES = 85; // 4 coordinates, objectness, 80 COCO classes
const VEHICLES = new Map([
  [2, 'car'],
  [5, 'bus'],
  [7, 'truck'],
]);
/** Low on purpose: a missed car is worse than an extra one, as it gives a false "Free". */
const MIN_SCORE = 0.2;
const MAX_OVERLAP = 0.5;
const PARTS = 3;
/** A box this close to the edge of a part (fraction of its width) is a car cut in two. */
const CUT_MARGIN = 0.01;

/**
 * @typedef {{type: string, score: number, x0: number, y0: number, x1: number, y1: number}} Car
 * Coordinates are fractions of the frame width and height, 0..1.
 */

/** Fits the frame into the model input, keeping its proportions (bilinear). */
function toTensor(image) {
  const scale = Math.min(INPUT / image.width, INPUT / image.height);
  const width = Math.round(image.width * scale);
  const height = Math.round(image.height * scale);
  const plane = INPUT * INPUT;
  const tensor = new Float32Array(3 * plane).fill(114);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.max(0, (y + 0.5) / scale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.max(0, (x + 0.5) / scale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(image.width - 1, x0 + 1);
      const fx = sx - x0;
      const [a, b, c, d] = [image.offset(x0, y0), image.offset(x1, y0), image.offset(x0, y1), image.offset(x1, y1)];
      for (let channel = 0; channel < 3; channel++) {
        const top = image.data[a + channel] * (1 - fx) + image.data[b + channel] * fx;
        const bottom = image.data[c + channel] * (1 - fx) + image.data[d + channel] * fx;
        tensor[channel * plane + y * INPUT + x] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return { tensor, scale };
}

/**
 * Square-like parts of a wide frame, overlapping by about half. Cars look larger to the model there,
 * so it also finds those partly hidden by railings or trees.
 */
function split(image) {
  const width = Math.max(image.height, Math.round(image.width / 2));
  if (width >= image.width) return [];
  return Array.from({ length: PARTS }, (_, i) => {
    const left = Math.round((i * (image.width - width)) / (PARTS - 1));
    return { ...image, width, left, offset: (x, y) => image.offset(left + x, y) };
  });
}

function decode(output, image, scale) {
  const cars = [];
  let row = 0;
  for (const stride of STRIDES) {
    const cells = INPUT / stride;
    for (let gy = 0; gy < cells; gy++) {
      for (let gx = 0; gx < cells; gx++, row++) {
        const at = row * VALUES;
        for (const [id, type] of VEHICLES) {
          const score = output[at + 4] * output[at + 5 + id];
          if (score < MIN_SCORE) continue;
          const cx = ((output[at] + gx) * stride) / scale;
          const cy = ((output[at + 1] + gy) * stride) / scale;
          const w = (Math.exp(output[at + 2]) * stride) / scale;
          const h = (Math.exp(output[at + 3]) * stride) / scale;
          cars.push({
            type,
            score,
            x0: Math.max(0, (cx - w / 2) / image.width),
            y0: Math.max(0, (cy - h / 2) / image.height),
            x1: Math.min(1, (cx + w / 2) / image.width),
            y1: Math.min(1, (cy + h / 2) / image.height),
          });
        }
      }
    }
  }
  return cars;
}

const size = (c) => Math.max(0, c.x1 - c.x0) * Math.max(0, c.y1 - c.y0);

function overlap(a, b) {
  const shared = size({
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  });
  return shared / (size(a) + size(b) - shared);
}

/**
 * Removes repeated detections of the same car, keeping the most confident one.
 * @param {Car[]} cars
 */
export function removeDuplicates(cars) {
  const result = [];
  for (const car of [...cars].sort((a, b) => b.score - a.score)) {
    if (!result.some((other) => overlap(car, other) > MAX_OVERLAP)) result.push(car);
  }
  return result;
}

/** Finds cars in a frame with YOLOX-s. Everything runs on this computer. */
export class CarDetector {
  _session;

  constructor(session) {
    this._session = session;
  }

  /** @param {string} modelFile */
  static async load(modelFile) {
    return new CarDetector(await ort.InferenceSession.create(modelFile));
  }

  /**
   * @param {Buffer} frame BMP
   * @returns {Promise<{cars: Car[], view: Float32Array}>} cars and the view signature
   */
  async detect(frame) {
    const image = parseBmp(frame);
    const cars = await this._findCars(image);
    for (const part of split(image)) {
      const right = part.left + part.width;
      for (const car of await this._findCars(part)) {
        const isCut = (part.left > 0 && car.x0 < CUT_MARGIN) || (right < image.width && car.x1 > 1 - CUT_MARGIN);
        if (isCut) continue;
        const toFrame = (x) => (part.left + x * part.width) / image.width;
        cars.push({ ...car, x0: toFrame(car.x0), x1: toFrame(car.x1) });
      }
    }
    return { cars: removeDuplicates(cars), view: viewSignature(image) };
  }

  async _findCars(image) {
    const { tensor, scale } = toTensor(image);
    const [input] = this._session.inputNames;
    const [output] = this._session.outputNames;
    const result = await this._session.run({ [input]: new ort.Tensor('float32', tensor, [1, 3, INPUT, INPUT]) });
    return decode(result[output].data, image, scale);
  }
}
