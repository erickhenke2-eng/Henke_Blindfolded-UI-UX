import { PNG } from 'pngjs';
import { BlindfoldError } from '../types.js';
import type { BoundingBox } from './BiologicalSquintEngine.js';
import {
  clamp,
  deltaE76,
  labChroma,
  srgbToLab,
  wcagContrastRatio,
  type LabColor,
  type RgbColor,
} from './colorMath.js';

export type FindabilityVerdict = 'STANDOUT' | 'MODERATE' | 'CAMOUFLAGED';

export type CamouflageFlag =
  | 'LOW_FIGURE_GROUND_CONTRAST'
  | 'SIBLING_HERD_CAMOUFLAGE'
  | 'TINY_FITTS_TARGET'
  | 'MUTE_ICON_ONLY_CONTROL'
  | 'DEV_JARGON_LABEL'
  | 'CRYPTIC_LABEL';

export interface ButtonCamouflageOptions {
  readonly fromPoint?: { readonly x: number; readonly y: number };
  readonly targetBounds?: BoundingBox;
  readonly labelText?: string;
  readonly iconOnly?: boolean;
}

export interface ButtonCamouflageBreakdown {
  readonly contrastScore: number;
  readonly herdScore: number;
  readonly fittsScore: number;
  readonly semanticScore: number;
}

export interface ButtonCamouflageMetrics {
  readonly fillColor: RgbColor;
  readonly backgroundColor: RgbColor;
  readonly inkColor: RgbColor | null;
  readonly fillVsBgWcag: number;
  readonly inkVsFillWcag: number;
  readonly fillVsBgDeltaE: number;
  readonly chromaPopout: number;
  readonly identicalSiblingCount: number;
  readonly siblingBoxes: readonly BoundingBox[];
  readonly areaPx2: number;
  readonly minDimPx: number;
  readonly fittsDistancePx: number;
  readonly shannonIndexOfDifficulty: number;
}

export interface ButtonCamouflageReport {
  readonly clickedPoint: { readonly x: number; readonly y: number };
  readonly detectedBounds: BoundingBox;
  readonly autoDetectedBounds: boolean;
  readonly findabilityScore: number;
  readonly verdict: FindabilityVerdict;
  readonly breakdown: ButtonCamouflageBreakdown;
  readonly metrics: ButtonCamouflageMetrics;
  readonly flags: readonly CamouflageFlag[];
  readonly summary: string;
}

const STEP_DELTA_E_THRESHOLD = 2.8;
const SEED_DELTA_E_THRESHOLD = 12.0;
const SIBLING_DELTA_E_THRESHOLD = 14.0;

function readPixelRgb(png: PNG, x: number, y: number): RgbColor {
  const cx = clamp(Math.floor(x), 0, png.width - 1);
  const cy = clamp(Math.floor(y), 0, png.height - 1);
  const idx = (cy * png.width + cx) * 4;
  return {
    r: png.data[idx] ?? 0,
    g: png.data[idx + 1] ?? 0,
    b: png.data[idx + 2] ?? 0,
  };
}

function precomputeLabGrid(png: PNG): {
  readonly l: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
} {
  const n = png.width * png.height;
  const l = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i * 4;
    const lab = srgbToLab(
      png.data[idx] ?? 0,
      png.data[idx + 1] ?? 0,
      png.data[idx + 2] ?? 0,
    );
    l[i] = lab.l;
    a[i] = lab.a;
    b[i] = lab.b;
  }
  return { l, a, b };
}

function getLabAt(
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  width: number,
  x: number,
  y: number,
): LabColor {
  const idx = y * width + x;
  return {
    l: labGrid.l[idx] ?? 0,
    a: labGrid.a[idx] ?? 0,
    b: labGrid.b[idx] ?? 0,
  };
}

function medianRgb(samples: readonly RgbColor[]): RgbColor {
  if (samples.length === 0) {
    return { r: 0, g: 0, b: 0 };
  }
  const rs = samples.map((c) => c.r).sort((x, y) => x - y);
  const gs = samples.map((c) => c.g).sort((x, y) => x - y);
  const bs = samples.map((c) => c.b).sort((x, y) => x - y);
  const mid = Math.floor(samples.length / 2);
  return {
    r: rs[mid] ?? 0,
    g: gs[mid] ?? 0,
    b: bs[mid] ?? 0,
  };
}

function findDominantPatchColor(
  png: PNG,
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  cx: number,
  cy: number,
): { readonly rgb: RgbColor; readonly lab: LabColor } {
  const x0 = Math.max(0, cx - 5);
  const x1 = Math.min(png.width - 1, cx + 5);
  const y0 = Math.max(0, cy - 2);
  const y1 = Math.min(png.height - 1, cy + 2);

  interface PatchSample {
    readonly x: number;
    readonly y: number;
    readonly rgb: RgbColor;
    readonly lab: LabColor;
  }

  const samples: PatchSample[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      samples.push({
        x,
        y,
        rgb: readPixelRgb(png, x, y),
        lab: getLabAt(labGrid, png.width, x, y),
      });
    }
  }

  let bestSample = samples[0]!;
  let bestCount = -1;
  for (const s of samples) {
    let count = 0;
    for (const other of samples) {
      if (deltaE76(s.lab, other.lab) <= 3.0) {
        count++;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      bestSample = s;
    }
  }

  return { rgb: bestSample.rgb, lab: bestSample.lab };
}

interface SegmentedRegion {
  readonly bounds: BoundingBox;
  readonly hitLimit: boolean;
  readonly pixelCount: number;
}

function segmentColorRegion(
  png: PNG,
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  seedX: number,
  seedY: number,
  seedLab: LabColor,
  maxHalfW: number,
  maxHalfH: number,
  globalVisited?: Uint8Array,
): SegmentedRegion {
  const w = png.width;
  const h = png.height;

  const minBoundX = Math.max(0, seedX - maxHalfW);
  const maxBoundX = Math.min(w - 1, seedX + maxHalfW);
  const minBoundY = Math.max(0, seedY - maxHalfH);
  const maxBoundY = Math.min(h - 1, seedY + maxHalfH);

  const localVisited = globalVisited ?? new Uint8Array(w * h);
  const queueX: number[] = [];
  const queueY: number[] = [];

  // Seed from matching pixels in a small patch around (seedX, seedY) so text glyphs
  // crossing the click point do not trap the flood fill.
  const sx0 = Math.max(minBoundX, seedX - 5);
  const sx1 = Math.min(maxBoundX, seedX + 5);
  const sy0 = Math.max(minBoundY, seedY - 2);
  const sy1 = Math.min(maxBoundY, seedY + 2);

  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      const idx = y * w + x;
      if (localVisited[idx] === 1) continue;
      const lab = getLabAt(labGrid, w, x, y);
      if (deltaE76(lab, seedLab) <= 3.5) {
        localVisited[idx] = 1;
        queueX.push(x);
        queueY.push(y);
      }
    }
  }

  if (queueX.length === 0) {
    const idx = seedY * w + seedX;
    localVisited[idx] = 1;
    queueX.push(seedX);
    queueY.push(seedY);
  }

  let minX = w - 1;
  let maxX = 0;
  let minY = h - 1;
  let maxY = 0;
  let hitLimit = false;
  let head = 0;

  while (head < queueX.length) {
    const cx = queueX[head]!;
    const cy = queueY[head]!;
    head++;

    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;

    if (
      (cx === minBoundX && cx > 0) ||
      (cx === maxBoundX && cx < w - 1) ||
      (cy === minBoundY && cy > 0) ||
      (cy === maxBoundY && cy < h - 1)
    ) {
      hitLimit = true;
    }

    const curLab = getLabAt(labGrid, w, cx, cy);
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
      const nIdx = ny * w + nx;
      if (localVisited[nIdx] === 1) {
        continue;
      }
      const nLab = getLabAt(labGrid, w, nx, ny);
      if (
        deltaE76(nLab, curLab) <= STEP_DELTA_E_THRESHOLD &&
        deltaE76(nLab, seedLab) <= SEED_DELTA_E_THRESHOLD
      ) {
        localVisited[nIdx] = 1;
        queueX.push(nx);
        queueY.push(ny);
      }
    }
  }

  // Optionally expand by 1px if a 1px crisp border surrounds the filled interior
  // and differs cleanly from the background 2px out.
  if (!hitLimit && maxX - minX >= 4 && maxY - minY >= 4) {
    if (minY >= 2) {
      const midX = Math.floor((minX + maxX) / 2);
      const borderLab = getLabAt(labGrid, w, midX, minY - 1);
      const outerLab = getLabAt(labGrid, w, midX, minY - 2);
      if (
        deltaE76(borderLab, outerLab) >= 2.5 &&
        deltaE76(borderLab, seedLab) >= 2.5
      ) {
        minY -= 1;
      }
    }
    if (maxY + 2 < h) {
      const midX = Math.floor((minX + maxX) / 2);
      const borderLab = getLabAt(labGrid, w, midX, maxY + 1);
      const outerLab = getLabAt(labGrid, w, midX, maxY + 2);
      if (
        deltaE76(borderLab, outerLab) >= 2.5 &&
        deltaE76(borderLab, seedLab) >= 2.5
      ) {
        maxY += 1;
      }
    }
    if (minX >= 2) {
      const midY = Math.floor((minY + maxY) / 2);
      const borderLab = getLabAt(labGrid, w, minX - 1, midY);
      const outerLab = getLabAt(labGrid, w, minX - 2, midY);
      if (
        deltaE76(borderLab, outerLab) >= 2.5 &&
        deltaE76(borderLab, seedLab) >= 2.5
      ) {
        minX -= 1;
      }
    }
    if (maxX + 2 < w) {
      const midY = Math.floor((minY + maxY) / 2);
      const borderLab = getLabAt(labGrid, w, maxX + 1, midY);
      const outerLab = getLabAt(labGrid, w, maxX + 2, midY);
      if (
        deltaE76(borderLab, outerLab) >= 2.5 &&
        deltaE76(borderLab, seedLab) >= 2.5
      ) {
        maxX += 1;
      }
    }
  }

  return {
    bounds: {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX + 1),
      height: Math.max(1, maxY - minY + 1),
    },
    hitLimit,
    pixelCount: queueX.length,
  };
}

function detectButtonBounds(
  png: PNG,
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  cx: number,
  cy: number,
): BoundingBox {
  const dominant = findDominantPatchColor(png, labGrid, cx, cy);
  const seg = segmentColorRegion(
    png,
    labGrid,
    cx,
    cy,
    dominant.lab,
    320,
    110,
  );
  if (seg.bounds.width >= 6 && seg.bounds.height >= 6 && !seg.hitLimit) {
    return seg.bounds;
  }
  const fallbackW = clamp(seg.bounds.width, 16, 200);
  const fallbackH = clamp(seg.bounds.height, 11, 64);
  const fx = clamp(cx - Math.floor(fallbackW / 2), 0, png.width - fallbackW);
  const fy = clamp(cy - Math.floor(fallbackH / 2), 0, png.height - fallbackH);
  return { x: fx, y: fy, width: fallbackW, height: fallbackH };
}

function sampleBoxFillAndInk(
  png: PNG,
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  box: BoundingBox,
): {
  readonly fillRgb: RgbColor;
  readonly fillLab: LabColor;
  readonly inkRgb: RgbColor | null;
  readonly inkWcag: number;
  readonly inkHorizontalSpanRatio: number;
} {
  const x0 = clamp(box.x, 0, png.width - 1);
  const y0 = clamp(box.y, 0, png.height - 1);
  const x1 = clamp(box.x + box.width - 1, x0, png.width - 1);
  const y1 = clamp(box.y + box.height - 1, y0, png.height - 1);

  const innerX0 = x1 - x0 >= 4 ? x0 + 1 : x0;
  const innerX1 = x1 - x0 >= 4 ? x1 - 1 : x1;
  const innerY0 = y1 - y0 >= 4 ? y0 + 1 : y0;
  const innerY1 = y1 - y0 >= 4 ? y1 - 1 : y1;

  const samples: RgbColor[] = [];
  for (let y = innerY0; y <= innerY1; y++) {
    for (let x = innerX0; x <= innerX1; x++) {
      samples.push(readPixelRgb(png, x, y));
    }
  }

  const fillRgb = medianRgb(samples);
  const fillLab = srgbToLab(fillRgb.r, fillRgb.g, fillRgb.b);

  interface InkCandidate {
    readonly x: number;
    readonly rgb: RgbColor;
    readonly wcag: number;
  }
  const inkCandidates: InkCandidate[] = [];
  let inkMinX = innerX1;
  let inkMaxX = innerX0;

  for (let y = innerY0; y <= innerY1; y++) {
    for (let x = innerX0; x <= innerX1; x++) {
      const lab = getLabAt(labGrid, png.width, x, y);
      if (deltaE76(lab, fillLab) > 6.5) {
        const rgb = readPixelRgb(png, x, y);
        const wcag = wcagContrastRatio(rgb, fillRgb);
        inkCandidates.push({ x, rgb, wcag });
        if (x < inkMinX) inkMinX = x;
        if (x > inkMaxX) inkMaxX = x;
      }
    }
  }

  if (inkCandidates.length < 3) {
    return {
      fillRgb,
      fillLab,
      inkRgb: null,
      inkWcag: 1.0,
      inkHorizontalSpanRatio: 0,
    };
  }

  inkCandidates.sort((a, b) => a.wcag - b.wcag);
  const p85Idx = Math.min(
    inkCandidates.length - 1,
    Math.floor(inkCandidates.length * 0.85),
  );
  const rep = inkCandidates[p85Idx]!;
  const innerWidth = Math.max(1, innerX1 - innerX0 + 1);
  const spanRatio = (inkMaxX - inkMinX + 1) / innerWidth;

  return {
    fillRgb,
    fillLab,
    inkRgb: rep.rgb,
    inkWcag: rep.wcag,
    inkHorizontalSpanRatio: spanRatio,
  };
}

function sampleImmediateBackground(
  png: PNG,
  box: BoundingBox,
  marginMin = 3,
  marginMax = 22,
): { readonly bgRgb: RgbColor; readonly bgLab: LabColor } {
  const outerX0 = clamp(box.x - marginMax, 0, png.width - 1);
  const outerY0 = clamp(box.y - marginMax, 0, png.height - 1);
  const outerX1 = clamp(box.x + box.width + marginMax - 1, 0, png.width - 1);
  const outerY1 = clamp(box.y + box.height + marginMax - 1, 0, png.height - 1);

  const exclX0 = box.x - marginMin;
  const exclY0 = box.y - marginMin;
  const exclX1 = box.x + box.width + marginMin - 1;
  const exclY1 = box.y + box.height + marginMin - 1;

  const samples: RgbColor[] = [];
  const step = 2;
  for (let y = outerY0; y <= outerY1; y += step) {
    for (let x = outerX0; x <= outerX1; x += step) {
      if (x >= exclX0 && x <= exclX1 && y >= exclY0 && y <= exclY1) {
        continue;
      }
      samples.push(readPixelRgb(png, x, y));
    }
  }

  const bgRgb = medianRgb(samples);
  const bgLab = srgbToLab(bgRgb.r, bgRgb.g, bgRgb.b);
  return { bgRgb, bgLab };
}

function boxesIntersect(a: BoundingBox, b: BoundingBox, pad = 2): boolean {
  return (
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y
  );
}

function detectSiblingControls(
  png: PNG,
  labGrid: {
    readonly l: Float32Array;
    readonly a: Float32Array;
    readonly b: Float32Array;
  },
  targetBox: BoundingBox,
  fillLab: LabColor,
  fillBgDeltaE: number,
): readonly BoundingBox[] {
  const w = png.width;
  const h = png.height;
  const visited = new Uint8Array(w * h);

  // Pre-mark the target control box (with 1px padding) so it is never counted as a sibling.
  const tx0 = clamp(targetBox.x - 1, 0, w - 1);
  const ty0 = clamp(targetBox.y - 1, 0, h - 1);
  const tx1 = clamp(targetBox.x + targetBox.width, 0, w - 1);
  const ty1 = clamp(targetBox.y + targetBox.height, 0, h - 1);
  for (let y = ty0; y <= ty1; y++) {
    for (let x = tx0; x <= tx1; x++) {
      visited[y * w + x] = 1;
    }
  }

  const stripPadY = Math.max(12, targetBox.height);
  const stripPadX = Math.max(12, targetBox.width);

  const searchRegions: readonly BoundingBox[] = [
    // 160px visual neighborhood around target
    {
      x: clamp(targetBox.x - 160, 0, w - 1),
      y: clamp(targetBox.y - 160, 0, h - 1),
      width: Math.min(w, targetBox.x + targetBox.width + 160) - clamp(targetBox.x - 160, 0, w - 1),
      height: Math.min(h, targetBox.y + targetBox.height + 160) - clamp(targetBox.y - 160, 0, h - 1),
    },
    // Full horizontal toolbar strip
    {
      x: 0,
      y: clamp(targetBox.y - stripPadY, 0, h - 1),
      width: w,
      height: Math.min(h, targetBox.y + targetBox.height + stripPadY) - clamp(targetBox.y - stripPadY, 0, h - 1),
    },
    // Full vertical rail strip
    {
      x: clamp(targetBox.x - stripPadX, 0, w - 1),
      y: 0,
      width: Math.min(w, targetBox.x + targetBox.width + stripPadX) - clamp(targetBox.x - stripPadX, 0, w - 1),
      height: h,
    },
  ];

  const minW = Math.max(6, Math.floor(targetBox.width * 0.65));
  const maxW = Math.ceil(targetBox.width * 1.35);
  const minH = Math.max(6, Math.floor(targetBox.height * 0.65));
  const maxH = Math.ceil(targetBox.height * 1.35);

  const maxHalfW = Math.ceil(maxW * 0.75) + 6;
  const maxHalfH = Math.ceil(maxH * 0.75) + 6;

  const strideX = Math.max(2, Math.floor(targetBox.width * 0.25));
  const strideY = Math.max(2, Math.floor(targetBox.height * 0.25));

  const siblings: BoundingBox[] = [];

  for (const region of searchRegions) {
    const rx1 = Math.min(w - 1, region.x + region.width - 1);
    const ry1 = Math.min(h - 1, region.y + region.height - 1);

    for (let py = region.y; py <= ry1; py += strideY) {
      for (let px = region.x; px <= rx1; px += strideX) {
        const idx = py * w + px;
        if (visited[idx] === 1) {
          continue;
        }
        const probeLab = getLabAt(labGrid, w, px, py);
        if (deltaE76(probeLab, fillLab) >= SIBLING_DELTA_E_THRESHOLD) {
          continue;
        }

        const seg = segmentColorRegion(
          png,
          labGrid,
          px,
          py,
          probeLab,
          maxHalfW,
          maxHalfH,
          visited,
        );

        if (seg.hitLimit) {
          continue;
        }

        const cand = seg.bounds;
        if (
          cand.width < minW ||
          cand.width > maxW ||
          cand.height < minH ||
          cand.height > maxH
        ) {
          continue;
        }
        if (boxesIntersect(cand, targetBox, 1)) {
          continue;
        }
        if (siblings.some((existing) => boxesIntersect(existing, cand, 1))) {
          continue;
        }

        const candSample = sampleBoxFillAndInk(png, labGrid, cand);
        if (deltaE76(candSample.fillLab, fillLab) >= SIBLING_DELTA_E_THRESHOLD) {
          continue;
        }
        const candBg = sampleImmediateBackground(png, cand, 2, 14);
        const candBgDeltaE = deltaE76(candSample.fillLab, candBg.bgLab);
        if (candBgDeltaE < 2.0) {
          continue;
        }
        if (Math.abs(candBgDeltaE - fillBgDeltaE) > 14.0) {
          continue;
        }

        siblings.push(cand);
      }
    }
  }

  return siblings;
}

const DEV_JARGON_TOKEN_REGEX =
  /^(CFG|RPC|CLI|ENV|TMP|DBG|API|SQL|SYS|CMD|DEV|PTR|HEX|BIN|BUF|OBJ|MSG|REQ|RES|AUTH|INIT|PROC|EXEC|UTIL)$/i;

const HUMAN_ACTION_VERB_REGEX =
  /\b(export|save|publish|create|submit|send|download|upload|apply|confirm|continue|start|share|delete|cancel|update|add|next|finish|open|run|build|deploy|buy|checkout|sign|join)\b/i;

function scoreSemanticClarity(
  box: BoundingBox,
  inkHorizontalSpanRatio: number,
  options: ButtonCamouflageOptions,
  flags: CamouflageFlag[],
): number {
  if (options.iconOnly) {
    flags.push('MUTE_ICON_ONLY_CONTROL');
    return Math.min(box.width, box.height) < 38 ? 22 : 34;
  }

  if (options.labelText !== undefined) {
    const trimmed = options.labelText.trim();
    if (trimmed.length === 0) {
      flags.push('CRYPTIC_LABEL');
      return 18;
    }
    if (/^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(trimmed)) {
      flags.push('DEV_JARGON_LABEL');
      return 22;
    }
    if (trimmed.length <= 2 || DEV_JARGON_TOKEN_REGEX.test(trimmed)) {
      flags.push('DEV_JARGON_LABEL');
      return 26;
    }

    const words = trimmed.split(/\s+/).filter(Boolean);
    let score = 78;
    if (words.length >= 2) {
      score += 10;
    }
    if (HUMAN_ACTION_VERB_REGEX.test(trimmed)) {
      score += 10;
    }
    if (trimmed.length >= 6 && !trimmed.includes('_')) {
      score += 4;
    }
    return clamp(score, 0, 100);
  }

  // Blind pixel-only semantic inference when labelText is not supplied
  const maxDim = Math.max(box.width, box.height);
  const minDim = Math.max(1, Math.min(box.width, box.height));
  const aspect = maxDim / minDim;

  if (maxDim < 38 && aspect <= 1.35) {
    flags.push('MUTE_ICON_ONLY_CONTROL');
    return 28;
  }
  if (box.height < 16) {
    flags.push('CRYPTIC_LABEL');
    return 28;
  }
  if (
    aspect >= 1.8 &&
    box.width >= 80 &&
    box.height >= 28 &&
    inkHorizontalSpanRatio >= 0.25
  ) {
    return 84;
  }
  return 58;
}

/**
 * Evaluates a button/control on 4 mathematical dimensions:
 * 1. Local Figure-Ground Contrast (WCAG + CIELAB Delta-E)
 * 2. Sibling Herd Camouflage (160px radius + horizontal/vertical bar strips)
 * 3. Fitts's Law (area, min dimension, Shannon Index of Difficulty)
 * 4. Semantic Clarity (icon-only / dev jargon / human action text)
 */
export function scoreButtonCamouflage(
  rawPngBuffer: Buffer,
  point: { readonly x: number; readonly y: number },
  options: ButtonCamouflageOptions = {},
): ButtonCamouflageReport {
  if (!Buffer.isBuffer(rawPngBuffer) || rawPngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'rawPngBuffer must be a non-empty PNG Buffer.',
    );
  }

  let png: PNG;
  try {
    png = PNG.sync.read(rawPngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG for button camouflage scoring: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (png.width < 8 || png.height < 8) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 8x8 (received ${png.width}x${png.height}).`,
    );
  }

  const cx = clamp(Math.round(point.x), 0, png.width - 1);
  const cy = clamp(Math.round(point.y), 0, png.height - 1);
  const labGrid = precomputeLabGrid(png);

  const autoDetectedBounds = options.targetBounds === undefined;
  const detectedBounds: BoundingBox = options.targetBounds
    ? {
        x: clamp(Math.round(options.targetBounds.x), 0, png.width - 1),
        y: clamp(Math.round(options.targetBounds.y), 0, png.height - 1),
        width: Math.max(1, Math.round(options.targetBounds.width)),
        height: Math.max(1, Math.round(options.targetBounds.height)),
      }
    : detectButtonBounds(png, labGrid, cx, cy);

  const {
    fillRgb,
    fillLab,
    inkRgb,
    inkWcag,
    inkHorizontalSpanRatio,
  } = sampleBoxFillAndInk(png, labGrid, detectedBounds);

  const { bgRgb, bgLab } = sampleImmediateBackground(png, detectedBounds);

  const fillVsBgWcag = wcagContrastRatio(fillRgb, bgRgb);
  const fillVsBgDeltaE = deltaE76(fillLab, bgLab);
  const chromaPopout = Math.max(0, labChroma(fillLab) - labChroma(bgLab));

  const flags: CamouflageFlag[] = [];

  // 1. Local Figure-Ground Contrast (0..100)
  const bgWcagNorm = clamp((fillVsBgWcag - 1.0) / 3.5, 0, 1);
  const deltaENorm = clamp(fillVsBgDeltaE / 55, 0, 1);
  const inkWcagNorm = clamp((inkWcag - 1.0) / 2.2, 0, 1);
  let contrastScore = Math.round(
    clamp(
      (0.45 * bgWcagNorm + 0.35 * deltaENorm + 0.2 * inkWcagNorm) * 100,
      0,
      100,
    ),
  );
  if (fillVsBgWcag < 1.5 && fillVsBgDeltaE < 12) {
    contrastScore = Math.min(contrastScore, 30);
  }
  if (contrastScore < 45 || (fillVsBgWcag < 1.8 && fillVsBgDeltaE < 18)) {
    flags.push('LOW_FIGURE_GROUND_CONTRAST');
  }

  // 2. Sibling Herd Camouflage (0..100)
  const siblingBoxes = detectSiblingControls(
    png,
    labGrid,
    detectedBounds,
    fillLab,
    fillVsBgDeltaE,
  );
  const identicalSiblingCount = siblingBoxes.length;
  const herdScore = Math.round(
    clamp(100 * Math.exp(-0.26 * identicalSiblingCount), 0, 100),
  );
  if (identicalSiblingCount >= 3 || herdScore <= 45) {
    flags.push('SIBLING_HERD_CAMOUFLAGE');
  }

  // 3. Fitts's Law (0..100)
  const fromPoint = options.fromPoint ?? {
    x: png.width / 2,
    y: png.height / 2,
  };
  const centerX = detectedBounds.x + detectedBounds.width / 2;
  const centerY = detectedBounds.y + detectedBounds.height / 2;
  const fittsDistancePx = Math.hypot(
    centerX - fromPoint.x,
    centerY - fromPoint.y,
  );
  const areaPx2 = detectedBounds.width * detectedBounds.height;
  const minDimPx = Math.min(detectedBounds.width, detectedBounds.height);
  const shannonIndexOfDifficulty = Math.log2(
    fittsDistancePx / Math.max(1, minDimPx) + 1,
  );

  const minDimFactor = clamp((minDimPx / 36) ** 1.4, 0, 1);
  const areaFactor = clamp(areaPx2 / 3600, 0, 1);
  const difficultyFactor = clamp(
    1 - Math.max(0, shannonIndexOfDifficulty - 2.0) / 5.5,
    0,
    1,
  );
  let fittsScore = Math.round(
    clamp(
      (0.45 * minDimFactor + 0.25 * areaFactor + 0.3 * difficultyFactor) * 100,
      0,
      100,
    ),
  );
  if (minDimPx <= 14) {
    fittsScore = Math.min(fittsScore, 30);
  }
  if (minDimPx < 24) {
    flags.push('TINY_FITTS_TARGET');
  }

  // 4. Semantic Clarity (0..100)
  const semanticScore = Math.round(
    scoreSemanticClarity(
      detectedBounds,
      inkHorizontalSpanRatio,
      options,
      flags,
    ),
  );

  // Weighted final findability score (0..100)
  const findabilityScore = Math.round(
    clamp(
      0.3 * contrastScore +
        0.3 * herdScore +
        0.22 * fittsScore +
        0.18 * semanticScore,
      0,
      100,
    ),
  );

  const verdict: FindabilityVerdict =
    findabilityScore >= 75
      ? 'STANDOUT'
      : findabilityScore >= 45
        ? 'MODERATE'
        : 'CAMOUFLAGED';

  const summary =
    `${verdict} (${findabilityScore}/100) at ${detectedBounds.x},${detectedBounds.y} ` +
    `(${detectedBounds.width}x${detectedBounds.height}px): ` +
    `contrast=${contrastScore}, herd=${herdScore} (${identicalSiblingCount} siblings), ` +
    `fitts=${fittsScore} (ID=${shannonIndexOfDifficulty.toFixed(2)}), semantic=${semanticScore}` +
    (flags.length > 0 ? ` | flags=[${flags.join(', ')}]` : '');

  return {
    clickedPoint: { x: cx, y: cy },
    detectedBounds,
    autoDetectedBounds,
    findabilityScore,
    verdict,
    breakdown: {
      contrastScore,
      herdScore,
      fittsScore,
      semanticScore,
    },
    metrics: {
      fillColor: fillRgb,
      backgroundColor: bgRgb,
      inkColor: inkRgb,
      fillVsBgWcag: Number(fillVsBgWcag.toFixed(3)),
      inkVsFillWcag: Number(inkWcag.toFixed(3)),
      fillVsBgDeltaE: Number(fillVsBgDeltaE.toFixed(2)),
      chromaPopout: Number(chromaPopout.toFixed(2)),
      identicalSiblingCount,
      siblingBoxes,
      areaPx2,
      minDimPx,
      fittsDistancePx: Number(fittsDistancePx.toFixed(2)),
      shannonIndexOfDifficulty: Number(shannonIndexOfDifficulty.toFixed(3)),
    },
    flags,
    summary,
  };
}
