import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import {
  computeDHash64,
  hammingDistance64,
} from '../jail/PixelDiffAndLoopDetector.js';
import { BlindfoldError, type RgbaColor } from '../types.js';
import {
  drawLineH,
  drawLineV,
  drawTextOnPng,
} from '../utils/bitmapFont.js';
import {
  clamp,
  gaussianBlur2D,
  rgbaToLabChannels,
} from './colorMath.js';
import {
  classifyPointQuadrant,
  type ScreenQuadrant,
} from './QuadrantScanTax.js';

export type SquintFlag = 'PRIMARY_CTA_LOST_IN_SQUINT';

export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SaliencyPeak {
  readonly rank: number;
  readonly x: number;
  readonly y: number;
  readonly boundingBox: BoundingBox;
  readonly score0to100: number;
  readonly luminanceContrast: number;
  readonly chrominancePopout: number;
  readonly quadrant: ScreenQuadrant;
}

export interface SquintAnalysisOptions {
  readonly topK?: number;
  readonly downsampleMaxWidth?: number;
}

export interface SquintAnalysisResult {
  readonly width: number;
  readonly height: number;
  readonly dHash: string;
  readonly blurSigma: number;
  readonly squintPngBuffer: Buffer;
  readonly saliencyPngBuffer: Buffer;
  readonly downsampleWidth: number;
  readonly downsampleHeight: number;
  readonly peaks: readonly SaliencyPeak[];
  readonly maxRawSaliency: number;
}

export interface PrimaryCtaSquintEvaluation {
  readonly matched: boolean;
  readonly matchedPeakRanks: readonly number[];
  readonly topPeakRanks: readonly number[];
  readonly flags: readonly SquintFlag[];
  readonly summary: string;
}

export interface SquintGateState {
  readonly hammingThreshold: number;
  readonly squintedHashes: readonly string[];
}

export const SQUINT_DHASH_HAMMING_THRESHOLD = 4;

const DHASH_HEX_REGEX = /^[0-9a-f]{16}$/i;

function resolveDHashInput(frameOrDHash: Buffer | string): string {
  if (typeof frameOrDHash === 'string') {
    if (!DHASH_HEX_REGEX.test(frameOrDHash)) {
      throw new BlindfoldError(
        'ERR_INVALID_IMAGE',
        `Invalid 64-bit hex dHash string: "${frameOrDHash}"`,
      );
    }
    return frameOrDHash.toLowerCase();
  }
  return computeDHash64(frameOrDHash);
}

export class SquintGate {
  private readonly hammingThreshold: number;
  private readonly squintedHashes: string[];

  constructor(initialState?: Partial<SquintGateState>) {
    this.hammingThreshold =
      initialState?.hammingThreshold ?? SQUINT_DHASH_HAMMING_THRESHOLD;
    this.squintedHashes = Array.isArray(initialState?.squintedHashes)
      ? initialState.squintedHashes.map((h) => h.toLowerCase())
      : [];
  }

  public static fromState(state: SquintGateState): SquintGate {
    return new SquintGate(state);
  }

  public static load(filePath: string): SquintGate {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return new SquintGate();
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw) as SquintGateState;
    return new SquintGate(parsed);
  }

  public save(filePath: string): void {
    const resolved = path.resolve(filePath);
    const dir = path.dirname(resolved);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `${path.basename(resolved)}.${process.pid}.${crypto.randomUUID()}.tmp`,
    );
    fs.writeFileSync(
      tmpPath,
      `${JSON.stringify(this.getState(), null, 2)}\n`,
      'utf8',
    );
    fs.renameSync(tmpPath, resolved);
  }

  public getState(): SquintGateState {
    return {
      hammingThreshold: this.hammingThreshold,
      squintedHashes: [...this.squintedHashes],
    };
  }

  public recordSquint(frameOrDHash: Buffer | string): string {
    const dHash = resolveDHashInput(frameOrDHash);
    const alreadyCovered = this.squintedHashes.some(
      (seen) => hammingDistance64(dHash, seen) <= this.hammingThreshold,
    );
    if (!alreadyCovered) {
      this.squintedHashes.push(dHash);
    }
    return dHash;
  }

  public hasSquinted(frameOrDHash: Buffer | string): boolean {
    const dHash = resolveDHashInput(frameOrDHash);
    return this.squintedHashes.some(
      (seen) => hammingDistance64(dHash, seen) <= this.hammingThreshold,
    );
  }

  public assertCanLook(frameOrDHash: Buffer | string): string {
    const dHash = resolveDHashInput(frameOrDHash);
    if (!this.hasSquinted(dHash)) {
      throw new BlindfoldError(
        'ERR_SQUINT_REQUIRED_FIRST',
        `1st-visit biological squint test is required before look() on screen dHash=${dHash} (threshold <= ${this.hammingThreshold}).`,
        {
          dHash,
          hammingThreshold: this.hammingThreshold,
          knownScreenCount: this.squintedHashes.length,
        },
      );
    }
    return dHash;
  }
}

function heatmapColor(norm: number): RgbaColor {
  const t = clamp(norm, 0, 1);
  if (t < 0.25) {
    const k = t / 0.25;
    return {
      r: 12,
      g: Math.round(30 + 160 * k),
      b: Math.round(110 + 145 * k),
      a: 255,
    };
  }
  if (t < 0.55) {
    const k = (t - 0.25) / 0.3;
    return {
      r: Math.round(12 + 240 * k),
      g: Math.round(190 + 55 * k),
      b: Math.round(255 * (1 - k)),
      a: 255,
    };
  }
  if (t < 0.8) {
    const k = (t - 0.55) / 0.25;
    return {
      r: 255,
      g: Math.round(245 - 125 * k),
      b: 10,
      a: 255,
    };
  }
  const k = (t - 0.8) / 0.2;
  return {
    r: 255,
    g: Math.round(120 * (1 - k)),
    b: Math.round(10 + 40 * k),
    a: 255,
  };
}

function sampleBilinear(
  grid: Float32Array,
  gw: number,
  gh: number,
  u: number,
  v: number,
): number {
  const fx = clamp(u * gw - 0.5, 0, gw - 1);
  const fy = clamp(v * gh - 0.5, 0, gh - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const v00 = grid[y0 * gw + x0] ?? 0;
  const v10 = grid[y0 * gw + x1] ?? 0;
  const v01 = grid[y1 * gw + x0] ?? 0;
  const v11 = grid[y1 * gw + x1] ?? 0;

  const top = v00 * (1 - tx) + v10 * tx;
  const bot = v01 * (1 - tx) + v11 * tx;
  return top * (1 - ty) + bot * ty;
}

function drawBoxOutline(
  png: PNG,
  x: number,
  y: number,
  width: number,
  height: number,
  color: RgbaColor,
  thickness = 2,
): void {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.floor(x + width - 1);
  const y1 = Math.floor(y + height - 1);
  for (let t = 0; t < thickness; t++) {
    drawLineH(png, x0 + t, x1 - t, y0 + t, color);
    drawLineH(png, x0 + t, x1 - t, y1 - t, color);
    drawLineV(png, x0 + t, y0 + t, y1 - t, color);
    drawLineV(png, x1 - t, y0 + t, y1 - t, color);
  }
}

function renderSaliencyOverlayPng(
  srcPng: PNG,
  normSaliency: Float32Array,
  dsW: number,
  dsH: number,
  peaks: readonly SaliencyPeak[],
): Buffer {
  const w = srcPng.width;
  const h = srcPng.height;
  const outPng = new PNG({ width: w, height: h });

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const s = clamp(sampleBilinear(normSaliency, dsW, dsH, u, v), 0, 1);
      const idx = (y * w + x) * 4;
      const sr = (srcPng.data[idx] ?? 0) * 0.45;
      const sg = (srcPng.data[idx + 1] ?? 0) * 0.45;
      const sb = (srcPng.data[idx + 2] ?? 0) * 0.45;
      const heat = heatmapColor(s);
      const alpha = clamp(0.18 + s * 0.72, 0.18, 0.9);

      outPng.data[idx] = Math.round(sr * (1 - alpha) + heat.r * alpha);
      outPng.data[idx + 1] = Math.round(sg * (1 - alpha) + heat.g * alpha);
      outPng.data[idx + 2] = Math.round(sb * (1 - alpha) + heat.b * alpha);
      outPng.data[idx + 3] = 255;
    }
  }

  const boxColor: RgbaColor = { r: 255, g: 245, b: 120, a: 255 };
  const textColor: RgbaColor = { r: 255, g: 255, b: 255, a: 255 };
  for (const peak of peaks) {
    const b = peak.boundingBox;
    drawBoxOutline(outPng, b.x, b.y, b.width, b.height, boxColor, 2);
    const labelX = clamp(b.x + 3, 2, Math.max(2, w - 24));
    const labelY = clamp(b.y - 10 >= 2 ? b.y - 10 : b.y + 3, 2, Math.max(2, h - 10));
    drawTextOnPng(outPng, `#${peak.rank}`, labelX, labelY, textColor, 1, 1);
  }

  return PNG.sync.write(outPng);
}

function extractPeakBoundingBox(
  saliencyMap: Float32Array,
  dsW: number,
  dsH: number,
  seedX: number,
  seedY: number,
  peakValue: number,
  scaleX: number,
  scaleY: number,
  fullW: number,
  fullH: number,
): BoundingBox {
  const threshold = peakValue * 0.38;
  const maxRadiusX = Math.max(6, Math.round(dsW * 0.22));
  const maxRadiusY = Math.max(6, Math.round(dsH * 0.22));

  const minBoundX = Math.max(0, seedX - maxRadiusX);
  const maxBoundX = Math.min(dsW - 1, seedX + maxRadiusX);
  const minBoundY = Math.max(0, seedY - maxRadiusY);
  const maxBoundY = Math.min(dsH - 1, seedY + maxRadiusY);

  const visited = new Uint8Array(dsW * dsH);
  const queueX: number[] = [seedX];
  const queueY: number[] = [seedY];
  visited[seedY * dsW + seedX] = 1;

  let minX = seedX;
  let maxX = seedX;
  let minY = seedY;
  let maxY = seedY;
  let head = 0;

  while (head < queueX.length) {
    const cx = queueX[head]!;
    const cy = queueY[head]!;
    head++;

    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;

    const neighbors: readonly [number, number][] = [
      [cx - 1, cy],
      [cx + 1, cy],
      [cx, cy - 1],
      [cx, cy + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (
        nx < minBoundX ||
        nx > maxBoundX ||
        ny < minBoundY ||
        ny > maxBoundY
      ) {
        continue;
      }
      const nIdx = ny * dsW + nx;
      if (visited[nIdx] === 1) {
        continue;
      }
      if ((saliencyMap[nIdx] ?? 0) >= threshold) {
        visited[nIdx] = 1;
        queueX.push(nx);
        queueY.push(ny);
      }
    }
  }

  const gx0 = clamp(Math.floor(minX * scaleX), 0, fullW - 1);
  const gy0 = clamp(Math.floor(minY * scaleY), 0, fullH - 1);
  const gx1 = clamp(Math.ceil((maxX + 1) * scaleX), gx0 + 1, fullW);
  const gy1 = clamp(Math.ceil((maxY + 1) * scaleY), gy0 + 1, fullH);

  return {
    x: gx0,
    y: gy0,
    width: gx1 - gx0,
    height: gy1 - gy0,
  };
}

/**
 * Performs the 0.5s Biological Squint Test on a raw screenshot:
 * 1. Generates peripheral-vision blurred PNG using sharp with viewport-calibrated sigma.
 * 2. Computes multi-scale CIELAB Difference-of-Gaussians (DoG) + center-surround saliency map.
 * 3. Extracts non-maximum-suppressed Top-K saliency peaks and renders a saliency heatmap overlay.
 */
export async function analyzeBiologicalSquint(
  rawPngBuffer: Buffer,
  options: SquintAnalysisOptions = {},
): Promise<SquintAnalysisResult> {
  if (!Buffer.isBuffer(rawPngBuffer) || rawPngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'rawPngBuffer must be a non-empty PNG Buffer.',
    );
  }

  let srcPng: PNG;
  try {
    srcPng = PNG.sync.read(rawPngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode squint PNG: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const width = srcPng.width;
  const height = srcPng.height;
  if (width < 8 || height < 8) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 8x8 for biological squint analysis (received ${width}x${height}).`,
    );
  }

  const topK = Math.max(1, Math.floor(options.topK ?? 5));
  const downsampleMaxWidth = Math.max(
    64,
    Math.floor(options.downsampleMaxWidth ?? 320),
  );
  const dHash = computeDHash64(rawPngBuffer);
  const blurSigma = clamp(Math.min(width, height) * 0.009, 4.5, 11);

  const squintPngBuffer = await sharp(rawPngBuffer)
    .blur(blurSigma)
    .png()
    .toBuffer();

  const dsWidth = Math.min(width, downsampleMaxWidth);
  const dsHeight = Math.max(8, Math.round((height * dsWidth) / width));

  const dsRgba = await sharp(rawPngBuffer)
    .resize({ width: dsWidth, height: dsHeight, fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer();

  const lab = rgbaToLabChannels(dsRgba, dsWidth, dsHeight);
  const pixelCount = dsWidth * dsHeight;

  // Multi-scale Gaussian pyramid across L*, a*, b*
  const l15 = gaussianBlur2D(lab.l, dsWidth, dsHeight, 1.5);
  const l30 = gaussianBlur2D(lab.l, dsWidth, dsHeight, 3.0);
  const l45 = gaussianBlur2D(lab.l, dsWidth, dsHeight, 4.5);
  const l90 = gaussianBlur2D(lab.l, dsWidth, dsHeight, 9.0);

  const a15 = gaussianBlur2D(lab.a, dsWidth, dsHeight, 1.5);
  const a30 = gaussianBlur2D(lab.a, dsWidth, dsHeight, 3.0);
  const a45 = gaussianBlur2D(lab.a, dsWidth, dsHeight, 4.5);
  const a90 = gaussianBlur2D(lab.a, dsWidth, dsHeight, 9.0);

  const b15 = gaussianBlur2D(lab.b, dsWidth, dsHeight, 1.5);
  const b30 = gaussianBlur2D(lab.b, dsWidth, dsHeight, 3.0);
  const b45 = gaussianBlur2D(lab.b, dsWidth, dsHeight, 4.5);
  const b90 = gaussianBlur2D(lab.b, dsWidth, dsHeight, 9.0);

  const lumMap = new Float32Array(pixelCount);
  const chromaMap = new Float32Array(pixelCount);
  const rawCombined = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const dogFineL = Math.abs((l15[i] ?? 0) - (l45[i] ?? 0));
    const dogCoarseL = Math.abs((l30[i] ?? 0) - (l90[i] ?? 0));
    const csL = Math.abs((l15[i] ?? 0) - (l90[i] ?? 0));

    const dogFineA = Math.abs((a15[i] ?? 0) - (a45[i] ?? 0));
    const dogFineB = Math.abs((b15[i] ?? 0) - (b45[i] ?? 0));
    const dogCoarseA = Math.abs((a30[i] ?? 0) - (a90[i] ?? 0));
    const dogCoarseB = Math.abs((b30[i] ?? 0) - (b90[i] ?? 0));
    const csChroma = Math.hypot(
      (a15[i] ?? 0) - (a90[i] ?? 0),
      (b15[i] ?? 0) - (b90[i] ?? 0),
    );

    const lumVal = 0.38 * dogFineL + 0.34 * dogCoarseL + 0.28 * csL;
    const chromaVal =
      0.38 * Math.hypot(dogFineA, dogFineB) +
      0.34 * Math.hypot(dogCoarseA, dogCoarseB) +
      0.28 * csChroma;

    lumMap[i] = lumVal;
    chromaMap[i] = chromaVal;
    rawCombined[i] = Math.hypot(lumVal, 1.2 * chromaVal);
  }

  // Smooth combined saliency to unify element interiors and stabilize peak centers
  const smoothSaliency = gaussianBlur2D(rawCombined, dsWidth, dsHeight, 1.6);

  let maxRawSaliency = 0;
  for (let i = 0; i < pixelCount; i++) {
    const v = smoothSaliency[i] ?? 0;
    if (v > maxRawSaliency) {
      maxRawSaliency = v;
    }
  }

  const normSaliency = new Float32Array(pixelCount);
  if (maxRawSaliency > 1e-4) {
    for (let i = 0; i < pixelCount; i++) {
      normSaliency[i] = (smoothSaliency[i] ?? 0) / maxRawSaliency;
    }
  }

  const peaks: SaliencyPeak[] = [];
  if (maxRawSaliency >= 0.5) {
    interface Candidate {
      readonly sx: number;
      readonly sy: number;
      readonly val: number;
    }

    const candidates: Candidate[] = [];
    for (let y = 1; y < dsHeight - 1; y++) {
      for (let x = 1; x < dsWidth - 1; x++) {
        const val = smoothSaliency[y * dsWidth + x] ?? 0;
        if (val < maxRawSaliency * 0.08) {
          continue;
        }
        let isLocalMax = true;
        for (let dy = -1; dy <= 1 && isLocalMax; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if ((smoothSaliency[(y + dy) * dsWidth + (x + dx)] ?? 0) > val) {
              isLocalMax = false;
              break;
            }
          }
        }
        if (isLocalMax) {
          candidates.push({ sx: x, sy: y, val });
        }
      }
    }

    candidates.sort((a, b) => b.val - a.val);

    const suppressionRadius = Math.max(
      10,
      Math.round(Math.min(dsWidth, dsHeight) * 0.085),
    );
    const selected: Candidate[] = [];

    for (const cand of candidates) {
      const tooClose = selected.some(
        (p) => Math.hypot(p.sx - cand.sx, p.sy - cand.sy) < suppressionRadius,
      );
      if (tooClose) {
        continue;
      }
      selected.push(cand);
      if (selected.length >= topK) {
        break;
      }
    }

    const scaleX = width / dsWidth;
    const scaleY = height / dsHeight;

    for (let idx = 0; idx < selected.length; idx++) {
      const sel = selected[idx]!;
      const gx = clamp(Math.round((sel.sx + 0.5) * scaleX), 0, width - 1);
      const gy = clamp(Math.round((sel.sy + 0.5) * scaleY), 0, height - 1);
      const mapIdx = sel.sy * dsWidth + sel.sx;
      const lumVal = lumMap[mapIdx] ?? 0;
      const chromaVal = chromaMap[mapIdx] ?? 0;

      const boundingBox = extractPeakBoundingBox(
        smoothSaliency,
        dsWidth,
        dsHeight,
        sel.sx,
        sel.sy,
        sel.val,
        scaleX,
        scaleY,
        width,
        height,
      );

      peaks.push({
        rank: idx + 1,
        x: gx,
        y: gy,
        boundingBox,
        score0to100: Math.round(clamp((sel.val / maxRawSaliency) * 100, 0, 100)),
        luminanceContrast: Math.round(clamp(lumVal * 2.0, 0, 100)),
        chrominancePopout: Math.round(clamp(chromaVal * 1.6, 0, 100)),
        quadrant: classifyPointQuadrant(gx, gy, width, height),
      });
    }
  }

  const saliencyPngBuffer = renderSaliencyOverlayPng(
    srcPng,
    normSaliency,
    dsWidth,
    dsHeight,
    peaks,
  );

  return {
    width,
    height,
    dHash,
    blurSigma,
    squintPngBuffer,
    saliencyPngBuffer,
    downsampleWidth: dsWidth,
    downsampleHeight: dsHeight,
    peaks,
    maxRawSaliency,
  };
}

function boxesOverlap(a: BoundingBox, b: BoundingBox, pad = 0): boolean {
  const ax0 = a.x - pad;
  const ay0 = a.y - pad;
  const ax1 = a.x + a.width + pad;
  const ay1 = a.y + a.height + pad;

  const bx0 = b.x;
  const by0 = b.y;
  const bx1 = b.x + b.width;
  const by1 = b.y + b.height;

  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;
}

/**
 * Evaluates whether the primary CTA captures immediate peripheral visual attention
 * (ranking in the Top-3 saliency peaks during the 0.5s Biological Squint Test).
 */
export function evaluatePrimaryCtaInSquint(
  squintResult: SquintAnalysisResult,
  ctaBox: BoundingBox,
): PrimaryCtaSquintEvaluation {
  const top3 = squintResult.peaks.filter((p) => p.rank <= 3);
  const topPeakRanks = top3.map((p) => p.rank);

  const matchedPeakRanks: number[] = [];
  for (const peak of top3) {
    const pointInside =
      peak.x >= ctaBox.x - 14 &&
      peak.x <= ctaBox.x + ctaBox.width + 14 &&
      peak.y >= ctaBox.y - 14 &&
      peak.y <= ctaBox.y + ctaBox.height + 14;
    const boxOverlaps = boxesOverlap(ctaBox, peak.boundingBox, 8);

    if (pointInside || boxOverlaps) {
      matchedPeakRanks.push(peak.rank);
    }
  }

  const matched = matchedPeakRanks.length > 0;
  if (matched) {
    return {
      matched: true,
      matchedPeakRanks,
      topPeakRanks,
      flags: [],
      summary: `Primary CTA captured peripheral squint attention at saliency peak rank(s) [${matchedPeakRanks.join(', ')}] out of top [${topPeakRanks.join(', ')}].`,
    };
  }

  const peakDesc = top3
    .map(
      (p) =>
        `#${p.rank} (${p.quadrant} @ ${p.x},${p.y}, score=${p.score0to100})`,
    )
    .join('; ');

  return {
    matched: false,
    matchedPeakRanks: [],
    topPeakRanks,
    flags: ['PRIMARY_CTA_LOST_IN_SQUINT'],
    summary: `PRIMARY_CTA_LOST_IN_SQUINT: Primary CTA (${ctaBox.x},${ctaBox.y} ${ctaBox.width}x${ctaBox.height}) missed Top-3 saliency peaks [${topPeakRanks.join(', ')}]. Competing peaks: ${peakDesc || 'none'}.`,
  };
}
