import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { decodeFrame, parseBmp, toAppleCompatible } from '../src/camera/frame.js';
import { config } from '../src/config.js';
import { savePhoto } from '../src/photos.js';

const skip = !existsSync(config.decoder) && 'missing vendor/decode';

test('a frame is saved as a full-size JPEG that the app can read again', { skip }, async () => {
  const work = await mkdtemp(path.join(tmpdir(), 'parking-test-'));
  try {
    const mp4 = await readFile(new URL('fixtures/frame.mp4', import.meta.url));
    const frame = await decodeFrame(toAppleCompatible(mp4), config);
    const folder = path.join(work, 'new', 'photos');
    const photo = await savePhoto(frame, folder);
    assert.match(path.basename(photo), /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.jpg$/);
    assert.deepEqual(await readdir(folder), [path.basename(photo)]);

    const [before, after] = [frame, await decodeFrame(await readFile(photo), config)].map(parseBmp);
    assert.deepEqual([after.width, after.height], [before.width, before.height]);
    const [x, y] = [before.width >> 1, before.height >> 1];
    for (let channel = 0; channel < 3; channel++) {
      const difference = before.data[before.offset(x, y) + channel] - after.data[after.offset(x, y) + channel];
      assert.ok(Math.abs(difference) < 16);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
