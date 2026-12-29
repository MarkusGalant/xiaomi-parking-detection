import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { buffer, text } from 'node:stream/consumers';

/**
 * Prepares an MP4 for macOS: go2rtc tags H.265 as hev1, while Apple tools accept only hvc1.
 * @param {Buffer} mp4
 * @returns {Buffer} a new copy, the input is not modified
 */
export function toAppleCompatible(mp4) {
  if (mp4.toString('latin1', 4, 8) !== 'ftyp') {
    throw new Error(`Got ${mp4.length} bytes of unknown data instead of a frame`);
  }
  const result = Buffer.from(mp4);
  const tag = result.indexOf('hev1', 0, 'latin1');
  if (tag !== -1) result.write('hvc1', tag, 'latin1');
  return result;
}

/**
 * Turns an MP4 frame or an image into a BMP. Everything stays in memory.
 * @param {Buffer} input
 * @param {{decoder: string, frameSize: number, decodeTimeoutMs: number}} options
 * @returns {Promise<Buffer>}
 */
export async function decodeFrame(input, { decoder, frameSize, decodeTimeoutMs }) {
  const child = spawn(decoder, [String(frameSize)], { timeout: decodeTimeoutMs });
  child.stdin.on('error', () => {}); // the decoder may exit before reading everything
  child.stdin.end(input);
  try {
    const [output, reason, [code]] = await Promise.all([
      buffer(child.stdout),
      text(child.stderr),
      once(child, 'close'),
    ]);
    if (code !== 0) throw new Error(reason.trim() || 'the decoder was stopped');
    return output;
  } catch (cause) {
    throw new Error('Could not read the camera frame', { cause });
  }
}

/**
 * Reads the BMP made by mac/decode.swift: 32 bits per pixel in B, G, R, X order, rows from top to bottom.
 * @param {Buffer} file
 */
export function parseBmp(file) {
  const width = file.readInt32LE(18);
  const height = -file.readInt32LE(22);
  if (file.toString('latin1', 0, 2) !== 'BM' || file.readUInt16LE(28) !== 32 || height <= 0) {
    throw new Error('Unsupported image format');
  }
  const start = file.readUInt32LE(10);
  return { width, height, data: file, offset: (x, y) => start + (y * width + x) * 4 };
}
