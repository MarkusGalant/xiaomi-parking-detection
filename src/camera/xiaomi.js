import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Camera Control → Switch Status: https://home.miot-spec.com/spec/chuangmi.camera.029a02 */
const POWER = { siid: 2, piid: 1 };
const LOGIN_URL = 'https://account.xiaomi.com/pass/serviceLogin?_json=true&sid=xiaomiio';
const LOGIN_PREFIX = '&&&START&&&';
const MAX_REDIRECTS = 10;

const sha1 = (text) => createHash('sha1').update(text).digest('base64');
const cloudUrl = (region) => `https://${region === 'cn' ? '' : `${region}.`}api.io.mi.com/app`;

/** RC4 without the first 1024 bytes of the key stream, as Xiaomi uses it. OpenSSL 3 no longer has RC4. */
export function rc4(key, input) {
  const state = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
  }
  const output = Buffer.alloc(input.length);
  for (let n = -1024, i = 0, j = 0; n < input.length; n++) {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    if (n >= 0) output[n] = input[n] ^ state[(state[i] + state[j]) & 255];
  }
  return output;
}

/** Signs and encrypts a request the way the Xiaomi cloud expects it. */
export function encodeRequest(path, data, ssecurity, nonce) {
  const key = createHash('sha256').update(ssecurity).update(nonce).digest();
  const encrypt = (text) => rc4(key, Buffer.from(text)).toString('base64');
  const sign = (fields) => sha1(['POST', path, ...fields, key.toString('base64')].join('&'));
  const form = { data: encrypt(data), rc4_hash__: encrypt(sign([`data=${data}`])) };
  form.signature = sign([`data=${form.data}`, `rc4_hash__=${form.rc4_hash__}`]);
  form._nonce = nonce.toString('base64');
  return { body: new URLSearchParams(form), decode: (text) => rc4(key, Buffer.from(text, 'base64')).toString() };
}

/**
 * Finds the login that go2rtc saved for a camera. go2rtc hides the account in the addresses it reports,
 * so it is looked up in its settings file by the camera ID.
 */
async function readLogin(configFile, did) {
  const settings = await readFile(configFile, 'utf8');
  const address = (settings.match(/xiaomi:\/\/[^\s"']+/g) ?? [])
    .map((url) => new URL(url))
    .find((url) => url.searchParams.get('did') === did);
  const section = settings.match(/^xiaomi:\n((?:[ \t]+.*\n?)+)/m)?.[1] ?? '';
  for (const line of section.split('\n')) {
    const [, userId, token] = line.match(/^\s+["']?(\d+)["']?:\s*["']?([^"'\s]+)/) ?? [];
    if (token && userId === address?.username) return { userId, token, region: address.password };
  }
  throw new Error('Sign in to Xiaomi again');
}

/** Wakes the camera and puts it to sleep through the Xiaomi cloud, like the switch in Xiaomi Home. */
export class XiaomiCloud {
  _configFile;
  _timeoutMs;
  _fetch;
  /** @type {{did: string, region: string, ssecurity: Buffer, cookie: string} | null} */
  _login = null;

  /** @param {{configFile: string, timeoutMs: number, fetch?: typeof fetch}} options */
  constructor({ configFile, timeoutMs, fetch: send = fetch }) {
    this._configFile = configFile;
    this._timeoutMs = timeoutMs;
    this._fetch = send;
  }

  /**
   * @param {string} source camera address from go2rtc: xiaomi://…@ip?did=…
   * @param {boolean} awake
   * @param {AbortSignal} [signal]
   */
  async setAwake(source, awake, signal) {
    const [result] = await this._setProperty(source, { ...POWER, value: awake }, signal);
    // 1 means that the command was accepted but is not confirmed yet.
    if (result?.code !== 0 && result?.code !== 1) {
      throw new Error(`Could not ${awake ? 'wake the camera' : 'put the camera to sleep'}`, { cause: result });
    }
  }

  async _setProperty(source, property, signal) {
    const did = new URL(source).searchParams.get('did');
    const data = JSON.stringify({ params: [{ did, ...property }] });
    const path = '/miotspec/prop/set';
    const limited = () => {
      const timeout = AbortSignal.timeout(this._timeoutMs);
      return signal ? AbortSignal.any([signal, timeout]) : timeout;
    };
    for (let retry = false; ; retry = true) {
      if (this._login?.did !== did) this._login = await this._signIn(did, limited());
      const { region, ssecurity, cookie } = this._login;
      const time = Buffer.alloc(4);
      time.writeUInt32BE(Math.floor(Date.now() / 60_000));
      const request = encodeRequest(path, data, ssecurity, Buffer.concat([randomBytes(8), time]));
      const response = await this._fetch(cloudUrl(region) + path, {
        method: 'POST',
        headers: { cookie },
        body: request.body,
        signal: limited(),
      });
      if (response.status === 401 && !retry) {
        this._login = null; // the session has expired
        continue;
      }
      if (!response.ok) throw new Error(`Xiaomi: HTTP ${response.status}`);
      const answer = JSON.parse(request.decode(await response.text()));
      if (answer.code !== 0) throw new Error(`Xiaomi: ${answer.message}`);
      return answer.result;
    }
  }

  /** Exchanges the saved token for a session. The token itself goes only to account.xiaomi.com. */
  async _signIn(did, signal) {
    const { userId, token, region } = await readLogin(this._configFile, did);
    const response = await this._fetch(LOGIN_URL, {
      headers: { cookie: `userId=${userId}; passToken=${token}` },
      signal,
    });
    const text = await response.text();
    const { location, ssecurity } = text.startsWith(LOGIN_PREFIX) ? JSON.parse(text.slice(LOGIN_PREFIX.length)) : {};
    if (!location || !ssecurity) throw new Error('Sign in to Xiaomi again');

    const cookies = new Map([['userId', userId]]);
    let next = location;
    for (let i = 0; next && i < MAX_REDIRECTS; i++) {
      const step = await this._fetch(next, { redirect: 'manual', signal });
      await step.arrayBuffer();
      for (const line of step.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/) ?? [];
        if (['userId', 'cUserId', 'serviceToken'].includes(name) && value) cookies.set(name, value);
      }
      const redirect = step.headers.get('location');
      next = redirect && new URL(redirect, next).href;
    }
    if (!cookies.has('serviceToken')) throw new Error('Sign in to Xiaomi again');
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    return { did, region, ssecurity: Buffer.from(ssecurity, 'base64'), cookie };
  }
}
