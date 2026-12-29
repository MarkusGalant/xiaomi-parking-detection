import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Local time that sorts by name: 2026-01-31_18-05-09 */
function timestamp(date) {
  const two = (number) => String(number).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
  return `${day}_${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-')}`;
}

/**
 * Saves a frame as a JPEG named after the current time.
 * @param {Buffer} frame a BMP
 * @param {string} folder created if missing
 * @returns {Promise<string>} path of the photo
 */
export async function savePhoto(frame, folder) {
  await mkdir(folder, { recursive: true });
  const photo = path.join(folder, `${timestamp(new Date())}.jpg`);
  // sips, the macOS image tool, reads only files.
  const work = await mkdtemp(path.join(tmpdir(), 'parking-'));
  try {
    const source = path.join(work, 'frame.bmp');
    await writeFile(source, frame);
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', source, '--out', photo]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return photo;
}
