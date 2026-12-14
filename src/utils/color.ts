/** Tiny color helpers - no third-party color library needed. */

export type RGB = { r: number; g: number; b: number };
export type HSV = { h: number; s: number; v: number };

export const clampByte = (value: number): number =>
  Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)));

export const rgbToHex = ({ r, g, b }: RGB): string =>
  `#${[r, g, b]
    .map(channel => clampByte(channel).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;

/** h: 0-360, s/v: 0-1 -> r/g/b: 0-255 */
export function hsvToRgb(h: number, s: number, v: number): RGB {
  const hue = ((h % 360) + 360) % 360;
  const saturation = Math.max(0, Math.min(1, s));
  const value = Math.max(0, Math.min(1, v));

  const chroma = value * saturation;
  const sector = hue / 60;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));

  let r = 0;
  let g = 0;
  let b = 0;

  if (sector < 1) {
    [r, g, b] = [chroma, x, 0];
  } else if (sector < 2) {
    [r, g, b] = [x, chroma, 0];
  } else if (sector < 3) {
    [r, g, b] = [0, chroma, x];
  } else if (sector < 4) {
    [r, g, b] = [0, x, chroma];
  } else if (sector < 5) {
    [r, g, b] = [x, 0, chroma];
  } else {
    [r, g, b] = [chroma, 0, x];
  }

  const match = value - chroma;
  return {
    r: clampByte((r + match) * 255),
    g: clampByte((g + match) * 255),
    b: clampByte((b + match) * 255),
  };
}

/** r/g/b: 0-255 -> h: 0-360, s/v: 0-1 */
export function rgbToHsv({ r, g, b }: RGB): HSV {
  const red = clampByte(r) / 255;
  const green = clampByte(g) / 255;
  const blue = clampByte(b) / 255;

  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;

  let hue = 0;

  if (delta !== 0) {
    if (max === red) {
      hue = ((green - blue) / delta) % 6;
    } else if (max === green) {
      hue = (blue - red) / delta + 2;
    } else {
      hue = (red - green) / delta + 4;
    }
    hue *= 60;
    if (hue < 0) {
      hue += 360;
    }
  }

  return {
    h: hue,
    s: max === 0 ? 0 : delta / max,
    v: max,
  };
}
