import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Go2rtc } from '../src/camera/go2rtc.js';

/** Runs an action against a stand-in for go2rtc. */
async function withFake({ accounts, sources = {}, saved, saveStatus = 200 }, action) {
  const streams = saved ? { parking: saved } : {};
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const send = (status, body) => response.writeHead(status).end(JSON.stringify(body));
    if (pathname === '/api/xiaomi') {
      if (!searchParams.has('id')) return send(200, accounts);
      const found = sources[searchParams.get('region')];
      return found ? send(200, { sources: found }) : send(500, 'no cameras');
    }
    if (request.method === 'PUT') {
      streams[searchParams.get('name')] = searchParams.get('src');
      return send(saveStatus, {});
    }
    const list = Object.entries(streams).map(([name, url]) => [name, { producers: [{ url }] }]);
    return send(200, Object.fromEntries(list));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await action(new Go2rtc({ url: `http://127.0.0.1:${server.address().port}` }), streams);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const camera = { name: 'Balcony', url: 'xiaomi://1:de@192.0.2.1?did=2' };

test('adds the camera found in any region of the Xiaomi account', () =>
  withFake({ accounts: ['1'], sources: { de: [camera] } }, async (go2rtc, streams) => {
    assert.equal(await go2rtc.addXiaomiCamera('parking'), true);
    assert.deepEqual(streams, { parking: camera.url });
  }));

test('reports that there is no camera before anyone signs in', () =>
  withFake({ accounts: null }, async (go2rtc, streams) => {
    assert.equal(await go2rtc.addXiaomiCamera('parking'), false);
    assert.deepEqual(streams, {});
  }));

test('works for users who may only read the shared settings', () =>
  withFake({ accounts: ['1'], sources: { cn: [camera] }, saveStatus: 400 }, async (go2rtc) => {
    assert.equal(await go2rtc.addXiaomiCamera('parking'), true);
  }));

test('keeps the saved camera when the account has several, updating its address', () => {
  const other = { name: 'Door', url: 'xiaomi://1:de@192.0.2.9?did=7' };
  const saved = 'xiaomi://1:de@192.0.2.50?did=2';
  return withFake({ accounts: ['1'], sources: { de: [other, camera] }, saved }, async (go2rtc, streams) => {
    assert.equal(await go2rtc.addXiaomiCamera('parking'), true);
    assert.deepEqual(streams, { parking: camera.url });
  });
});
