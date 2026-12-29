import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { NoCameraError } from './camera/camera.js';
import { withRetry } from './camera/retry.js';
import { findFreeGaps, followRow, hasCars, isLine } from './vision/parking.js';
import { isSameView } from './vision/view.js';

const HORN = fileURLToPath(new URL('../assets/horn.wav', import.meta.url));

function playHorn() {
  execFile('/usr/bin/afplay', [HORN], (error) => {
    if (error) console.warn(`Could not play the horn: ${error.message}`);
  });
}

/** Once started, checks the parking periodically and honks after every check that finds a free space. */
export class ParkingApp {
  _options;
  /** @type {AbortController | null} set while monitoring or during a single check */
  _session = null;
  /** Ends when the previous session has finished and its camera is asleep. */
  _finished = Promise.resolve();
  /** Keep checking; false for a single check. */
  _repeat = false;
  _checking = false;
  /** The status comes from the latest check, not from monitoring that was stopped. */
  _hasResult = false;
  /** Interrupts the pause between checks. */
  _pause = new AbortController();
  /** Latest frame as a BMP. */
  _frame = null;
  _updatedAt = null;
  /** @type {Error | null} */
  _error = null;
  _cars = [];
  _freeGaps = [];
  /** @type {import('./vision/parking.js').Row | null} valid until the view changes */
  _row = null;
  _view = null;
  /** @type {'free' | 'occupied' | 'unknown'} */
  _status = 'unknown';
  /** Last known status, kept through camera failures: only a change is confirmed and photographed. */
  _lastKnown = 'unknown';

  /**
   * @param {object} options
   * @param {(signal: AbortSignal) => Promise<Buffer>} options.takeFrame returns a BMP
   * @param {() => Promise<void>} [options.releaseCamera] called after every check to put the camera to sleep
   * @param {(frame: Buffer) => Promise<{cars: import('./vision/detector.js').Car[], view: Float32Array}>} options.detect
   * @param {number} options.intervalMs
   * @param {number} options.confirmDelayMs
   * @param {number} options.slowAfterMs when to report that the camera is not responding
   * @param {number} options.attempts
   * @param {number} options.retryDelayMs
   * @param {() => void} [options.openSetup] opens the Xiaomi sign-in page
   * @param {() => void} [options.playSound]
   * @param {(frame: Buffer) => Promise<unknown>} [options.savePhoto] keeps the frame in which a space was found
   */
  constructor(options) {
    this._options = { playSound: playHorn, ...options };
  }

  get frame() {
    return this._frame;
  }

  get state() {
    return {
      running: this._session !== null && this._repeat,
      checking: this._checking,
      hasResult: this._hasResult,
      status: this._status,
      updatedAt: this._updatedAt,
      error: this._error?.message ?? null,
      needsSetup: this._error instanceof NoCameraError,
      row: this._row,
      cars: this._cars,
      freeGaps: this._freeGaps,
    };
  }

  openSetup() {
    this._options.openSetup?.();
  }

  /** Starts monitoring. A single check already in progress turns into monitoring. */
  start() {
    this._repeat = true;
    this._open();
  }

  /** Checks right away: skips the wait while monitoring, otherwise does a single check. */
  checkNow() {
    if (this._checking) return;
    this._error = null;
    this._hasResult = false;
    this._pause.abort();
    this._open();
  }

  stop() {
    this._session?.abort();
    this._session = null;
    this._repeat = false;
    this._checking = false;
    this._hasResult = false;
    this._status = 'unknown';
    this._error = null;
  }

  _open() {
    if (this._session) return;
    this._session = new AbortController();
    this._lastKnown = 'unknown';
    this._finished = this._loop(this._session.signal, this._finished);
  }

  /**
   * Sets the row by hand if it was found wrong. Valid until the view changes.
   * @param {[import('./vision/parking.js').Point, import('./vision/parking.js').Point]} line
   */
  setLine(line) {
    if (!isLine(line)) throw new TypeError('The line is too short or invalid');
    this._row = { line, extent: [0, 1], carLength: null, carsWidth: Infinity };
    this._lastKnown = 'unknown';
    if (this._frame && (this._session || this._hasResult)) this._setStatus(this._evaluate());
  }

  async _loop(signal, previous) {
    this._checking = true;
    await previous;
    if (signal.aborted) return;
    for (;;) {
      const startedAt = Date.now();
      this._checking = true;
      try {
        await this._check(signal);
        if (signal.aborted) return;
        this._error = null;
      } catch (error) {
        if (signal.aborted) return;
        this._error = error;
        this._status = 'unknown';
      } finally {
        await this._releaseCamera();
      }
      if (signal.aborted) return;
      this._checking = false;
      this._hasResult = true;
      if (!this._repeat) {
        this._session = null;
        return;
      }
      this._pause = new AbortController();
      const wait = Math.max(0, this._options.intervalMs - (Date.now() - startedAt));
      // Stop and Check interrupt the pause.
      await sleep(wait, undefined, { signal: AbortSignal.any([signal, this._pause.signal]) }).catch(() => {});
      if (signal.aborted) return;
    }
  }

  async _releaseCamera() {
    const { releaseCamera, attempts, retryDelayMs } = this._options;
    if (!releaseCamera) return;
    try {
      await withRetry(releaseCamera, { attempts, retryDelayMs });
    } catch (error) {
      console.warn(`Could not put the camera to sleep: ${error.message}`);
    }
  }

  async _check(signal) {
    let status = await this._observe(signal);
    // A passing car can briefly hide or reveal a space, so every change is confirmed by a second frame.
    if (status !== 'unknown' && status !== this._lastKnown) {
      await sleep(this._options.confirmDelayMs, undefined, { signal });
      const again = await this._observe(signal);
      if (again !== status) status = this._lastKnown;
    }
    if (!signal.aborted) this._setStatus(status);
  }

  async _observe(signal) {
    const { takeFrame, detect, attempts, retryDelayMs, slowAfterMs } = this._options;
    const slow = setTimeout(() => {
      if (!signal.aborted) this._error = new Error('The camera is not responding');
    }, slowAfterMs);
    let frame;
    try {
      frame = await withRetry(() => takeFrame(signal), { attempts, retryDelayMs, signal });
    } finally {
      clearTimeout(slow);
    }
    signal.throwIfAborted();
    this._error = null;
    const { cars, view } = await detect(frame);
    signal.throwIfAborted();
    if (this._view && !isSameView(this._view, view)) {
      this._row = null;
      this._lastKnown = 'unknown';
    }
    this._view = view;
    this._frame = frame;
    this._updatedAt = Date.now();
    this._cars = cars;
    return this._evaluate();
  }

  _evaluate() {
    this._row = followRow(this._row, this._cars);
    // With no car in sight it is more likely that the cars were not recognised than that all of them left.
    const isReliable = this._row?.carLength && hasCars(this._row, this._cars);
    this._freeGaps = isReliable ? findFreeGaps(this._row, this._cars) : [];
    if (!isReliable) return 'unknown';
    return this._freeGaps.length ? 'free' : 'occupied';
  }

  _setStatus(status) {
    this._status = status;
    if (status === 'unknown') return;
    if (status === 'free') this._options.playSound();
    if (status === 'free' && this._lastKnown !== 'free') {
      // Not awaited: a full disk must not delay or stop the monitoring.
      this._options
        .savePhoto?.(this._frame)
        .catch((error) => console.warn(`Could not save the photo: ${error.message}`));
    }
    this._lastKnown = status;
  }
}
