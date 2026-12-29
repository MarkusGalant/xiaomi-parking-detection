import { decodeFrame, toAppleCompatible } from './frame.js';

const NAME = 'parking';

/** go2rtc has no camera: nobody has signed in to Xiaomi yet. */
export class NoCameraError extends Error {
  constructor() {
    super('No camera added yet');
  }
}

/** The camera. It sleeps between checks and is connected only while a frame is being taken. */
export class Camera {
  _go2rtc;
  _cloud;
  _options;
  /** The router may have given the camera a new address, so it is looked up again after every launch. */
  _addressIsFresh = false;
  /** Address of the camera that was woken and must be put to sleep. */
  _awake = null;

  /**
   * @param {import('./go2rtc.js').Go2rtc} go2rtc
   * @param {Pick<import('./xiaomi.js').XiaomiCloud, 'setAwake'>} cloud
   * @param {{camera: string | null, frameTimeoutMs: number, decoder: string, frameSize: number, decodeTimeoutMs: number}} options
   */
  constructor(go2rtc, cloud, options) {
    this._go2rtc = go2rtc;
    this._cloud = cloud;
    this._options = options;
  }

  /**
   * Wakes the camera and takes a frame. The camera stays awake until sleep() is called.
   * @param {AbortSignal} signal
   * @returns {Promise<Buffer>} BMP
   */
  async takeFrame(signal) {
    await this._go2rtc.start(signal);
    const name = this._options.camera ?? (await this._find(signal));
    const wakeError = await this._wake(name, signal);
    const mp4 = await this._go2rtc
      .fetchFrame(name, { timeoutMs: this._options.frameTimeoutMs, signal })
      .catch((error) => {
        throw signal.aborted ? error : (wakeError ?? error);
      });
    return decodeFrame(toAppleCompatible(mp4), this._options);
  }

  /** Puts the camera to sleep if it was woken. */
  async sleep() {
    if (!this._awake) return;
    await this._cloud.setAwake(this._awake, false);
    this._awake = null;
  }

  /** @returns {Promise<Error | null>} not thrown, because the camera may already be awake */
  async _wake(name, signal) {
    const source = await this._go2rtc.cameraSource(name, signal);
    if (!source?.startsWith('xiaomi:')) return null;
    // Remembered before sending: an interrupted command may still reach the camera.
    this._awake = source;
    try {
      await this._cloud.setAwake(source, true, signal);
      return null;
    } catch (error) {
      signal.throwIfAborted();
      return error;
    }
  }

  async _find(signal) {
    // Without internet access the saved address is used.
    if (!this._addressIsFresh) {
      this._addressIsFresh = await this._go2rtc.addXiaomiCamera(NAME, signal).catch(() => false);
    }
    const names = await this._go2rtc.listCameras(signal);
    if (!names.length) throw new NoCameraError();
    return names.includes(NAME) ? NAME : names[0];
  }
}
