/**
 * Single source of truth for the BLE "contract" between this app and the
 * ESP32 firmware.
 *
 * If your sketch advertises a different name / service / characteristic, or
 * expects a different byte layout, you only need to change this file.
 *
 * The UUIDs below are the ones from the Espressif / common "BLE RGB" examples:
 *   service:        4fafc201-1fb5-459e-8fcc-c5c9c331914b
 *   characteristic: beb5483e-36e1-4688-b7f5-ea07361b26a8
 *
 * The firmware must expose the characteristic as WRITE (ideally
 * "write without response") for `sendLedState` / `sendColor` to work.
 *
 * Default payload (`effect-bytes`), written on every change:
 *
 *   byte 0    byte 1   byte 2   byte 3   byte 4
 *   EFFECT    R        G        B        SPEED
 *
 * The ESP32 animates the strip locally; the phone only sends mode + color +
 * speed, so blinking/chasing keeps running even if the link goes quiet.
 */

/* eslint-disable no-bitwise -- byte packing for the base64 encoder */

import { clampByte, type RGB } from '../utils/color';

/**
 * Effect ids sent as byte 0. Keep this list in sync with the `Effect` enum in
 * the firmware sketch (see the README).
 */
export type EffectId = 0 | 1 | 2 | 3;

export type Effect = {
  id: EffectId;
  name: string;
  description: string;
};

export const EFFECTS: ReadonlyArray<Effect> = [
  { id: 0, name: 'Static', description: 'One steady color' },
  { id: 1, name: 'Blink', description: 'Flash the color on and off' },
  { id: 2, name: 'Chase', description: 'Roll the color through the spectrum' },
  { id: 3, name: 'Breathe', description: 'Fade the color gently in and out' },
];

export const DEFAULT_EFFECT: EffectId = 0;

/** Speed is a percentage in the app and one byte on the wire. */
export const MIN_SPEED = 0;
export const MAX_SPEED = 100;
export const DEFAULT_SPEED = 50;

/** Full LED state: the app always sends all of it, so nothing goes stale. */
export type LedState = {
  color: RGB;
  effect: EffectId;
  /** 0-100, higher is faster. Encoded as `round(speed / 100 * 255)`. */
  speed: number;
};

/**
 * How the state is packed into the characteristic value.
 *
 * - 'effect-bytes' -> 5 raw bytes, e.g. chase in red at 50% = [0x02, 0xFF, 0x00, 0x00, 0x80]
 *                     (required for Blink / Chase / Breathe)
 * - 'rgb-bytes'    -> 3 raw bytes, e.g. red = [0xFF, 0x00, 0x00]
 *                     (classic NeoPixel/ESP32 sketches, but static color only)
 * - 'csv-string'   -> ASCII "R,G,B", e.g. red = "255,0,0"
 *                     (static color only)
 *
 * Pick the one that matches your firmware. If you change this, also check
 * `encodeLedState` below - that is the only place the format is applied.
 */
export type PayloadFormat = 'effect-bytes' | 'rgb-bytes' | 'csv-string';

export const BLE_CONFIG = {
  /** Devices whose advertised name starts with this are shown by the scan. */
  deviceNamePrefix: 'ESP32-RGB',

  /** Service that identifies our LED controller (also used as a scan filter). */
  serviceUUID: '4fafc201-1fb5-459e-8fcc-c5c9c331914b',

  /** Writable characteristic that receives the color payload. */
  characteristicUUID: 'beb5483e-36e1-4688-b7f5-ea07361b26a8',

  /** Byte layout written to the characteristic. See PayloadFormat above. */
  payloadFormat: 'effect-bytes' as PayloadFormat,

  /** Give up scanning after this long so the radio (and battery) can rest. */
  scanDurationMs: 12_000,

  /** Connection + service discovery timeout. */
  connectTimeoutMs: 10_000,

  /**
   * Minimum time between characteristic writes.
   *
   * The color picker can fire dozens of updates per second while a finger is
   * dragging. A BLE link (and the ESP32) cannot keep up with that, so we only
   * send the *latest* state at most once per this window (~8 writes/second).
   */
  writeThrottleMs: 120,
} as const;

/** Keep a speed value inside 0-100 and make it a whole number. */
export const clampSpeed = (value: number): number =>
  Math.max(
    MIN_SPEED,
    Math.min(MAX_SPEED, Math.round(Number.isFinite(value) ? value : 0)),
  );

const asciiToBytes = (text: string): number[] =>
  Array.from(text, char => char.charCodeAt(0) & 0xff);

/**
 * Turn a full LED state into the base64 string required by
 * `writeCharacteristicWithoutResponseForDevice`.
 *
 * BLE writes are binary, but the JS bridge only moves strings, so
 * react-native-ble-plx expects the value to be base64 encoded.
 *
 * `format` is injectable for tests; normal callers use `BLE_CONFIG`.
 */
export function encodeLedState(
  { color, effect, speed }: LedState,
  format: PayloadFormat = BLE_CONFIG.payloadFormat,
): string {
  const r = clampByte(color.r);
  const g = clampByte(color.g);
  const b = clampByte(color.b);

  switch (format) {
    case 'effect-bytes':
      return bytesToBase64([
        effect & 0xff,
        r,
        g,
        b,
        Math.round((clampSpeed(speed) / MAX_SPEED) * 255),
      ]);
    case 'csv-string':
      return bytesToBase64(asciiToBytes(`${r},${g},${b}`));
    default:
      return bytesToBase64([r, g, b]);
  }
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Minimal, dependency-free base64 encoder for byte arrays.
 * (Small enough that we do not need an extra package just for this.)
 */
export function bytesToBase64(bytes: number[]): string {
  let output = '';

  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 0xff;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] & 0xff : 0;
    const b2 = hasB2 ? bytes[i + 2] & 0xff : 0;

    output += BASE64_ALPHABET[b0 >> 2];
    output += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    output += hasB1 ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    output += hasB2 ? BASE64_ALPHABET[b2 & 0x3f] : '=';
  }

  return output;
}
