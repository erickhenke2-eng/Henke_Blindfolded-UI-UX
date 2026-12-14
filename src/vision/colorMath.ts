import { BlindfoldError } from '../types.js';

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface XyzColor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface LabColor {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

export interface LabChannels {
  readonly width: number;
  readonly height: number;
  readonly l: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

// D65 reference white point (CIE 1931 2-degree observer)
const D65_XN = 0.95047;
const D65_YN = 1.0;
const D65_ZN = 1.08883;

// CIE standard constants: epsilon = (6/29)^3, kappa = (29/3)^3
const CIE_EPSILON = 216 / 24389;
const CIE_KAPPA = 24389 / 27;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

/**
 * Converts an 8-bit sRGB channel [0..255] to linear RGB [0..1] per IEC 61966-2-1 / WCAG 2.1.
 */
export function srgbChannelToLinear(channel8Bit: number): number {
  const c = clamp(channel8Bit, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Computes WCAG 2.1 relative luminance in [0..1].
 */
export function relativeLuminance(r: number, g: number, b: number): number {
  const rl = srgbChannelToLinear(r);
  const gl = srgbChannelToLinear(g);
  const bl = srgbChannelToLinear(b);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

/**
 * Computes exact WCAG 2.1 contrast ratio: (L1 + 0.05) / (L2 + 0.05) in [1..21].
 */
export function wcagContrastRatio(c1: RgbColor, c2: RgbColor): number {
  const l1 = relativeLuminance(c1.r, c1.g, c1.b);
  const l2 = relativeLuminance(c2.r, c2.g, c2.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Converts 8-bit sRGB [0..255] to CIE XYZ (D65, Y=1.0).
 */
export function srgbToXyzD65(r: number, g: number, b: number): XyzColor {
  const rl = srgbChannelToLinear(r);
  const gl = srgbChannelToLinear(g);
  const bl = srgbChannelToLinear(b);

  return {
    x: 0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl,
    y: 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl,
    z: 0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl,
  };
}

function labTransfer(t: number): number {
  return t > CIE_EPSILON ? Math.cbrt(t) : (CIE_KAPPA * t + 16) / 116;
}

/**
 * Converts CIE XYZ (D65) to CIELAB (L*, a*, b*).
 */
export function xyzD65ToLab(xyz: XyzColor): LabColor {
  const fx = labTransfer(xyz.x / D65_XN);
  const fy = labTransfer(xyz.y / D65_YN);
  const fz = labTransfer(xyz.z / D65_ZN);

  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/**
 * Converts 8-bit sRGB [0..255] directly to CIELAB (L*, a*, b*).
 */
export function srgbToLab(r: number, g: number, b: number): LabColor {
  return xyzD65ToLab(srgbToXyzD65(r, g, b));
}

/**
 * Computes Euclidean CIE76 Delta-E distance between two CIELAB colors.
 */
export function deltaE76(lab1: LabColor, lab2: LabColor): number {
  return Math.hypot(lab1.l - lab2.l, lab1.a - lab2.a, lab1.b - lab2.b);
}

/**
 * Computes CIELAB chroma magnitude C* = sqrt(a*^2 + b*^2).
 */
export function labChroma(lab: LabColor): number {
  return Math.hypot(lab.a, lab.b);
}

/**
 * Precomputed 256-entry sRGB [0..255] -> linear [0..1] lookup table for fast image conversion.
 */
const SRGB_LINEAR_LUT = Float64Array.from({ length: 256 }, (_, i) =>
  srgbChannelToLinear(i),
);

/**
 * Converts an RGBA pixel buffer into planar CIELAB Float32Array channels (L*, a*, b*).
 */
export function rgbaToLabChannels(
  rgba: Uint8Array | Buffer,
  width: number,
  height: number,
): LabChannels {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Invalid RGBA buffer for ${width}x${height} Lab conversion (length=${rgba.length}).`,
    );
  }

  const pixelCount = width * height;
  const lArr = new Float32Array(pixelCount);
  const aArr = new Float32Array(pixelCount);
  const bArr = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const rawR = rgba[idx] ?? 0;
    const rawG = rgba[idx + 1] ?? 0;
    const rawB = rgba[idx + 2] ?? 0;
    const alpha = (rgba[idx + 3] ?? 255) / 255;

    let rl: number;
    let gl: number;
    let bl: number;

    if (alpha >= 1) {
      rl = SRGB_LINEAR_LUT[rawR] ?? 0;
      gl = SRGB_LINEAR_LUT[rawG] ?? 0;
      bl = SRGB_LINEAR_LUT[rawB] ?? 0;
    } else {
      rl = srgbChannelToLinear(rawR * alpha);
      gl = srgbChannelToLinear(rawG * alpha);
      bl = srgbChannelToLinear(rawB * alpha);
    }

    const x = 0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl;
    const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
    const z = 0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl;

    const fx = labTransfer(x / D65_XN);
    const fy = labTransfer(y / D65_YN);
    const fz = labTransfer(z / D65_ZN);

    lArr[i] = 116 * fy - 16;
    aArr[i] = 500 * (fx - fy);
    bArr[i] = 200 * (fy - fz);
  }

  return { width, height, l: lArr, a: aArr, b: bArr };
}

/**
 * Generates a normalized 1D Gaussian kernel: exp(-x^2 / (2 * sigma^2)).
 */
export function createGaussianKernel1D(
  sigma: number,
  radius?: number,
): Float32Array {
  if (!Number.isFinite(sigma) || sigma < 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Gaussian sigma must be finite and >= 0 (received ${sigma}).`,
    );
  }
  if (sigma === 0) {
    return new Float32Array([1]);
  }

  const r =
    radius !== undefined
      ? Math.max(0, Math.floor(radius))
      : Math.max(1, Math.ceil(sigma * 3));
  const size = 2 * r + 1;
  const kernel = new Float32Array(size);
  const twoSigmaSq = 2 * sigma * sigma;
  let sum = 0;

  for (let offset = -r; offset <= r; offset++) {
    const w = Math.exp(-(offset * offset) / twoSigmaSq);
    kernel[offset + r] = w;
    sum += w;
  }

  if (sum > 0) {
    for (let i = 0; i < size; i++) {
      kernel[i] = (kernel[i] ?? 0) / sum;
    }
  }

  return kernel;
}

/**
 * Exact separable 2D Gaussian blur on a single Float32Array channel with edge clamping.
 */
export function gaussianBlur2D(
  channel: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  if (width <= 0 || height <= 0 || channel.length !== width * height) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Invalid channel dimensions for gaussianBlur2D: ${width}x${height}, length=${channel.length}`,
    );
  }

  if (sigma === 0) {
    return new Float32Array(channel);
  }

  const kernel = createGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;
  const temp = new Float32Array(width * height);
  const out = new Float32Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = clamp(x + k, 0, width - 1);
        acc += (channel[rowOffset + sx] ?? 0) * (kernel[k + radius] ?? 0);
      }
      temp[rowOffset + x] = acc;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = clamp(y + k, 0, height - 1);
        acc += (temp[sy * width + x] ?? 0) * (kernel[k + radius] ?? 0);
      }
      out[rowOffset + x] = acc;
    }
  }

  return out;
}
