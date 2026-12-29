import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { rc4, XiaomiCloud } from '../src/camera/xiaomi.js';

/** go2rtc hides the account in the addresses it reports. */
const source = 'xiaomi://***@192.0.2.1?did=77&model=test';
const ssecurity = Buffer.from('0123456789abcdef');
let folder;
let configFile;

before(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'parking-test-'));
  configFile = path.join(folder, 'go2rtc.yaml');
  await writeFile(
    configFile,
    'api:\n  listen: ""\nxiaomi:\n  "99": other\n  "1234": V1:secret==\nstreams:\n  door:\n    - xiaomi://99:cn@192.0.2.2?did=7\n  parking:\n    - xiaomi://1234:de@192.0.2.9?did=77&model=test\n',
  );
});
after(() => rm(folder, { recursive: true, force: true }));

/** Stand-in for the Xiaomi servers. */
function fakeServers({ code = 0, expired = 0 } = {}) {
  const log = { logins: 0, commands: [] };
  const send = async (url, { headers, body } = {}) => {
    const { host, pathname } = new URL(url);
    if (pathname === '/pass/serviceLogin') {
      assert.equal(headers.cookie, 'userId=1234; passToken=V1:secret==');
      log.logins++;
      const answer = { ssecurity: ssecurity.toString('base64'), location: 'https://sts.example/1' };
      return new Response(`&&&START&&&${JSON.stringify(answer)}`);
    }
    if (pathname === '/1') return new Response(null, { status: 302, headers: { location: '/2' } });
    if (pathname === '/2') return new Response('ok', { headers: { 'set-cookie': 'serviceToken=abc=; Path=/' } });
    assert.deepEqual([host, pathname], ['de.api.io.mi.com', '/app/miotspec/prop/set']);
    assert.equal(headers.cookie, 'userId=1234; serviceToken=abc=');
    if (expired-- > 0) return new Response('', { status: 401 });
    const nonce = Buffer.from(body.get('_nonce'), 'base64');
    const key = createHash('sha256').update(ssecurity).update(nonce).digest();
    log.commands.push(JSON.parse(rc4(key, Buffer.from(body.get('data'), 'base64'))).params[0]);
    const answer = JSON.stringify({ code: 0, result: [{ code }] });
    return new Response(rc4(key, Buffer.from(answer)).toString('base64'));
  };
  return { log, cloud: new XiaomiCloud({ configFile, timeoutMs: 1_000, fetch: send }) };
}

test('rc4 skips the first 1024 bytes of the key stream (RFC 6229)', () => {
  assert.equal(
    rc4(Buffer.from('0102030405', 'hex'), Buffer.alloc(16)).toString('hex'),
    '30abbcc7c20b01609f23ee2d5f6bb7df',
  );
});

test('wakes the camera and puts it to sleep, signing in once', async () => {
  const { log, cloud } = fakeServers();
  await cloud.setAwake(source, true);
  await cloud.setAwake(source, false);
  assert.deepEqual(log, {
    logins: 1,
    commands: [
      { did: '77', siid: 2, piid: 1, value: true },
      { did: '77', siid: 2, piid: 1, value: false },
    ],
  });
});

test('signs in again when the session has expired, but only once', async () => {
  const { log, cloud } = fakeServers({ expired: 1 });
  await cloud.setAwake(source, true);
  assert.deepEqual([log.logins, log.commands.length], [2, 1]);
  await assert.rejects(fakeServers({ expired: 2 }).cloud.setAwake(source, true), /HTTP 401/);
});

test('reports a command that the camera refused and a missing login', async () => {
  await assert.rejects(fakeServers({ code: -704042011 }).cloud.setAwake(source, true), /Could not wake the camera/);
  await assert.rejects(
    fakeServers().cloud.setAwake(source.replace('did=77', 'did=5'), true),
    /Sign in to Xiaomi again/,
  );
});
