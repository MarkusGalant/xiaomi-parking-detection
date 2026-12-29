import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** go2rtc responses meaning that the camera is off or not on the network. */
const CAMERA_OFFLINE = /i\/o timeout|reconnecting|no route to host|host is down/i;

// The API listens on this computer only: it gives access to the camera and the Xiaomi account.
const defaultConfig = (host) => `api:
  listen: "${host}"
rtsp:
  listen: ""
webrtc:
  listen: ""
`;

/** Only what the app needs. Without "exec" the shared settings file cannot run commands. */
const MODULES = ['api', 'ws', 'mp4', 'xiaomi'];

/** Xiaomi servers: a camera is visible only in the region selected in Mi Home. */
const REGIONS = ['de', 'cn', 'sg', 'us', 'ru', 'i2', 'tw'];

const deviceId = (url) => new URLSearchParams(url.split('?')[1]).get('did');

/** Runs go2rtc and talks to its HTTP API. */
export class Go2rtc {
  _options;
  _process = null;

  /** @param {{url: string, binary: string, configFile: string, configMode: number, startTimeoutMs: number}} options */
  constructor(options) {
    this._options = options;
  }

  get url() {
    return this._options.url;
  }

  /**
   * Starts go2rtc unless it is already running.
   * @param {AbortSignal} [signal]
   */
  async start(signal) {
    if (await this._isReady()) return;

    const { binary, configFile, startTimeoutMs } = this._options;
    await access(binary).catch(() => {
      throw new Error(`Missing file ${binary}`);
    });
    await mkdir(path.dirname(configFile), { recursive: true });
    await this._ensureConfig();

    let failure = null;
    const overrides = JSON.stringify({ api: { listen: new URL(this.url).host }, app: { modules: MODULES } });
    this._process = spawn(binary, ['-config', configFile, '-config', overrides], {
      cwd: path.dirname(configFile),
      stdio: 'ignore',
    });
    this._process.once('error', (error) => (failure = error.message));
    this._process.once('exit', (code) => (failure ??= `exit code ${code}`));

    const deadline = Date.now() + startTimeoutMs;
    try {
      while (!failure && Date.now() < deadline) {
        await sleep(250, undefined, { signal });
        if (!failure && (await this._isReady())) return;
      }
      throw new Error(`go2rtc did not start (${failure ?? 'no response'})`);
    } catch (error) {
      this.stop(); // otherwise the next start would leave this process behind
      throw error;
    }
  }

  /** Stops go2rtc only if this app started it. */
  stop() {
    this._process?.kill();
    this._process = null;
  }

  /**
   * @param {AbortSignal} [signal]
   * @returns {Promise<string[]>} names of the added cameras
   */
  async listCameras(signal) {
    return Object.keys(await this._streams(signal)).sort();
  }

  /**
   * @param {string} name
   * @param {AbortSignal} [signal]
   * @returns {Promise<string | undefined>} address of the camera
   */
  async cameraSource(name, signal) {
    return (await this._streams(signal))[name]?.producers?.[0]?.url;
  }

  async _streams(signal) {
    const body = await this._get('/api/streams', { timeoutMs: 5_000, signal });
    return JSON.parse(body.toString()) ?? {};
  }

  /** Page where the user signs in to their own Xiaomi account. */
  get setupUrl() {
    return `${this.url}/add.html`;
  }

  /**
   * Finds a camera in the signed-in Xiaomi accounts and saves it under the given name.
   * Also refreshes its address if the router has given the camera a new one.
   * @param {string} name
   * @param {AbortSignal} [signal]
   * @returns {Promise<boolean>} whether a camera was found
   */
  async addXiaomiCamera(name, signal) {
    const options = { timeoutMs: 15_000, signal };
    const accounts = JSON.parse((await this._get('/api/xiaomi', options)).toString()) ?? [];
    const requests = accounts.flatMap((id) =>
      REGIONS.map(async (region) => {
        const body = await this._get(`/api/xiaomi?${new URLSearchParams({ id, region })}`, options);
        return JSON.parse(body.toString()).sources ?? [];
      }),
    );
    // A region without cameras responds with an error, so single failures do not matter.
    const found = (await Promise.allSettled(requests)).flatMap((result) => result.value ?? []);
    const saved = await this.cameraSource(name, signal);
    // With several cameras in the account, the saved one stays selected.
    const camera = saved ? found.find(({ url }) => deviceId(url) === deviceId(saved)) : found[0];
    if (!camera) return false;
    const query = new URLSearchParams({ name, src: camera.url });
    await this._get(`/api/streams?${query}`, { ...options, method: 'PUT' }).catch(async (error) => {
      // Users who do not own the settings cannot save them, but the address works until the app closes.
      if (!(await this.listCameras(signal)).includes(name)) throw error;
    });
    return true;
  }

  /**
   * Gets a single key frame in an MP4 container.
   * go2rtc disconnects from the camera as soon as the request ends.
   * @param {string} camera
   * @param {{timeoutMs: number, signal?: AbortSignal}} options
   * @returns {Promise<Buffer>}
   */
  fetchFrame(camera, options) {
    return this._get(`/api/frame.mp4?${new URLSearchParams({ src: camera })}`, options);
  }

  async _isReady() {
    try {
      await this.listCameras();
      return true;
    } catch {
      return false;
    }
  }

  async _ensureConfig() {
    try {
      await writeFile(this._options.configFile, defaultConfig(new URL(this.url).host), {
        flag: 'wx',
        mode: this._options.configMode,
      });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }

  async _get(pathname, { timeoutMs, signal, method = 'GET' }) {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(this.url + pathname, {
        method,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = Buffer.from(await response.arrayBuffer());
      if (!response.ok) {
        const reason = body.toString().trim() || `HTTP ${response.status}`;
        throw new Error(CAMERA_OFFLINE.test(reason) ? 'The camera is not responding' : `go2rtc: ${reason}`, {
          cause: reason,
        });
      }
      return body;
    } catch (error) {
      if (timeout.aborted && !signal?.aborted) {
        throw new Error('The camera is not responding', { cause: error });
      }
      throw error;
    }
  }
}
