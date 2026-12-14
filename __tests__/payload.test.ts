import {
  BLE_CONFIG,
  bytesToBase64,
  clampSpeed,
  encodeLedState,
} from '../src/config/ble';

/**
 * Expected values below were produced outside this project with a stock
 * base64 encoder, so they check the byte layout rather than the implementation.
 */
describe('base64 encoding', () => {
  it('matches known base64 values', () => {
    expect(bytesToBase64([])).toBe('');
    expect(bytesToBase64([0, 0, 0])).toBe('AAAA');
    expect(bytesToBase64([255, 0, 0])).toBe('/wAA');
    expect(bytesToBase64([0, 255, 0])).toBe('AP8A');
    expect(bytesToBase64([0, 0, 255])).toBe('AAD/');
    expect(bytesToBase64([1, 2])).toBe('AQI=');
  });
});

describe('clampSpeed', () => {
  it('keeps speed inside 0-100 and rounds it', () => {
    expect(clampSpeed(-10)).toBe(0);
    expect(clampSpeed(0)).toBe(0);
    expect(clampSpeed(49.6)).toBe(50);
    expect(clampSpeed(100)).toBe(100);
    expect(clampSpeed(250)).toBe(100);
    expect(clampSpeed(Number.NaN)).toBe(0);
  });
});

describe('encodeLedState', () => {
  it('defaults to the 5-byte effect payload', () => {
    expect(BLE_CONFIG.payloadFormat).toBe('effect-bytes');

    const encoded = encodeLedState({
      color: { r: 255, g: 0, b: 0 },
      effect: 0,
      speed: 50,
    });

    // Static red at 50%: [mode, R, G, B, round(0.5 * 255) = 128]
    expect(encoded).toBe('AP8AAIA=');
  });

  it('carries the effect id and speed byte', () => {
    const chaseBlue = encodeLedState({
      color: { r: 0, g: 0, b: 255 },
      effect: 2,
      speed: 100,
    });
    // Chase blue at full speed: [2, 0, 0, 255, 255]
    expect(chaseBlue).toBe('AgAA//8=');

    const blinkGreen = encodeLedState({
      color: { r: 0, g: 128, b: 0 },
      effect: 1,
      speed: 0,
    });
    // Blink green at minimum speed: [1, 0, 128, 0, 0]
    expect(blinkGreen).toBe('AQCAAAA=');
  });

  it('clamps out-of-range colors and speed', () => {
    const encoded = encodeLedState({
      color: { r: 300, g: -20, b: 12.7 },
      effect: 3,
      speed: 999,
    });
    // Clamped: [3, 255, 0, 13, 255]
    expect(encoded).toBe('A/8ADf8=');
  });

  it('still supports the legacy 3-byte RGB format', () => {
    const encoded = encodeLedState(
      { color: { r: 255, g: 128, b: 0 }, effect: 2, speed: 80 },
      'rgb-bytes',
    );
    expect(encoded).toBe('/4AA');
  });

  it('still supports the CSV string format', () => {
    const encoded = encodeLedState(
      { color: { r: 255, g: 128, b: 0 }, effect: 0, speed: 50 },
      'csv-string',
    );
    // ASCII "255,128,0"
    expect(encoded).toBe('MjU1LDEyOCww');
  });
});
