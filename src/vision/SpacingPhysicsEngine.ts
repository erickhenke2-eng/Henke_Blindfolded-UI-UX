import { PNG } from 'pngjs';
import {
  WINDOWS_DPI_PRESETS,
  resolveViewportSpec,
  type BlindfoldDriver,
  type CapturedFrame,
  type PostSessionClickable,
  type PostSessionContainer,
  type PostSessionFloatingLayer,
  type PostSessionGeometrySnapshot,
  type PostSessionTextNode,
  type ResolvedViewport,
  type ViewportSpec,
  type WindowsDpiPresetName,
} from '../drivers/index.js';
import { BlindfoldError, type Viewport } from '../types.js';
import type { BoundingBox } from './BiologicalSquintEngine.js';
import {
  clamp,
  rgbaToLabChannels,
  type LabChannels,
  type LabColor,
} from './colorMath.js';

export type DensityMode = 'standard' | 'dense';

export type SpacingLawId =
  | 'LAW1_CHROME_CANVAS_BUDGET'
  | 'LAW2_RHYTHM_AND_4PX_GRID'
  | 'LAW3_TARGETS_AND_DANGER_AIRLOCK'
  | 'LAW4_CROWDING_VS_DEAD_SPACE'
  | 'LAW5_TRUNCATION_AND_RAW_ENUMS'
  | 'LAW6_FLOATING_LAYER_CLAMPING';

export type SpacingViolationCode =
  | 'LAW1_CHROME_OVER_BUDGET'
  | 'LAW2_OFF_4PX_GRID'
  | 'LAW2_INTERNAL_PADDING_CRAMPED'
  | 'LAW2_GESTALT_RATIO_BROKEN'
  | 'LAW3_TARGET_TOO_SMALL'
  | 'LAW3_CLICKABLES_TOO_CLOSE'
  | 'LAW3_DANGER_AIRLOCK_VIOLATION'
  | 'LAW4_CROWDING_OVERLAP'
  | 'LAW4_ASYMMETRIC_DEAD_SPACE'
  | 'LAW5_MUTILATED_TRUNCATION'
  | 'LAW5_GARBLED_GLYPH'
  | 'LAW5_RAW_ENUM_EXPOSED'
  | 'LAW5_VISUAL_TEXT_CLIPPING'
  | 'LAW6_FLOATING_EDGE_CLIPPED'
  | 'LAW6_MODAL_MISSING_SCROLL_768P'
  | 'LAW6_CLOSE_BUTTON_OBSCURED';

export type SpacingViolationSeverity = 'critical' | 'major' | 'minor';

export interface SpacingViolation {
  readonly code: SpacingViolationCode;
  readonly lawNumber: 1 | 2 | 3 | 4 | 5 | 6;
  readonly lawId: SpacingLawId;
  readonly severity: SpacingViolationSeverity;
  readonly message: string;
  readonly box?: BoundingBox;
  readonly source: 'cv' | 'geometry' | 'hybrid';
}

export interface SpacingLawReport {
  readonly lawNumber: 1 | 2 | 3 | 4 | 5 | 6;
  readonly lawId: SpacingLawId;
  readonly passed: boolean;
  readonly score: number;
  readonly metrics: Readonly<Record<string, number | boolean | string>>;
  readonly violations: readonly SpacingViolation[];
}

export interface SpacingAuditInput {
  readonly pngBuffer: Buffer;
  readonly viewport?: Viewport | ResolvedViewport;
  readonly geometry?: PostSessionGeometrySnapshot;
  readonly densityMode?: DensityMode;
}

export interface SpacingAuditReport {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly densityMode: DensityMode;
  readonly analysisMode: 'pure-cv' | 'hybrid-geometry';
  readonly score0to100: number;
  readonly passed: boolean;
  readonly laws: {
    readonly law1: SpacingLawReport;
    readonly law2: SpacingLawReport;
    readonly law3: SpacingLawReport;
    readonly law4: SpacingLawReport;
    readonly law5: SpacingLawReport;
    readonly law6: SpacingLawReport;
  };
  readonly allLaws: readonly SpacingLawReport[];
  readonly violations: readonly SpacingViolation[];
  readonly summary: string;
}

export interface PostSessionGeometryDriver extends BlindfoldDriver {
  collectPostSessionGeometry(
    unlockToken: string,
  ): Promise<PostSessionGeometrySnapshot>;
}

export interface PresetSpacingAuditEntry {
  readonly presetName: string;
  readonly viewport: ResolvedViewport;
  readonly pngBuffer: Buffer;
  readonly geometry: PostSessionGeometrySnapshot;
  readonly report: SpacingAuditReport;
}

export interface MultiDpiSpacingReport {
  readonly presets: readonly PresetSpacingAuditEntry[];
  readonly overallScore0to100: number;
  readonly passed: boolean;
  readonly worstPreset: {
    readonly presetName: string;
    readonly label: string;
    readonly score0to100: number;
    readonly violationCount: number;
  };
  readonly totalViolations: number;
  readonly violations: readonly (SpacingViolation & { readonly presetName: string })[];
  readonly summary: string;
}

export const DEFAULT_WINDOWS_SPACING_PRESETS: readonly WindowsDpiPresetName[] = [
  'desktop1080p',
  'win125',
  'laptop768p',
  'win150',
];

const LAW_IDS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6, SpacingLawId>> = {
  1: 'LAW1_CHROME_CANVAS_BUDGET',
  2: 'LAW2_RHYTHM_AND_4PX_GRID',
  3: 'LAW3_TARGETS_AND_DANGER_AIRLOCK',
  4: 'LAW4_CROWDING_VS_DEAD_SPACE',
  5: 'LAW5_TRUNCATION_AND_RAW_ENUMS',
  6: 'LAW6_FLOATING_LAYER_CLAMPING',
};

const MAX_CHROME_RATIO = 0.4;
const MIN_CANVAS_RATIO = 0.6;
const MIN_PADDING_X = 8;
const MIN_PADDING_Y = 6;
const MIN_TARGET_STANDARD_PX = 32;
const MIN_TARGET_DENSE_PX = 28;
const MIN_CLICKABLE_GAP_PX = 8;
const MIN_DANGER_AIRLOCK_PX = 16;
const MAX_DEAD_SPACE_RATIO = 0.4;
const MIN_FLOATING_CLEARANCE_PX = 12;
const COMPACT_VIEWPORT_HEIGHT_PX = 768;

const SEVERITY_DEDUCTION: Readonly<Record<SpacingViolationSeverity, number>> = {
  critical: 35,
  major: 22,
  minor: 12,
};

function computeLawScore(violations: readonly SpacingViolation[]): number {
  if (violations.length === 0) {
    return 100;
  }
  let score = 100;
  for (const v of violations) {
    score -= SEVERITY_DEDUCTION[v.severity];
  }
  return clamp(Math.round(score), 0, 92);
}

function roundBox(b: BoundingBox): BoundingBox {
  return {
    x: Math.round(b.x * 100) / 100,
    y: Math.round(b.y * 100) / 100,
    width: Math.round(b.width * 100) / 100,
    height: Math.round(b.height * 100) / 100,
  };
}

function clipBox(box: BoundingBox, width: number, height: number): BoundingBox | null {
  const x0 = clamp(box.x, 0, width);
  const y0 = clamp(box.y, 0, height);
  const x1 = clamp(box.x + box.width, 0, width);
  const y1 = clamp(box.y + box.height, 0, height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) {
    return null;
  }
  return { x: x0, y: y0, width: w, height: h };
}

/**
 * Computes exact 2D geometric union area of rectangles clipped to [0..width, 0..height].
 */
export function computeRectUnionArea(
  boxes: readonly BoundingBox[],
  width: number,
  height: number,
): number {
  const clipped: BoundingBox[] = [];
  for (const b of boxes) {
    const c = clipBox(b, width, height);
    if (c) {
      clipped.push(c);
    }
  }
  if (clipped.length === 0) {
    return 0;
  }

  const xsSet = new Set<number>();
  const ysSet = new Set<number>();
  for (const b of clipped) {
    xsSet.add(b.x);
    xsSet.add(b.x + b.width);
    ysSet.add(b.y);
    ysSet.add(b.y + b.height);
  }
  const xs = Array.from(xsSet).sort((a, b) => a - b);
  const ys = Array.from(ysSet).sort((a, b) => a - b);

  let area = 0;
  for (let xi = 0; xi < xs.length - 1; xi++) {
    const x0 = xs[xi]!;
    const x1 = xs[xi + 1]!;
    const dx = x1 - x0;
    if (dx <= 0) continue;
    const midX = (x0 + x1) * 0.5;

    for (let yi = 0; yi < ys.length - 1; yi++) {
      const y0 = ys[yi]!;
      const y1 = ys[yi + 1]!;
      const dy = y1 - y0;
      if (dy <= 0) continue;
      const midY = (y0 + y1) * 0.5;

      const covered = clipped.some(
        (b) =>
          midX >= b.x &&
          midX <= b.x + b.width &&
          midY >= b.y &&
          midY <= b.y + b.height,
      );
      if (covered) {
        area += dx * dy;
      }
    }
  }
  return area;
}

function getBoxIntersection(a: BoundingBox, b: BoundingBox): BoundingBox | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 - x0 <= 0.5 || y1 - y0 <= 0.5) {
    return null;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function isStrictlyContained(inner: BoundingBox, outer: BoundingBox, margin = 1): boolean {
  return (
    inner.x >= outer.x + margin &&
    inner.y >= outer.y + margin &&
    inner.x + inner.width <= outer.x + outer.width - margin &&
    inner.y + inner.height <= outer.y + outer.height - margin
  );
}

function boxEdgeGap(a: BoundingBox, b: BoundingBox): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  return Math.hypot(dx, dy);
}

function areBoxesAlignedNeighbors(a: BoundingBox, b: BoundingBox): boolean {
  const overlapY =
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const overlapX =
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  return overlapY > 2 || overlapX > 2 || boxEdgeGap(a, b) < 24;
}

function isDivisibleBy4(px: number): boolean {
  if (Math.abs(px) < 0.5) {
    return true;
  }
  const nearest4 = Math.round(px / 4) * 4;
  return Math.abs(px - nearest4) <= 0.75;
}

// ---------- Fast Pixel / Lab Helpers ----------

function labDistAt(lab: LabChannels, idx1: number, idx2: number): number {
  const dl = (lab.l[idx1] ?? 0) - (lab.l[idx2] ?? 0);
  const da = (lab.a[idx1] ?? 0) - (lab.a[idx2] ?? 0);
  const db = (lab.b[idx1] ?? 0) - (lab.b[idx2] ?? 0);
  return Math.hypot(dl, da, db);
}

function labDistToRef(lab: LabChannels, idx: number, ref: LabColor): number {
  const dl = (lab.l[idx] ?? 0) - ref.l;
  const da = (lab.a[idx] ?? 0) - ref.a;
  const db = (lab.b[idx] ?? 0) - ref.b;
  return Math.hypot(dl, da, db);
}

function labPairDist(a: LabColor, b: LabColor): number {
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}

function estimateModeLabInRegion(
  lab: LabChannels,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  step = 3,
): LabColor {
  const w = lab.width;
  const bins = new Map<
    number,
    { count: number; sumL: number; sumA: number; sumB: number }
  >();

  for (let y = y0; y <= y1; y += step) {
    const row = y * w;
    for (let x = x0; x <= x1; x += step) {
      const idx = row + x;
      const l = lab.l[idx] ?? 0;
      const a = lab.a[idx] ?? 0;
      const b = lab.b[idx] ?? 0;
      const ql = Math.round(l / 3) + 64;
      const qa = Math.round(a / 3) + 64;
      const qb = Math.round(b / 3) + 64;
      const key = (ql << 16) | (qa << 8) | qb;
      const prev = bins.get(key);
      if (prev) {
        prev.count += 1;
        prev.sumL += l;
        prev.sumA += a;
        prev.sumB += b;
      } else {
        bins.set(key, { count: 1, sumL: l, sumA: a, sumB: b });
      }
    }
  }

  let best: { count: number; sumL: number; sumA: number; sumB: number } | null =
    null;
  for (const entry of bins.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  if (!best || best.count === 0) {
    return { l: 0, a: 0, b: 0 };
  }
  return {
    l: best.sumL / best.count,
    a: best.sumA / best.count,
    b: best.sumB / best.count,
  };
}

function estimateCanvasBgLab(lab: LabChannels): LabColor {
  const w = lab.width;
  const h = lab.height;

  const globalBg = estimateModeLabInRegion(lab, 0, 0, w - 1, h - 1, 5);

  // Sample each of the 4 outer edges independently (inset by 3px)
  const topEdge = estimateModeLabInRegion(lab, 0, 2, w - 1, Math.min(h - 1, 6), 4);
  const bottomEdge = estimateModeLabInRegion(
    lab,
    0,
    Math.max(0, h - 7),
    w - 1,
    Math.max(0, h - 3),
    4,
  );
  const leftEdge = estimateModeLabInRegion(lab, 2, 0, Math.min(w - 1, 6), h - 1, 4);
  const rightEdge = estimateModeLabInRegion(
    lab,
    Math.max(0, w - 7),
    0,
    Math.max(0, w - 3),
    h - 1,
    4,
  );

  // Find if all 4 edges are framed by chrome (same edge color on >= 3 edges, and another color
  // appears immediately inward along the mid-width / mid-height scan lines).
  const edges = [topEdge, bottomEdge, leftEdge, rightEdge];
  let matchingTop = 0;
  for (const e of edges) {
    if (labPairDist(e, topEdge) <= 3.0) {
      matchingTop++;
    }
  }

  // Case 1: Only 1 or 2 edges are chrome (e.g. topbar + left sidebar); the remaining outer edges
  // directly expose the canvas background color!
  if (
    labPairDist(bottomEdge, rightEdge) <= 3.0 &&
    (labPairDist(bottomEdge, topEdge) >= 2.5 || labPairDist(bottomEdge, leftEdge) >= 2.5)
  ) {
    return bottomEdge;
  }
  if (
    labPairDist(topEdge, rightEdge) <= 3.0 &&
    (labPairDist(topEdge, bottomEdge) >= 2.5 || labPairDist(topEdge, leftEdge) >= 2.5)
  ) {
    return topEdge;
  }

  // Case 2: All 4 outer edges have the same chrome color; scan inward along vertical probes
  // to check for a 3-layer nesting (chrome -> canvas moat -> inner content -> canvas moat -> chrome).
  if (matchingTop >= 3) {
    const probeXs = [
      Math.floor(w * 0.35),
      Math.floor(w * 0.5),
      Math.floor(w * 0.65),
    ];
    for (const px of probeXs) {
      let moatStart = -1;
      let moatLab: LabColor | null = null;
      let innerStart = -1;
      let returnStart = -1;

      for (let y = 16; y < h - 16; y++) {
        const idx = y * w + px;
        if (moatLab === null) {
          if (labDistToRef(lab, idx, topEdge) >= 3.0) {
            moatStart = y;
            moatLab = {
              l: lab.l[idx] ?? 0,
              a: lab.a[idx] ?? 0,
              b: lab.b[idx] ?? 0,
            };
          }
        } else if (innerStart < 0) {
          if (
            y - moatStart >= 6 &&
            labDistToRef(lab, idx, moatLab) >= 3.0 &&
            labDistToRef(lab, idx, topEdge) >= 3.0
          ) {
            innerStart = y;
          } else if (labDistToRef(lab, idx, topEdge) < 3.0) {
            break;
          }
        } else if (returnStart < 0) {
          if (labDistToRef(lab, idx, moatLab) < 3.0) {
            if (y - innerStart >= 28) {
              returnStart = y;
              break;
            }
            // Ignore thin text glyphs (< 28px) inside a card
            innerStart = -1;
          } else if (labDistToRef(lab, idx, topEdge) < 3.0) {
            break;
          }
        }
      }

      if (moatLab !== null && innerStart >= 0 && returnStart >= 0) {
        return moatLab;
      }
    }
  }

  // Case 3: No chrome framing (or uniform canvas on all 4 edges) -> global image mode
  return globalBg;
}

interface CvChromeDetection {
  readonly panels: readonly { role: 'top' | 'bottom' | 'left' | 'right'; box: BoundingBox }[];
  readonly workBox: BoundingBox;
}

function rowStats(
  lab: LabChannels,
  y: number,
  x0: number,
  x1: number,
  canvasBgLab: LabColor,
): {
  readonly canvasMatchRatio: number;
  readonly modeLab: LabColor;
  readonly modeRatio: number;
  readonly avgEdgeDeltaPrev: number;
} {
  const w = lab.width;
  const step = Math.max(1, Math.floor((x1 - x0 + 1) / 240));
  let total = 0;
  let canvasMatch = 0;
  let edgeDeltaSum = 0;

  const bins = new Map<
    number,
    { count: number; sumL: number; sumA: number; sumB: number }
  >();

  for (let x = x0; x <= x1; x += step) {
    const idx = y * w + x;
    const l = lab.l[idx] ?? 0;
    const a = lab.a[idx] ?? 0;
    const b = lab.b[idx] ?? 0;
    total++;
    if (labDistToRef(lab, idx, canvasBgLab) <= 3.5) {
      canvasMatch++;
    }
    if (y > 0) {
      edgeDeltaSum += labDistAt(lab, idx, (y - 1) * w + x);
    }
    const ql = Math.round(l / 4) + 64;
    const qa = Math.round(a / 4) + 64;
    const qb = Math.round(b / 4) + 64;
    const key = (ql << 16) | (qa << 8) | qb;
    const prev = bins.get(key);
    if (prev) {
      prev.count++;
      prev.sumL += l;
      prev.sumA += a;
      prev.sumB += b;
    } else {
      bins.set(key, { count: 1, sumL: l, sumA: a, sumB: b });
    }
  }

  let best: { count: number; sumL: number; sumA: number; sumB: number } | null =
    null;
  for (const e of bins.values()) {
    if (!best || e.count > best.count) {
      best = e;
    }
  }

  return {
    canvasMatchRatio: total > 0 ? canvasMatch / total : 0,
    modeLab:
      best && best.count > 0
        ? {
            l: best.sumL / best.count,
            a: best.sumA / best.count,
            b: best.sumB / best.count,
          }
        : canvasBgLab,
    modeRatio: total > 0 && best ? best.count / total : 0,
    avgEdgeDeltaPrev: total > 0 ? edgeDeltaSum / total : 0,
  };
}

function colStats(
  lab: LabChannels,
  x: number,
  y0: number,
  y1: number,
  canvasBgLab: LabColor,
): {
  readonly canvasMatchRatio: number;
  readonly modeLab: LabColor;
  readonly modeRatio: number;
  readonly avgEdgeDeltaPrev: number;
} {
  const w = lab.width;
  const step = Math.max(1, Math.floor((y1 - y0 + 1) / 200));
  let total = 0;
  let canvasMatch = 0;
  let edgeDeltaSum = 0;

  const bins = new Map<
    number,
    { count: number; sumL: number; sumA: number; sumB: number }
  >();

  for (let y = y0; y <= y1; y += step) {
    const idx = y * w + x;
    const l = lab.l[idx] ?? 0;
    const a = lab.a[idx] ?? 0;
    const b = lab.b[idx] ?? 0;
    total++;
    if (labDistToRef(lab, idx, canvasBgLab) <= 3.5) {
      canvasMatch++;
    }
    if (x > 0) {
      edgeDeltaSum += labDistAt(lab, idx, y * w + (x - 1));
    }
    const ql = Math.round(l / 4) + 64;
    const qa = Math.round(a / 4) + 64;
    const qb = Math.round(b / 4) + 64;
    const key = (ql << 16) | (qa << 8) | qb;
    const prev = bins.get(key);
    if (prev) {
      prev.count++;
      prev.sumL += l;
      prev.sumA += a;
      prev.sumB += b;
    } else {
      bins.set(key, { count: 1, sumL: l, sumA: a, sumB: b });
    }
  }

  let best: { count: number; sumL: number; sumA: number; sumB: number } | null =
    null;
  for (const e of bins.values()) {
    if (!best || e.count > best.count) {
      best = e;
    }
  }

  return {
    canvasMatchRatio: total > 0 ? canvasMatch / total : 0,
    modeLab:
      best && best.count > 0
        ? {
            l: best.sumL / best.count,
            a: best.sumA / best.count,
            b: best.sumB / best.count,
          }
        : canvasBgLab,
    modeRatio: total > 0 && best ? best.count / total : 0,
    avgEdgeDeltaPrev: total > 0 ? edgeDeltaSum / total : 0,
  };
}

function detectCvChromePanels(
  lab: LabChannels,
  canvasBgLab: LabColor,
): CvChromeDetection {
  const w = lab.width;
  const h = lab.height;
  const maxVertBand = Math.floor(h * 0.72);
  const maxHorizBand = Math.floor(w * 0.72);

  // Top band
  let topH = 0;
  let consecutiveCanvas = 0;
  for (let y = 0; y < maxVertBand; y++) {
    const st = rowStats(lab, y, 0, w - 1, canvasBgLab);
    const distinctBand =
      labPairDist(st.modeLab, canvasBgLab) >= 2.2 && st.canvasMatchRatio < 0.55;
    const borderRow = st.avgEdgeDeltaPrev >= 4.0 && st.modeRatio >= 0.75 && y >= 16;
    if (distinctBand) {
      topH = y + 1;
      consecutiveCanvas = 0;
    } else if (borderRow && topH === 0 && y <= Math.floor(h * 0.4)) {
      // Same-color top bar bounded by a full-width separator line
      topH = y + 1;
      break;
    } else {
      consecutiveCanvas++;
      if (consecutiveCanvas >= 3 || y === 0) {
        break;
      }
    }
  }
  if (topH < 16) topH = 0;

  // Bottom band
  let bottomH = 0;
  consecutiveCanvas = 0;
  const minBottomY = topH + 24;
  for (let y = h - 1; y >= Math.max(minBottomY, h - maxVertBand); y--) {
    const st = rowStats(lab, y, 0, w - 1, canvasBgLab);
    const distinctBand =
      labPairDist(st.modeLab, canvasBgLab) >= 2.2 && st.canvasMatchRatio < 0.55;
    if (distinctBand) {
      bottomH = h - y;
      consecutiveCanvas = 0;
    } else {
      consecutiveCanvas++;
      if (consecutiveCanvas >= 3 || y === h - 1) {
        break;
      }
    }
  }
  if (bottomH < 16) bottomH = 0;

  const midY0 = topH;
  const midY1 = h - bottomH - 1;

  // Left rail
  let leftW = 0;
  if (midY1 - midY0 >= 40) {
    consecutiveCanvas = 0;
    for (let x = 0; x < maxHorizBand; x++) {
      const st = colStats(lab, x, midY0, midY1, canvasBgLab);
      const distinctBand =
        labPairDist(st.modeLab, canvasBgLab) >= 2.2 && st.canvasMatchRatio < 0.55;
      const borderCol = st.avgEdgeDeltaPrev >= 4.0 && st.modeRatio >= 0.75 && x >= 24;
      if (distinctBand) {
        leftW = x + 1;
        consecutiveCanvas = 0;
      } else if (borderCol && leftW === 0 && x <= Math.floor(w * 0.4)) {
        leftW = x + 1;
        break;
      } else {
        consecutiveCanvas++;
        if (consecutiveCanvas >= 3 || x === 0) {
          break;
        }
      }
    }
  }
  if (leftW < 24) leftW = 0;

  // Right rail
  let rightW = 0;
  if (midY1 - midY0 >= 40) {
    consecutiveCanvas = 0;
    const minRightX = leftW + 32;
    for (let x = w - 1; x >= Math.max(minRightX, w - maxHorizBand); x--) {
      const st = colStats(lab, x, midY0, midY1, canvasBgLab);
      const distinctBand =
        labPairDist(st.modeLab, canvasBgLab) >= 2.2 && st.canvasMatchRatio < 0.55;
      if (distinctBand) {
        rightW = w - x;
        consecutiveCanvas = 0;
      } else {
        consecutiveCanvas++;
        if (consecutiveCanvas >= 3 || x === w - 1) {
          break;
        }
      }
    }
  }
  if (rightW < 24) rightW = 0;

  const panels: { role: 'top' | 'bottom' | 'left' | 'right'; box: BoundingBox }[] = [];
  if (topH > 0) {
    panels.push({ role: 'top', box: { x: 0, y: 0, width: w, height: topH } });
  }
  if (bottomH > 0) {
    panels.push({
      role: 'bottom',
      box: { x: 0, y: h - bottomH, width: w, height: bottomH },
    });
  }
  if (leftW > 0) {
    panels.push({
      role: 'left',
      box: { x: 0, y: topH, width: leftW, height: Math.max(0, h - topH - bottomH) },
    });
  }
  if (rightW > 0) {
    panels.push({
      role: 'right',
      box: {
        x: w - rightW,
        y: topH,
        width: rightW,
        height: Math.max(0, h - topH - bottomH),
      },
    });
  }

  return {
    panels,
    workBox: {
      x: leftW,
      y: topH,
      width: Math.max(1, w - leftW - rightW),
      height: Math.max(1, h - topH - bottomH),
    },
  };
}

interface CvRegionComponent {
  readonly box: BoundingBox;
  readonly pixelCount: number;
  readonly rectangularity: number;
  readonly fillLab: LabColor;
  readonly isRedAccent: boolean;
  readonly padding: { top: number; right: number; bottom: number; left: number } | null;
  readonly inkSpanWidth: number;
  readonly rightInkClearance: number;
  readonly leftInkClearance: number;
  readonly minQuadFill: number;
  readonly maxQuadFill: number;
  readonly hasBorder: boolean;
}

interface CvSceneSegmentation {
  readonly cards: readonly CvRegionComponent[];
  readonly buttons: readonly CvRegionComponent[];
  readonly floatingCandidates: readonly CvRegionComponent[];
}

function analyzeRegionDetails(
  png: PNG,
  lab: LabChannels,
  box: BoundingBox,
  pixelCount: number,
  visitedMask: Uint8Array | null,
  componentIdMask: Int32Array | null,
  compId: number,
): CvRegionComponent {
  const w = png.width;
  const x0 = Math.floor(box.x);
  const y0 = Math.floor(box.y);
  const x1 = Math.floor(box.x + box.width - 1);
  const y1 = Math.floor(box.y + box.height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;

  const inset = bw >= 8 && bh >= 8 ? 2 : 1;
  const fillLab = estimateModeLabInRegion(
    lab,
    clamp(x0 + inset, x0, x1),
    clamp(y0 + inset, y0, y1),
    clamp(x1 - inset, x0, x1),
    clamp(y1 - inset, y0, y1),
    bw > 80 || bh > 80 ? 2 : 1,
  );

  // Measure red accent from RGB pixels inside box (either fill or strong red ink/border)
  let redCount = 0;
  let sampledRgb = 0;
  const rgbStep = bw > 80 ? 2 : 1;
  for (let y = y0; y <= y1; y += rgbStep) {
    for (let x = x0; x <= x1; x += rgbStep) {
      const idx = (y * w + x) * 4;
      const r = png.data[idx] ?? 0;
      const g = png.data[idx + 1] ?? 0;
      const b = png.data[idx + 2] ?? 0;
      sampledRgb++;
      if (r >= 165 && r - g >= 65 && r - b >= 65) {
        redCount++;
      }
    }
  }
  const isRedAccent = sampledRgb > 0 && redCount / sampledRgb >= 0.35;

  // Check if perimeter has 1px border differing from fillLab
  let borderSamples = 0;
  let borderDiff = 0;
  for (let x = x0; x <= x1; x += 2) {
    borderSamples += 2;
    if (labDistToRef(lab, y0 * w + x, fillLab) >= 4.0) borderDiff++;
    if (labDistToRef(lab, y1 * w + x, fillLab) >= 4.0) borderDiff++;
  }
  const hasBorder = borderSamples > 0 && borderDiff / borderSamples >= 0.7;

  // Interior ink bounding box (skip 1px outer border if bordered)
  const margin = hasBorder ? 1 : 0;
  const ix0 = x0 + margin;
  const iy0 = y0 + margin;
  const ix1 = x1 - margin;
  const iy1 = y1 - margin;

  let inkMinX = ix1 + 1;
  let inkMaxX = ix0 - 1;
  let inkMinY = iy1 + 1;
  let inkMaxY = iy0 - 1;
  let inkPixels = 0;

  for (let y = iy0; y <= iy1; y++) {
    const row = y * w;
    for (let x = ix0; x <= ix1; x++) {
      const idx = row + x;
      if (labDistToRef(lab, idx, fillLab) >= 6.5) {
        inkPixels++;
        if (x < inkMinX) inkMinX = x;
        if (x > inkMaxX) inkMaxX = x;
        if (y < inkMinY) inkMinY = y;
        if (y > inkMaxY) inkMaxY = y;
      }
    }
  }

  const padding =
    inkPixels >= 4 && inkMinX <= inkMaxX && inkMinY <= inkMaxY
      ? {
          left: inkMinX - x0,
          right: x1 - inkMaxX,
          top: inkMinY - y0,
          bottom: y1 - inkMaxY,
        }
      : null;

  // Quadrant fill ratios to distinguish rounded corners from L-shape overlaps
  const midX = x0 + Math.floor(bw / 2);
  const midY = y0 + Math.floor(bh / 2);
  const quadCounts = [0, 0, 0, 0];
  const quadAreas = [
    Math.max(1, (midX - x0) * (midY - y0)),
    Math.max(1, (x1 - midX + 1) * (midY - y0)),
    Math.max(1, (midX - x0) * (y1 - midY + 1)),
    Math.max(1, (x1 - midX + 1) * (y1 - midY + 1)),
  ];

  if (componentIdMask !== null || visitedMask !== null) {
    for (let y = y0; y <= y1; y++) {
      const qy = y < midY ? 0 : 2;
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const idx = row + x;
        const belongs =
          componentIdMask !== null
            ? componentIdMask[idx] === compId
            : labDistToRef(lab, idx, fillLab) <= 10.0;
        if (belongs) {
          const q = qy + (x < midX ? 0 : 1);
          quadCounts[q] = (quadCounts[q] ?? 0) + 1;
        }
      }
    }
  }

  const quadRatios = quadCounts.map((c, qi) => c / (quadAreas[qi] ?? 1));
  const minQuadFill = Math.min(...quadRatios);
  const maxQuadFill = Math.max(...quadRatios);

  const innerRightEdge = x1 - margin;
  const innerLeftEdge = x0 + margin;
  const rightInkClearance =
    inkPixels >= 4 ? innerRightEdge - inkMaxX : bw;
  const leftInkClearance =
    inkPixels >= 4 ? inkMinX - innerLeftEdge : bw;
  const inkSpanWidth =
    inkPixels >= 4 && inkMaxX >= inkMinX ? inkMaxX - inkMinX + 1 : 0;

  return {
    box: { x: x0, y: y0, width: bw, height: bh },
    pixelCount,
    rectangularity: pixelCount / Math.max(1, bw * bh),
    fillLab,
    isRedAccent,
    padding,
    inkSpanWidth,
    rightInkClearance,
    leftInkClearance,
    minQuadFill,
    maxQuadFill,
    hasBorder,
  };
}

function segmentColorComponentsInBox(
  png: PNG,
  lab: LabChannels,
  region: BoundingBox,
  bgLab: LabColor,
  minW: number,
  minH: number,
  maxW: number,
  maxH: number,
): CvRegionComponent[] {
  const w = png.width;
  const h = png.height;
  const rx0 = clamp(Math.floor(region.x), 0, w - 1);
  const ry0 = clamp(Math.floor(region.y), 0, h - 1);
  const rx1 = clamp(Math.floor(region.x + region.width - 1), rx0, w - 1);
  const ry1 = clamp(Math.floor(region.y + region.height - 1), ry0, h - 1);

  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  if (rw <= 0 || rh <= 0) {
    return [];
  }

  const visited = new Uint8Array(w * h);
  const compIds = new Int32Array(w * h);
  const queue = new Int32Array(rw * rh);
  const results: CvRegionComponent[] = [];
  let nextCompId = 1;

  for (let sy = ry0; sy <= ry1; sy++) {
    for (let sx = rx0; sx <= rx1; sx++) {
      const startIdx = sy * w + sx;
      if (visited[startIdx] === 1) continue;
      visited[startIdx] = 1;

      if (labDistToRef(lab, startIdx, bgLab) < 3.4) {
        continue;
      }

      const compId = nextCompId++;
      const seedL = lab.l[startIdx] ?? 0;
      const seedA = lab.a[startIdx] ?? 0;
      const seedB = lab.b[startIdx] ?? 0;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      compIds[startIdx] = compId;

      let minX = sx;
      let maxX = sx;
      let minY = sy;
      let maxY = sy;
      let count = 0;

      while (head < tail) {
        const curIdx = queue[head++]!;
        count++;
        const cx = curIdx % w;
        const cy = (curIdx - cx) / w;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const curL = lab.l[curIdx] ?? 0;
        const curA = lab.a[curIdx] ?? 0;
        const curB = lab.b[curIdx] ?? 0;

        // 4-connected neighbors
        if (cx > rx0) {
          const nIdx = curIdx - 1;
          if (visited[nIdx] === 0) {
            const nl = lab.l[nIdx] ?? 0;
            const na = lab.a[nIdx] ?? 0;
            const nb = lab.b[nIdx] ?? 0;
            if (
              labDistToRef(lab, nIdx, bgLab) >= 3.4 &&
              Math.hypot(nl - curL, na - curA, nb - curB) <= 5.5 &&
              Math.hypot(nl - seedL, na - seedA, nb - seedB) <= 13.0
            ) {
              visited[nIdx] = 1;
              compIds[nIdx] = compId;
              queue[tail++] = nIdx;
            }
          }
        }
        if (cx < rx1) {
          const nIdx = curIdx + 1;
          if (visited[nIdx] === 0) {
            const nl = lab.l[nIdx] ?? 0;
            const na = lab.a[nIdx] ?? 0;
            const nb = lab.b[nIdx] ?? 0;
            if (
              labDistToRef(lab, nIdx, bgLab) >= 3.4 &&
              Math.hypot(nl - curL, na - curA, nb - curB) <= 5.5 &&
              Math.hypot(nl - seedL, na - seedA, nb - seedB) <= 13.0
            ) {
              visited[nIdx] = 1;
              compIds[nIdx] = compId;
              queue[tail++] = nIdx;
            }
          }
        }
        if (cy > ry0) {
          const nIdx = curIdx - w;
          if (visited[nIdx] === 0) {
            const nl = lab.l[nIdx] ?? 0;
            const na = lab.a[nIdx] ?? 0;
            const nb = lab.b[nIdx] ?? 0;
            if (
              labDistToRef(lab, nIdx, bgLab) >= 3.4 &&
              Math.hypot(nl - curL, na - curA, nb - curB) <= 5.5 &&
              Math.hypot(nl - seedL, na - seedA, nb - seedB) <= 13.0
            ) {
              visited[nIdx] = 1;
              compIds[nIdx] = compId;
              queue[tail++] = nIdx;
            }
          }
        }
        if (cy < ry1) {
          const nIdx = curIdx + w;
          if (visited[nIdx] === 0) {
            const nl = lab.l[nIdx] ?? 0;
            const na = lab.a[nIdx] ?? 0;
            const nb = lab.b[nIdx] ?? 0;
            if (
              labDistToRef(lab, nIdx, bgLab) >= 3.4 &&
              Math.hypot(nl - curL, na - curA, nb - curB) <= 5.5 &&
              Math.hypot(nl - seedL, na - seedA, nb - seedB) <= 13.0
            ) {
              visited[nIdx] = 1;
              compIds[nIdx] = compId;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minW || bh < minH || bw > maxW || bh > maxH) {
        continue;
      }

      results.push(
        analyzeRegionDetails(
          png,
          lab,
          { x: minX, y: minY, width: bw, height: bh },
          count,
          null,
          compIds,
          compId,
        ),
      );
    }
  }

  return results;
}

function segmentCvUiElements(
  png: PNG,
  lab: LabChannels,
  chrome: CvChromeDetection,
  canvasBgLab: LabColor,
): CvSceneSegmentation {
  const w = png.width;
  const h = png.height;

  // Segment top-level components in workspace against canvasBgLab
  const workComps = segmentColorComponentsInBox(
    png,
    lab,
    chrome.workBox,
    canvasBgLab,
    12,
    12,
    Math.floor(w * 0.96),
    Math.floor(h * 0.96),
  );

  const cards: CvRegionComponent[] = [];
  const buttons: CvRegionComponent[] = [];
  const floatingCandidates: CvRegionComponent[] = [];

  for (const comp of workComps) {
    const { box, rectangularity } = comp;
    const isCardSized = box.width >= 60 && box.height >= 40;
    const isButtonSized =
      box.width >= 14 &&
      box.width <= 380 &&
      box.height >= 12 &&
      box.height <= 80;

    // Look for sub-buttons inside cards
    let subButtons: CvRegionComponent[] = [];
    if (isCardSized && box.width * box.height >= 2400) {
      const innerBox: BoundingBox = {
        x: box.x + 1,
        y: box.y + 1,
        width: Math.max(1, box.width - 2),
        height: Math.max(1, box.height - 2),
      };
      const subComps = segmentColorComponentsInBox(
        png,
        lab,
        innerBox,
        comp.fillLab,
        14,
        12,
        Math.min(360, box.width - 4),
        Math.min(80, box.height - 4),
      );
      subButtons = subComps.filter(
        (sc) => sc.rectangularity >= 0.58 && sc.pixelCount >= 120,
      );
      for (const sb of subButtons) {
        buttons.push(sb);
      }
    }

    if (isCardSized && (subButtons.length > 0 || box.height > 72 || box.width > 240)) {
      cards.push(comp);
      // Floating candidate check: prominent contrast or border near edge
      if (
        labPairDist(comp.fillLab, canvasBgLab) >= 4.0 &&
        box.width >= 90 &&
        box.height >= 60
      ) {
        floatingCandidates.push(comp);
      }
    } else if (isButtonSized && rectangularity >= 0.58 && comp.pixelCount >= 120) {
      buttons.push(comp);
      if (box.width >= 110 && box.height >= 72) {
        floatingCandidates.push(comp);
      }
    } else if (isCardSized && rectangularity >= 0.45) {
      cards.push(comp);
    }
  }

  // Also scan inside chrome panels for button-sized controls
  for (const panel of chrome.panels) {
    const panelBg = estimateModeLabInRegion(
      lab,
      Math.floor(panel.box.x),
      Math.floor(panel.box.y),
      Math.floor(panel.box.x + panel.box.width - 1),
      Math.floor(panel.box.y + panel.box.height - 1),
      2,
    );
    const panelButtons = segmentColorComponentsInBox(
      png,
      lab,
      panel.box,
      panelBg,
      14,
      12,
      360,
      Math.min(80, panel.box.height),
    );
    for (const pb of panelButtons) {
      if (pb.rectangularity >= 0.58 && pb.pixelCount >= 120) {
        buttons.push(pb);
      }
    }
  }

  return { cards, buttons, floatingCandidates };
}

// ---------- Law 1: Chrome-to-Canvas Budget ----------

function evaluateLaw1(
  width: number,
  height: number,
  geometry: PostSessionGeometrySnapshot | undefined,
  cvChrome: CvChromeDetection,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  const totalArea = width * height;

  if (geometry) {
    const chromeBoxes = geometry.chromePanels.map((p) => p.box);
    const chromeArea = computeRectUnionArea(chromeBoxes, width, height);
    const chromeRatio = totalArea > 0 ? chromeArea / totalArea : 0;
    const canvasRatio = 1 - chromeRatio;

    if (chromeRatio > MAX_CHROME_RATIO) {
      const largest = geometry.chromePanels.reduce<BoundingBox | undefined>(
        (best, p) => {
          const area = p.box.width * p.box.height;
          if (!best || area > best.width * best.height) {
            return p.box;
          }
          return best;
        },
        undefined,
      );
      violations.push({
        code: 'LAW1_CHROME_OVER_BUDGET',
        lawNumber: 1,
        lawId: LAW_IDS[1],
        severity: chromeRatio > 0.55 ? 'critical' : 'major',
        message: `Fixed chrome occupies ${(chromeRatio * 100).toFixed(1)}% of viewport (limit <= 40.0%); working canvas is ${(canvasRatio * 100).toFixed(1)}% (min >= 60.0%).`,
        ...(largest ? { box: roundBox(largest) } : {}),
        source: 'geometry',
      });
    }

    return {
      lawNumber: 1,
      lawId: LAW_IDS[1],
      passed: violations.length === 0,
      score:
        violations.length === 0
          ? 100
          : clamp(Math.round(100 - (chromeRatio - MAX_CHROME_RATIO) * 200), 0, 65),
      metrics: {
        chromePanelCount: geometry.chromePanels.length,
        chromeAreaPx: Math.round(chromeArea),
        viewportAreaPx: totalArea,
        chromeRatio: Math.round(chromeRatio * 10000) / 10000,
        canvasRatio: Math.round(canvasRatio * 10000) / 10000,
        chromePercent: Math.round(chromeRatio * 1000) / 10,
        canvasPercent: Math.round(canvasRatio * 1000) / 10,
      },
      violations,
    };
  }

  // Pure-CV mode
  const cvBoxes = cvChrome.panels.map((p) => p.box);
  const chromeArea = computeRectUnionArea(cvBoxes, width, height);
  const chromeRatio = totalArea > 0 ? chromeArea / totalArea : 0;
  const canvasRatio = 1 - chromeRatio;

  if (chromeRatio > MAX_CHROME_RATIO) {
    const largest = cvChrome.panels.reduce<BoundingBox | undefined>(
      (best, p) => {
        const area = p.box.width * p.box.height;
        if (!best || area > best.width * best.height) {
          return p.box;
        }
        return best;
      },
      undefined,
    );
    violations.push({
      code: 'LAW1_CHROME_OVER_BUDGET',
      lawNumber: 1,
      lawId: LAW_IDS[1],
      severity: chromeRatio > 0.55 ? 'critical' : 'major',
      message: `CV detected fixed chrome strips occupying ${(chromeRatio * 100).toFixed(1)}% of frame (limit <= 40.0%); working stage is ${(canvasRatio * 100).toFixed(1)}% (min >= 60.0%).`,
      ...(largest ? { box: roundBox(largest) } : {}),
      source: 'cv',
    });
  }

  return {
    lawNumber: 1,
    lawId: LAW_IDS[1],
    passed: violations.length === 0,
    score:
      violations.length === 0
        ? 100
        : clamp(Math.round(100 - (chromeRatio - MAX_CHROME_RATIO) * 200), 0, 65),
    metrics: {
      chromePanelCount: cvChrome.panels.length,
      chromeAreaPx: Math.round(chromeArea),
      viewportAreaPx: totalArea,
      chromeRatio: Math.round(chromeRatio * 10000) / 10000,
      canvasRatio: Math.round(canvasRatio * 10000) / 10000,
      chromePercent: Math.round(chromeRatio * 1000) / 10,
      canvasPercent: Math.round(canvasRatio * 1000) / 10,
      minCanvasRatio: MIN_CANVAS_RATIO,
    },
    violations,
  };
}

// ---------- Law 2: Internal vs External Rhythm & 4px Grid ----------

function measureSiblingContainerGaps(
  boxes: readonly BoundingBox[],
): { readonly gap: number; readonly a: BoundingBox; readonly b: BoundingBox }[] {
  const gaps: { gap: number; a: BoundingBox; b: BoundingBox }[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i]!;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!;
      if (isStrictlyContained(a, b, 0) || isStrictlyContained(b, a, 0)) {
        continue;
      }
      const overlapY =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const overlapX =
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      if (overlapY > 4) {
        const horizGap =
          Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
        if (horizGap > 0 && horizGap <= 240) {
          gaps.push({ gap: horizGap, a, b });
        }
      } else if (overlapX > 4) {
        const vertGap =
          Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
        if (vertGap > 0 && vertGap <= 240) {
          gaps.push({ gap: vertGap, a, b });
        }
      }
    }
  }
  return gaps;
}

function evaluateLaw2(
  geometry: PostSessionGeometrySnapshot | undefined,
  cvSeg: CvSceneSegmentation,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  let offGridCount = 0;
  let crampedCount = 0;
  let gestaltBrokenCount = 0;

  if (geometry) {
    const activeContainers = geometry.containers.filter(
      (c) => c.inFloatingLayerIndex === undefined,
    );

    const internalSpacings: number[] = [];

    for (const c of activeContainers) {
      const p = c.padding;
      const pads = [p.top, p.right, p.bottom, p.left];
      const hasAnyPad = pads.some((v) => v > 0.5);

      // 1. 4px grid check on non-zero paddings and explicit CSS gaps
      for (const padVal of pads) {
        if (padVal > 0.5 && !isDivisibleBy4(padVal)) {
          offGridCount++;
          violations.push({
            code: 'LAW2_OFF_4PX_GRID',
            lawNumber: 2,
            lawId: LAW_IDS[2],
            severity: 'minor',
            message: `Container padding ${padVal.toFixed(1)}px is off the 4px rhythm grid (expected multiple of 4px).`,
            box: roundBox(c.box),
            source: 'geometry',
          });
          break;
        }
      }
      if (c.gapPx !== undefined && c.gapPx > 0.5 && !isDivisibleBy4(c.gapPx)) {
        offGridCount++;
        violations.push({
          code: 'LAW2_OFF_4PX_GRID',
          lawNumber: 2,
          lawId: LAW_IDS[2],
          severity: 'minor',
          message: `Container gap ${c.gapPx.toFixed(1)}px is off the 4px rhythm grid (expected multiple of 4px).`,
          box: roundBox(c.box),
          source: 'geometry',
        });
      }

      // 2. Internal safety margin (paddingX >= 8px, paddingY >= 6px)
      if (c.hasVisualBoundary || hasAnyPad) {
        let minInsetX = Number.POSITIVE_INFINITY;
        let minInsetY = Number.POSITIVE_INFINITY;
        if (hasAnyPad) {
          if (p.left > 0) minInsetX = Math.min(minInsetX, p.left);
          if (p.right > 0) minInsetX = Math.min(minInsetX, p.right);
          if (p.top > 0) minInsetY = Math.min(minInsetY, p.top);
          if (p.bottom > 0) minInsetY = Math.min(minInsetY, p.bottom);
        }
        if (c.childBoxes.length > 0) {
          for (const child of c.childBoxes) {
            const leftInset = child.x - c.box.x;
            const rightInset = c.box.x + c.box.width - (child.x + child.width);
            const topInset = child.y - c.box.y;
            const bottomInset = c.box.y + c.box.height - (child.y + child.height);
            if (leftInset >= 0) minInsetX = Math.min(minInsetX, leftInset);
            if (rightInset >= 0) minInsetX = Math.min(minInsetX, rightInset);
            if (topInset >= 0) minInsetY = Math.min(minInsetY, topInset);
            if (bottomInset >= 0) minInsetY = Math.min(minInsetY, bottomInset);
          }
        }

        if (
          (Number.isFinite(minInsetX) && minInsetX < MIN_PADDING_X - 0.25) ||
          (Number.isFinite(minInsetY) && minInsetY < MIN_PADDING_Y - 0.25)
        ) {
          crampedCount++;
          violations.push({
            code: 'LAW2_INTERNAL_PADDING_CRAMPED',
            lawNumber: 2,
            lawId: LAW_IDS[2],
            severity: 'major',
            message: `Cramped container internal padding (insetX=${Number.isFinite(minInsetX) ? minInsetX.toFixed(1) : 'n/a'}px min 8px, insetY=${Number.isFinite(minInsetY) ? minInsetY.toFixed(1) : 'n/a'}px min 6px).`,
            box: roundBox(c.box),
            source: 'geometry',
          });
        }

        if (hasAnyPad) {
          internalSpacings.push(Math.max(p.top, p.right, p.bottom, p.left));
        }
      }

      // Measure internal gap between children inside visual card/panel containers
      if (c.hasVisualBoundary && c.childBoxes.length >= 2) {
        const childGaps = measureSiblingContainerGaps(c.childBoxes);
        for (const cg of childGaps) {
          internalSpacings.push(cg.gap);
          if (!isDivisibleBy4(cg.gap)) {
            offGridCount++;
            violations.push({
              code: 'LAW2_OFF_4PX_GRID',
              lawNumber: 2,
              lawId: LAW_IDS[2],
              severity: 'minor',
              message: `Internal child gap ${cg.gap.toFixed(1)}px is off the 4px rhythm grid.`,
              box: roundBox(c.box),
              source: 'geometry',
            });
            break;
          }
        }
      }
    }

    // 3. Sibling card external spacing + Gestalt proximity check
    const visualCards = activeContainers.filter((c) => c.hasVisualBoundary);
    const siblingCards = visualCards.filter(
      (c) =>
        !visualCards.some(
          (other) => other !== c && isStrictlyContained(c.box, other.box, 0),
        ),
    );
    const externalGaps = measureSiblingContainerGaps(siblingCards.map((c) => c.box));

    for (const eg of externalGaps) {
      if (!isDivisibleBy4(eg.gap)) {
        offGridCount++;
        violations.push({
          code: 'LAW2_OFF_4PX_GRID',
          lawNumber: 2,
          lawId: LAW_IDS[2],
          severity: 'minor',
          message: `External gap ${eg.gap.toFixed(1)}px between sibling cards is off the 4px rhythm grid.`,
          box: roundBox(eg.a),
          source: 'geometry',
        });
      }
    }

    if (externalGaps.length > 0 && internalSpacings.length > 0) {
      const maxInternal = Math.max(...internalSpacings);
      const minExternal = Math.min(...externalGaps.map((g) => g.gap));
      const offendingExt = externalGaps.find((g) => maxInternal > 0.5 * g.gap + 0.5);
      if (offendingExt) {
        gestaltBrokenCount++;
        violations.push({
          code: 'LAW2_GESTALT_RATIO_BROKEN',
          lawNumber: 2,
          lawId: LAW_IDS[2],
          severity: 'major',
          message: `Gestalt proximity violated: internal spacing (${maxInternal.toFixed(1)}px) > 0.5 * external sibling gap (${offendingExt.gap.toFixed(1)}px).`,
          box: roundBox(offendingExt.a),
          source: 'geometry',
        });
      }

      return {
        lawNumber: 2,
        lawId: LAW_IDS[2],
        passed: violations.length === 0,
        score: computeLawScore(violations),
        metrics: {
          containerCount: activeContainers.length,
          offGridCount,
          crampedCount,
          gestaltBrokenCount,
          maxInternalSpacingPx: Math.round(maxInternal * 10) / 10,
          minExternalSpacingPx: Math.round(minExternal * 10) / 10,
        },
        violations,
      };
    }

    return {
      lawNumber: 2,
      lawId: LAW_IDS[2],
      passed: violations.length === 0,
      score: computeLawScore(violations),
      metrics: {
        containerCount: activeContainers.length,
        offGridCount,
        crampedCount,
        gestaltBrokenCount,
      },
      violations,
    };
  }

  // Pure-CV mode
  const cvInternalSpacings: number[] = [];
  for (const card of cvSeg.cards) {
    if (!card.padding) continue;
    const p = card.padding;
    // Trailing right/bottom void (> 96px) in a large card reflects empty card interior below/right
    // of top-left aligned content rather than CSS padding; always check left/top and tight right/bottom.
    const activePads = [
      p.left,
      p.top,
      ...(p.right <= 96 ? [p.right] : []),
      ...(p.bottom <= 96 ? [p.bottom] : []),
    ];
    for (const pv of activePads) {
      if (pv > 0 && !isDivisibleBy4(pv)) {
        offGridCount++;
        violations.push({
          code: 'LAW2_OFF_4PX_GRID',
          lawNumber: 2,
          lawId: LAW_IDS[2],
          severity: 'minor',
          message: `CV detected card inset ${pv}px off the 4px grid.`,
          box: roundBox(card.box),
          source: 'cv',
        });
        break;
      }
    }
    const minX = Math.min(p.left, p.right);
    const minY = Math.min(p.top, p.bottom);
    if (minX < MIN_PADDING_X || minY < MIN_PADDING_Y) {
      crampedCount++;
      violations.push({
        code: 'LAW2_INTERNAL_PADDING_CRAMPED',
        lawNumber: 2,
        lawId: LAW_IDS[2],
        severity: 'major',
        message: `CV detected cramped card interior inset (paddingX=${minX}px min 8px, paddingY=${minY}px min 6px).`,
        box: roundBox(card.box),
        source: 'cv',
      });
    }
    cvInternalSpacings.push(Math.max(...activePads));
  }

  const cvExternalGaps = measureSiblingContainerGaps(cvSeg.cards.map((c) => c.box));
  for (const eg of cvExternalGaps) {
    if (!isDivisibleBy4(eg.gap)) {
      offGridCount++;
      violations.push({
        code: 'LAW2_OFF_4PX_GRID',
        lawNumber: 2,
        lawId: LAW_IDS[2],
        severity: 'minor',
        message: `CV detected inter-card gap ${eg.gap}px off the 4px grid.`,
        box: roundBox(eg.a),
        source: 'cv',
      });
    }
  }

  if (cvExternalGaps.length > 0 && cvInternalSpacings.length > 0) {
    const maxInternal = Math.max(...cvInternalSpacings);
    const offending = cvExternalGaps.find((g) => maxInternal > 0.5 * g.gap + 0.5);
    if (offending) {
      gestaltBrokenCount++;
      violations.push({
        code: 'LAW2_GESTALT_RATIO_BROKEN',
        lawNumber: 2,
        lawId: LAW_IDS[2],
        severity: 'major',
        message: `CV detected Gestalt proximity violation: internal inset (${maxInternal}px) > 0.5 * external gap (${offending.gap}px).`,
        box: roundBox(offending.a),
        source: 'cv',
      });
    }
  }

  return {
    lawNumber: 2,
    lawId: LAW_IDS[2],
    passed: violations.length === 0,
    score: computeLawScore(violations),
    metrics: {
      cvCardCount: cvSeg.cards.length,
      offGridCount,
      crampedCount,
      gestaltBrokenCount,
    },
    violations,
  };
}

// ---------- Law 3: Minimum Targets & Danger Airlock ----------

function evaluateLaw3(
  densityMode: DensityMode,
  geometry: PostSessionGeometrySnapshot | undefined,
  cvSeg: CvSceneSegmentation,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  const minHeightPx =
    densityMode === 'dense' ? MIN_TARGET_DENSE_PX : MIN_TARGET_STANDARD_PX;

  let smallTargetCount = 0;
  let tooCloseCount = 0;
  let airlockCount = 0;

  if (geometry) {
    const items: readonly PostSessionClickable[] = geometry.clickables;
    for (const c of items) {
      const effectiveMin =
        densityMode === 'dense' ? MIN_TARGET_DENSE_PX : MIN_TARGET_STANDARD_PX;
      if (c.box.height < effectiveMin - 0.25) {
        smallTargetCount++;
        violations.push({
          code: 'LAW3_TARGET_TOO_SMALL',
          lawNumber: 3,
          lawId: LAW_IDS[3],
          severity: 'major',
          message: `Clickable "${c.label || 'control'}" height is ${c.box.height.toFixed(1)}px (minimum >= ${effectiveMin}px in ${densityMode} mode).`,
          box: roundBox(c.box),
          source: 'geometry',
        });
      }
    }

    for (let i = 0; i < items.length; i++) {
      const a = items[i]!;
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j]!;
        if (a.inFloatingLayerIndex !== b.inFloatingLayerIndex) {
          continue;
        }
        if (!areBoxesAlignedNeighbors(a.box, b.box)) {
          continue;
        }
        const gap = boxEdgeGap(a.box, b.box);
        const involvesDanger = a.isDestructive !== b.isDestructive || (a.isDestructive && b.isDestructive);

        if (gap < MIN_CLICKABLE_GAP_PX - 0.25) {
          tooCloseCount++;
          violations.push({
            code: 'LAW3_CLICKABLES_TOO_CLOSE',
            lawNumber: 3,
            lawId: LAW_IDS[3],
            severity: 'major',
            message: `Adjacent clickables "${a.label || 'A'}" and "${b.label || 'B'}" separated by ${gap.toFixed(1)}px (minimum >= ${MIN_CLICKABLE_GAP_PX}px).`,
            box: roundBox(a.box),
            source: 'geometry',
          });
        }

        if ((a.isDestructive || b.isDestructive) && gap < MIN_DANGER_AIRLOCK_PX - 0.25) {
          airlockCount++;
          const dangerCtrl = a.isDestructive ? a : b;
          const safeCtrl = a.isDestructive ? b : a;
          violations.push({
            code: 'LAW3_DANGER_AIRLOCK_VIOLATION',
            lawNumber: 3,
            lawId: LAW_IDS[3],
            severity: 'critical',
            message: `Destructive control "${dangerCtrl.label || 'danger'}" is only ${gap.toFixed(1)}px from "${safeCtrl.label || 'adjacent'}" (danger airlock requires >= ${MIN_DANGER_AIRLOCK_PX}px).`,
            box: roundBox(dangerCtrl.box),
            source: 'geometry',
          });
        } else if (involvesDanger && gap >= MIN_DANGER_AIRLOCK_PX) {
          // Airlock satisfied
        }
      }
    }

    return {
      lawNumber: 3,
      lawId: LAW_IDS[3],
      passed: violations.length === 0,
      score: computeLawScore(violations),
      metrics: {
        clickableCount: items.length,
        minTargetHeightPx: minHeightPx,
        smallTargetCount,
        tooCloseCount,
        airlockViolationCount: airlockCount,
      },
      violations,
    };
  }

  // Pure-CV mode
  const btns = cvSeg.buttons;
  for (const btn of btns) {
    if (btn.box.height < minHeightPx) {
      smallTargetCount++;
      violations.push({
        code: 'LAW3_TARGET_TOO_SMALL',
        lawNumber: 3,
        lawId: LAW_IDS[3],
        severity: 'major',
        message: `CV detected clickable target height ${btn.box.height}px (minimum >= ${minHeightPx}px in ${densityMode} mode).`,
        box: roundBox(btn.box),
        source: 'cv',
      });
    }
  }

  for (let i = 0; i < btns.length; i++) {
    const a = btns[i]!;
    for (let j = i + 1; j < btns.length; j++) {
      const b = btns[j]!;
      if (!areBoxesAlignedNeighbors(a.box, b.box)) {
        continue;
      }
      const gap = boxEdgeGap(a.box, b.box);
      if (gap < MIN_CLICKABLE_GAP_PX) {
        tooCloseCount++;
        violations.push({
          code: 'LAW3_CLICKABLES_TOO_CLOSE',
          lawNumber: 3,
          lawId: LAW_IDS[3],
          severity: 'major',
          message: `CV detected adjacent buttons separated by ${gap.toFixed(1)}px (minimum >= ${MIN_CLICKABLE_GAP_PX}px).`,
          box: roundBox(a.box),
          source: 'cv',
        });
      }
      if ((a.isRedAccent || b.isRedAccent) && gap < MIN_DANGER_AIRLOCK_PX) {
        airlockCount++;
        const redBtn = a.isRedAccent ? a : b;
        violations.push({
          code: 'LAW3_DANGER_AIRLOCK_VIOLATION',
          lawNumber: 3,
          lawId: LAW_IDS[3],
          severity: 'critical',
          message: `CV detected red danger-accented control only ${gap.toFixed(1)}px from adjacent control (danger airlock requires >= ${MIN_DANGER_AIRLOCK_PX}px).`,
          box: roundBox(redBtn.box),
          source: 'cv',
        });
      }
    }
  }

  return {
    lawNumber: 3,
    lawId: LAW_IDS[3],
    passed: violations.length === 0,
    score: computeLawScore(violations),
    metrics: {
      cvButtonCount: btns.length,
      minTargetHeightPx: minHeightPx,
      smallTargetCount,
      tooCloseCount,
      airlockViolationCount: airlockCount,
    },
    violations,
  };
}

// ---------- Law 4: Crowding/Overlap vs Asymmetric Dead Space ----------

function isContainerAncestor(
  containers: readonly PostSessionContainer[],
  maybeAncestorIdx: number,
  descendantIdx: number,
): boolean {
  let cur = containers[descendantIdx]?.parentContainerIndex;
  let steps = 0;
  while (cur !== undefined && steps < containers.length) {
    if (cur === maybeAncestorIdx) {
      return true;
    }
    cur = containers[cur]?.parentContainerIndex;
    steps++;
  }
  return false;
}

function measureVisualOccupancyStrips(
  lab: LabChannels,
  workBox: BoundingBox,
  canvasBgLab: LabColor,
  geometry?: PostSessionGeometrySnapshot,
): {
  readonly leftVoidRatio: number;
  readonly rightVoidRatio: number;
  readonly topVoidRatio: number;
  readonly bottomVoidRatio: number;
  readonly occupiedAreaRatio: number;
  readonly leftVoidPx: number;
  readonly rightVoidPx: number;
  readonly topVoidPx: number;
  readonly bottomVoidPx: number;
} {
  const w = lab.width;
  const h = lab.height;
  const wx0 = clamp(Math.floor(workBox.x), 0, w - 1);
  const wy0 = clamp(Math.floor(workBox.y), 0, h - 1);
  const wx1 = clamp(Math.floor(workBox.x + workBox.width - 1), wx0, w - 1);
  const wy1 = clamp(Math.floor(workBox.y + workBox.height - 1), wy0, h - 1);
  const ww = wx1 - wx0 + 1;
  const wh = wy1 - wy0 + 1;

  const colOccupied = new Uint8Array(ww);
  const rowOccupied = new Uint8Array(wh);
  let occupiedPixels = 0;

  const sampleStepY = wh > 400 ? 2 : 1;
  const sampleStepX = ww > 400 ? 2 : 1;
  let totalSamples = 0;

  // 1. Visual pixel-occupancy + variance scan
  const colHitCount = new Int32Array(ww);
  const rowHitCount = new Int32Array(wh);
  const colSamplesPerCol = Math.max(1, Math.ceil(wh / sampleStepY));
  const rowSamplesPerRow = Math.max(1, Math.ceil(ww / sampleStepX));

  for (let y = wy0; y <= wy1; y += sampleStepY) {
    const ry = y - wy0;
    const rowOff = y * w;
    for (let x = wx0; x <= wx1; x += sampleStepX) {
      const rx = x - wx0;
      const idx = rowOff + x;
      totalSamples++;
      const dBg = labDistToRef(lab, idx, canvasBgLab);
      const dGrad =
        x + 1 <= wx1
          ? Math.abs((lab.l[idx] ?? 0) - (lab.l[idx + 1] ?? 0))
          : 0;
      if (dBg >= 3.2 || dGrad >= 2.5) {
        occupiedPixels++;
        colHitCount[rx] = (colHitCount[rx] ?? 0) + 1;
        rowHitCount[ry] = (rowHitCount[ry] ?? 0) + 1;
      }
    }
  }

  for (let rx = 0; rx < ww; rx += sampleStepX) {
    if ((colHitCount[rx] ?? 0) / colSamplesPerCol >= 0.015) {
      for (let k = 0; k < sampleStepX && rx + k < ww; k++) {
        colOccupied[rx + k] = 1;
      }
    }
  }
  for (let ry = 0; ry < wh; ry += sampleStepY) {
    if ((rowHitCount[ry] ?? 0) / rowSamplesPerRow >= 0.015) {
      for (let k = 0; k < sampleStepY && ry + k < wh; k++) {
        rowOccupied[ry + k] = 1;
      }
    }
  }

  // 2. Geometry occupancy projection when geometry is available
  if (geometry) {
    const occBoxes: BoundingBox[] = [];
    for (const c of geometry.containers) {
      if (c.inFloatingLayerIndex !== undefined) continue;
      if (
        !c.hasVisualBoundary &&
        c.box.width >= ww * 0.85 &&
        c.box.height >= wh * 0.85
      ) {
        continue;
      }
      if (c.hasVisualBoundary) {
        occBoxes.push(c.box);
      }
    }
    for (const clk of geometry.clickables) {
      if (clk.inFloatingLayerIndex === undefined) {
        occBoxes.push(clk.box);
      }
    }
    for (const t of geometry.textNodes) {
      occBoxes.push(t.box);
    }

    for (const box of occBoxes) {
      const ix0 = clamp(Math.floor(box.x) - wx0, 0, ww - 1);
      const ix1 = clamp(Math.ceil(box.x + box.width) - 1 - wx0, 0, ww - 1);
      const iy0 = clamp(Math.floor(box.y) - wy0, 0, wh - 1);
      const iy1 = clamp(Math.ceil(box.y + box.height) - 1 - wy0, 0, wh - 1);
      if (box.x + box.width > wx0 && box.x <= wx1 && box.y + box.height > wy0 && box.y <= wy1) {
        for (let rx = ix0; rx <= ix1; rx++) {
          colOccupied[rx] = 1;
        }
        for (let ry = iy0; ry <= iy1; ry++) {
          rowOccupied[ry] = 1;
        }
      }
    }
  }

  let leftVoidPx = 0;
  while (leftVoidPx < ww && colOccupied[leftVoidPx] === 0) {
    leftVoidPx++;
  }
  let rightVoidPx = 0;
  while (rightVoidPx < ww && colOccupied[ww - 1 - rightVoidPx] === 0) {
    rightVoidPx++;
  }
  let topVoidPx = 0;
  while (topVoidPx < wh && rowOccupied[topVoidPx] === 0) {
    topVoidPx++;
  }
  let bottomVoidPx = 0;
  while (bottomVoidPx < wh && rowOccupied[wh - 1 - bottomVoidPx] === 0) {
    bottomVoidPx++;
  }

  return {
    leftVoidRatio: leftVoidPx / ww,
    rightVoidRatio: rightVoidPx / ww,
    topVoidRatio: topVoidPx / wh,
    bottomVoidRatio: bottomVoidPx / wh,
    occupiedAreaRatio: totalSamples > 0 ? occupiedPixels / totalSamples : 0,
    leftVoidPx,
    rightVoidPx,
    topVoidPx,
    bottomVoidPx,
  };
}

function evaluateLaw4(
  lab: LabChannels,
  canvasBgLab: LabColor,
  cvChrome: CvChromeDetection,
  cvSeg: CvSceneSegmentation,
  geometry: PostSessionGeometrySnapshot | undefined,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  let overlapCount = 0;
  let deadSpaceCount = 0;

  let workBox = cvChrome.workBox;
  if (geometry && geometry.chromePanels.length > 0) {
    let minX = 0;
    let minY = 0;
    let maxX = geometry.viewport.width;
    let maxY = geometry.viewport.height;
    for (const p of geometry.chromePanels) {
      if (p.role === 'top') minY = Math.max(minY, p.box.y + p.box.height);
      if (p.role === 'bottom') maxY = Math.min(maxY, p.box.y);
      if (p.role === 'left') minX = Math.max(minX, p.box.x + p.box.width);
      if (p.role === 'right') maxX = Math.min(maxX, p.box.x);
    }
    if (maxX - minX >= 32 && maxY - minY >= 32) {
      workBox = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      };
    }
  } else if (geometry && geometry.chromePanels.length === 0) {
    workBox = {
      x: 0,
      y: 0,
      width: geometry.viewport.width,
      height: geometry.viewport.height,
    };
  }

  // 1. Crowding / Overlap detection
  if (geometry) {
    const activeContainers = geometry.containers;
    const visualIndices: number[] = [];
    for (let i = 0; i < activeContainers.length; i++) {
      const c = activeContainers[i]!;
      if (c.inFloatingLayerIndex !== undefined) continue;
      if (c.hasVisualBoundary) {
        visualIndices.push(i);
      }
    }

    for (let ii = 0; ii < visualIndices.length; ii++) {
      const idxA = visualIndices[ii]!;
      const a = activeContainers[idxA]!;
      for (let jj = ii + 1; jj < visualIndices.length; jj++) {
        const idxB = visualIndices[jj]!;
        const b = activeContainers[idxB]!;
        if (
          isContainerAncestor(activeContainers, idxA, idxB) ||
          isContainerAncestor(activeContainers, idxB, idxA)
        ) {
          continue;
        }
        if (
          isStrictlyContained(a.box, b.box, 0) ||
          isStrictlyContained(b.box, a.box, 0)
        ) {
          continue;
        }
        const inter = getBoxIntersection(a.box, b.box);
        if (inter && inter.width > 0.5 && inter.height > 0.5) {
          overlapCount++;
          violations.push({
            code: 'LAW4_CROWDING_OVERLAP',
            lawNumber: 4,
            lawId: LAW_IDS[4],
            severity: 'critical',
            message: `Sibling containers overlap by ${inter.width.toFixed(1)}x${inter.height.toFixed(1)}px.`,
            box: roundBox(inter),
            source: 'geometry',
          });
        }
      }
    }

    const clickables = geometry.clickables;
    for (let i = 0; i < clickables.length; i++) {
      const a = clickables[i]!;
      for (let j = i + 1; j < clickables.length; j++) {
        const b = clickables[j]!;
        if (a.inFloatingLayerIndex !== b.inFloatingLayerIndex) {
          continue;
        }
        const inter = getBoxIntersection(a.box, b.box);
        if (inter && inter.width > 0.5 && inter.height > 0.5) {
          overlapCount++;
          violations.push({
            code: 'LAW4_CROWDING_OVERLAP',
            lawNumber: 4,
            lawId: LAW_IDS[4],
            severity: 'critical',
            message: `Controls "${a.label || 'A'}" and "${b.label || 'B'}" overlap by ${inter.width.toFixed(1)}x${inter.height.toFixed(1)}px.`,
            box: roundBox(inter),
            source: 'geometry',
          });
        }
      }
    }
  } else {
    // Pure-CV overlap check
    const cards = cvSeg.cards;
    for (let i = 0; i < cards.length; i++) {
      const a = cards[i]!;
      // L-shape / asymmetric notch check (handles same-color overlaps)
      if (
        a.rectangularity < 0.88 &&
        a.maxQuadFill - a.minQuadFill >= 0.25 &&
        a.minQuadFill < 0.65
      ) {
        overlapCount++;
        violations.push({
          code: 'LAW4_CROWDING_OVERLAP',
          lawNumber: 4,
          lawId: LAW_IDS[4],
          severity: 'critical',
          message: `CV detected occluded/overlapping card geometry (rectangularity=${(a.rectangularity * 100).toFixed(1)}%, minQuad=${(a.minQuadFill * 100).toFixed(0)}%).`,
          box: roundBox(a.box),
          source: 'cv',
        });
      }

      for (let j = i + 1; j < cards.length; j++) {
        const b = cards[j]!;
        if (
          isStrictlyContained(a.box, b.box, 2) ||
          isStrictlyContained(b.box, a.box, 2)
        ) {
          continue;
        }
        const inter = getBoxIntersection(a.box, b.box);
        if (inter && inter.width >= 2 && inter.height >= 2) {
          overlapCount++;
          violations.push({
            code: 'LAW4_CROWDING_OVERLAP',
            lawNumber: 4,
            lawId: LAW_IDS[4],
            severity: 'critical',
            message: `CV detected overlapping sibling cards (${Math.round(inter.width)}x${Math.round(inter.height)}px intersection).`,
            box: roundBox(inter),
            source: 'cv',
          });
        }
      }
    }

    const btns = cvSeg.buttons;
    for (let i = 0; i < btns.length; i++) {
      const a = btns[i]!;
      for (let j = i + 1; j < btns.length; j++) {
        const b = btns[j]!;
        const inter = getBoxIntersection(a.box, b.box);
        if (inter && inter.width >= 2 && inter.height >= 2) {
          overlapCount++;
          violations.push({
            code: 'LAW4_CROWDING_OVERLAP',
            lawNumber: 4,
            lawId: LAW_IDS[4],
            severity: 'critical',
            message: `CV detected overlapping button controls (${Math.round(inter.width)}x${Math.round(inter.height)}px intersection).`,
            box: roundBox(inter),
            source: 'cv',
          });
        }
      }
    }
  }

  // 2. Asymmetric Dead Space Void (> 40% of usable workspace width/height)
  const strips = measureVisualOccupancyStrips(
    lab,
    workBox,
    canvasBgLab,
    geometry,
  );
  const src: 'hybrid' | 'cv' = geometry ? 'hybrid' : 'cv';

  // Only flag asymmetric dead space when there is visible content on the stage
  if (strips.occupiedAreaRatio >= 0.015 || (geometry && geometry.textNodes.length + geometry.clickables.length > 0)) {
    if (
      strips.rightVoidRatio > MAX_DEAD_SPACE_RATIO &&
      strips.leftVoidRatio < 0.25 &&
      strips.rightVoidRatio - strips.leftVoidRatio > 0.25
    ) {
      deadSpaceCount++;
      violations.push({
        code: 'LAW4_ASYMMETRIC_DEAD_SPACE',
        lawNumber: 4,
        lawId: LAW_IDS[4],
        severity: 'major',
        message: `Asymmetric right dead-space void occupies ${(strips.rightVoidRatio * 100).toFixed(1)}% of usable workspace width (limit <= 40.0%, left margin ${(strips.leftVoidRatio * 100).toFixed(1)}%).`,
        box: roundBox({
          x: workBox.x + workBox.width - strips.rightVoidPx,
          y: workBox.y,
          width: strips.rightVoidPx,
          height: workBox.height,
        }),
        source: src,
      });
    } else if (
      strips.leftVoidRatio > MAX_DEAD_SPACE_RATIO &&
      strips.rightVoidRatio < 0.25 &&
      strips.leftVoidRatio - strips.rightVoidRatio > 0.25
    ) {
      deadSpaceCount++;
      violations.push({
        code: 'LAW4_ASYMMETRIC_DEAD_SPACE',
        lawNumber: 4,
        lawId: LAW_IDS[4],
        severity: 'major',
        message: `Asymmetric left dead-space void occupies ${(strips.leftVoidRatio * 100).toFixed(1)}% of usable workspace width (limit <= 40.0%, right margin ${(strips.rightVoidRatio * 100).toFixed(1)}%).`,
        box: roundBox({
          x: workBox.x,
          y: workBox.y,
          width: strips.leftVoidPx,
          height: workBox.height,
        }),
        source: src,
      });
    }

    if (
      strips.bottomVoidRatio > MAX_DEAD_SPACE_RATIO &&
      strips.topVoidRatio < 0.25 &&
      strips.bottomVoidRatio - strips.topVoidRatio > 0.25
    ) {
      deadSpaceCount++;
      violations.push({
        code: 'LAW4_ASYMMETRIC_DEAD_SPACE',
        lawNumber: 4,
        lawId: LAW_IDS[4],
        severity: 'major',
        message: `Asymmetric bottom dead-space void occupies ${(strips.bottomVoidRatio * 100).toFixed(1)}% of usable workspace height (limit <= 40.0%, top margin ${(strips.topVoidRatio * 100).toFixed(1)}%).`,
        box: roundBox({
          x: workBox.x,
          y: workBox.y + workBox.height - strips.bottomVoidPx,
          width: workBox.width,
          height: strips.bottomVoidPx,
        }),
        source: src,
      });
    } else if (
      strips.topVoidRatio > MAX_DEAD_SPACE_RATIO &&
      strips.bottomVoidRatio < 0.25 &&
      strips.topVoidRatio - strips.bottomVoidRatio > 0.25
    ) {
      deadSpaceCount++;
      violations.push({
        code: 'LAW4_ASYMMETRIC_DEAD_SPACE',
        lawNumber: 4,
        lawId: LAW_IDS[4],
        severity: 'major',
        message: `Asymmetric top dead-space void occupies ${(strips.topVoidRatio * 100).toFixed(1)}% of usable workspace height (limit <= 40.0%, bottom margin ${(strips.bottomVoidRatio * 100).toFixed(1)}%).`,
        box: roundBox({
          x: workBox.x,
          y: workBox.y,
          width: workBox.width,
          height: strips.topVoidPx,
        }),
        source: src,
      });
    }
  }

  return {
    lawNumber: 4,
    lawId: LAW_IDS[4],
    passed: violations.length === 0,
    score: computeLawScore(violations),
    metrics: {
      overlapCount,
      deadSpaceCount,
      leftVoidPercent: Math.round(strips.leftVoidRatio * 1000) / 10,
      rightVoidPercent: Math.round(strips.rightVoidRatio * 1000) / 10,
      topVoidPercent: Math.round(strips.topVoidRatio * 1000) / 10,
      bottomVoidPercent: Math.round(strips.bottomVoidRatio * 1000) / 10,
    },
    violations,
  };
}

// ---------- Law 5: Zero Mutilated Truncation & Raw Enums ----------

const RAW_ENUM_REGEX = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;
const SENTINEL_LEAK_REGEX = /(\[object\s+Object\]|\bundefined\b|\bNaN\b)/;
const GARBLED_GLYPH_REGEX =
  /(?:^|\s)[·•▾▸▴▵▼►◄|\/\\—–-](?:\s+[·•▾▸▴▵▼►◄|\/\\—–-])+(?:\s|$)|[▾▸▴▼►◄]\s*[·•]\s*[▾▸▴▼►◄]|[·•]\s+[·•]/;

function checkTextNodeForViolations(
  node: PostSessionTextNode,
  violations: SpacingViolation[],
): {
  mutilated: boolean;
  garbled: boolean;
  rawEnum: boolean;
} {
  const trimmed = node.text.trim();
  let mutilated = false;
  let garbled = false;
  let rawEnum = false;

  if (trimmed.length === 0) {
    return { mutilated, garbled, rawEnum };
  }

  // 1. Mutilated truncation (< 10 visible chars before '...' / '…' or overflow-clipped < 10 visible chars)
  const ellipsisMatch = /^(.*?)(?:\.\.\.|…)\s*$/.exec(trimmed);
  if (ellipsisMatch) {
    const prefix = (ellipsisMatch[1] ?? '').trim();
    if (prefix.length > 0 && prefix.length < 10) {
      mutilated = true;
      violations.push({
        code: 'LAW5_MUTILATED_TRUNCATION',
        lawNumber: 5,
        lawId: LAW_IDS[5],
        severity: 'major',
        message: `Mutilated truncated label "${trimmed}" (${prefix.length} visible chars before ellipsis; minimum 10).`,
        box: roundBox(node.box),
        source: 'geometry',
      });
    }
  } else if (
    node.scrollWidth > node.clientWidth + 2 &&
    node.clientWidth > 0 &&
    node.hasEllipsisOverflow
  ) {
    const estVisibleChars = Math.floor(
      trimmed.length * (node.clientWidth / node.scrollWidth),
    );
    if (estVisibleChars < 10) {
      mutilated = true;
      violations.push({
        code: 'LAW5_MUTILATED_TRUNCATION',
        lawNumber: 5,
        lawId: LAW_IDS[5],
        severity: 'major',
        message: `Text "${trimmed}" truncated via overflow (${node.clientWidth}px/${node.scrollWidth}px, ~${estVisibleChars} visible chars < 10).`,
        box: roundBox(node.box),
        source: 'geometry',
      });
    }
  }

  // 2. Garbled orphan separator glyphs
  if (GARBLED_GLYPH_REGEX.test(trimmed)) {
    garbled = true;
    violations.push({
      code: 'LAW5_GARBLED_GLYPH',
      lawNumber: 5,
      lawId: LAW_IDS[5],
      severity: 'major',
      message: `Garbled orphan separator glyph sequence detected: "${trimmed}".`,
      box: roundBox(node.box),
      source: 'geometry',
    });
  }

  // 3. Raw UPPER_SNAKE_CASE enums or JS runtime sentinels
  const enumMatch = RAW_ENUM_REGEX.exec(trimmed);
  const sentinelMatch = SENTINEL_LEAK_REGEX.exec(trimmed);
  if (enumMatch || sentinelMatch) {
    rawEnum = true;
    violations.push({
      code: 'LAW5_RAW_ENUM_EXPOSED',
      lawNumber: 5,
      lawId: LAW_IDS[5],
      severity: 'major',
      message: `Exposed raw developer enum/sentinel "${enumMatch?.[0] ?? sentinelMatch?.[0] ?? trimmed}" in visible UI text.`,
      box: roundBox(node.box),
      source: 'geometry',
    });
  }

  return { mutilated, garbled, rawEnum };
}

function evaluateLaw5(
  geometry: PostSessionGeometrySnapshot | undefined,
  cvSeg: CvSceneSegmentation,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  let mutilatedCount = 0;
  let garbledCount = 0;
  let rawEnumCount = 0;
  let visualClipCount = 0;

  if (geometry) {
    for (const node of geometry.textNodes) {
      const res = checkTextNodeForViolations(node, violations);
      if (res.mutilated) mutilatedCount++;
      if (res.garbled) garbledCount++;
      if (res.rawEnum) rawEnumCount++;
    }

    // Also inspect clickable labels that might not have been duplicated as standalone textNodes
    const seenLabels = new Set(
      geometry.textNodes.map((n) => `${Math.round(n.box.x)}:${Math.round(n.box.y)}:${n.text.trim()}`),
    );
    for (const clk of geometry.clickables) {
      const key = `${Math.round(clk.box.x)}:${Math.round(clk.box.y)}:${clk.label.trim()}`;
      if (clk.label.trim().length > 0 && !seenLabels.has(key)) {
        const res = checkTextNodeForViolations(
          {
            text: clk.label,
            box: clk.box,
            scrollWidth: clk.box.width,
            clientWidth: clk.box.width,
            hasEllipsisOverflow:
              clk.label.trim().endsWith('...') || clk.label.trim().endsWith('…'),
          },
          violations,
        );
        if (res.mutilated) mutilatedCount++;
        if (res.garbled) garbledCount++;
        if (res.rawEnum) rawEnumCount++;
      }
    }

    return {
      lawNumber: 5,
      lawId: LAW_IDS[5],
      passed: violations.length === 0,
      score: computeLawScore(violations),
      metrics: {
        textNodeCount: geometry.textNodes.length,
        mutilatedCount,
        garbledCount,
        rawEnumCount,
        visualClipCount,
      },
      violations,
    };
  }

  // Pure-CV mode: clipped text ink flush (< 2px) against right inner border of narrow buttons/tabs (< 110px)
  for (const btn of cvSeg.buttons) {
    if (
      btn.box.width < 110 &&
      btn.box.width >= 16 &&
      btn.box.height >= 12 &&
      btn.inkSpanWidth >= 10 &&
      btn.leftInkClearance >= 2 &&
      btn.rightInkClearance < 2
    ) {
      visualClipCount++;
      violations.push({
        code: 'LAW5_VISUAL_TEXT_CLIPPING',
        lawNumber: 5,
        lawId: LAW_IDS[5],
        severity: 'major',
        message: `CV detected text ink flush (${btn.rightInkClearance}px < 2px) against right inner border of narrow ${btn.box.width}px control.`,
        box: roundBox(btn.box),
        source: 'cv',
      });
    }
  }

  return {
    lawNumber: 5,
    lawId: LAW_IDS[5],
    passed: violations.length === 0,
    score: computeLawScore(violations),
    metrics: {
      cvNarrowButtonsChecked: cvSeg.buttons.filter((b) => b.box.width < 110).length,
      visualClipCount,
    },
    violations,
  };
}

// ---------- Law 6: Floating Layer Clamping ----------

function evaluateFloatingLayerGeometry(
  layer: PostSessionFloatingLayer,
  vw: number,
  vh: number,
  violations: SpacingViolation[],
): {
  edgeClipped: boolean;
  missingScroll: boolean;
  closeObscured: boolean;
} {
  let edgeClipped = false;
  let missingScroll = false;
  let closeObscured = false;

  const leftClear = layer.box.x;
  const topClear = layer.box.y;
  const rightClear = vw - (layer.box.x + layer.box.width);
  const bottomClear = vh - (layer.box.y + layer.box.height);
  const minClear = Math.min(leftClear, topClear, rightClear, bottomClear);

  if (minClear < MIN_FLOATING_CLEARANCE_PX - 0.25) {
    edgeClipped = true;
    violations.push({
      code: 'LAW6_FLOATING_EDGE_CLIPPED',
      lawNumber: 6,
      lawId: LAW_IDS[6],
      severity: 'critical',
      message: `Floating ${layer.kind} has only ${minClear.toFixed(1)}px viewport edge clearance (L=${leftClear.toFixed(1)}, T=${topClear.toFixed(1)}, R=${rightClear.toFixed(1)}, B=${bottomClear.toFixed(1)}; minimum >= ${MIN_FLOATING_CLEARANCE_PX}px).`,
      box: roundBox(layer.box),
      source: 'geometry',
    });
  }

  if (
    vh <= COMPACT_VIEWPORT_HEIGHT_PX &&
    (layer.contentHeight > vh - 24 || layer.box.height > vh - 24) &&
    !layer.scrollableY
  ) {
    missingScroll = true;
    violations.push({
      code: 'LAW6_MODAL_MISSING_SCROLL_768P',
      lawNumber: 6,
      lawId: LAW_IDS[6],
      severity: 'critical',
      message: `Tall ${layer.kind} (contentHeight=${layer.contentHeight}px > ${vh - 24}px) at ${vw}x${vh} lacks vertical scroll (scrollableY=false).`,
      box: roundBox(layer.box),
      source: 'geometry',
    });
  }

  if (layer.closeButtonBox) {
    const cb = layer.closeButtonBox;
    const outOfViewport =
      cb.x < 0 ||
      cb.y < 0 ||
      cb.x + cb.width > vw ||
      cb.y + cb.height > vh;
    const hasObscuring =
      layer.obscuringLayerBoxes !== undefined &&
      layer.obscuringLayerBoxes.length > 0;

    if (outOfViewport || hasObscuring) {
      closeObscured = true;
      violations.push({
        code: 'LAW6_CLOSE_BUTTON_OBSCURED',
        lawNumber: 6,
        lawId: LAW_IDS[6],
        severity: 'critical',
        message: outOfViewport
          ? `Floating ${layer.kind} close button pushed outside viewport bounds.`
          : `Floating ${layer.kind} close button is obscured by overlapping layer(s).`,
        box: roundBox(cb),
        source: 'geometry',
      });
    }
  }

  return { edgeClipped, missingScroll, closeObscured };
}

function evaluateLaw6(
  width: number,
  height: number,
  geometry: PostSessionGeometrySnapshot | undefined,
  cvSeg: CvSceneSegmentation,
  cvChrome: CvChromeDetection,
): SpacingLawReport {
  const violations: SpacingViolation[] = [];
  let edgeClippedCount = 0;
  let missingScrollCount = 0;
  let closeObscuredCount = 0;

  if (geometry) {
    for (const layer of geometry.floatingLayers) {
      const res = evaluateFloatingLayerGeometry(layer, width, height, violations);
      if (res.edgeClipped) edgeClippedCount++;
      if (res.missingScroll) missingScrollCount++;
      if (res.closeObscured) closeObscuredCount++;
    }

    return {
      lawNumber: 6,
      lawId: LAW_IDS[6],
      passed: violations.length === 0,
      score: computeLawScore(violations),
      metrics: {
        floatingLayerCount: geometry.floatingLayers.length,
        edgeClippedCount,
        missingScrollCount,
        closeObscuredCount,
      },
      violations,
    };
  }

  // Pure-CV mode: detect elevated overlay panels clipped < 12px against viewport edges
  const checkedCandidates = new Set<CvRegionComponent>();
  const allCandidates = [...cvSeg.floatingCandidates, ...cvSeg.cards];

  for (const cand of allCandidates) {
    if (checkedCandidates.has(cand)) continue;
    checkedCandidates.add(cand);
    const b = cand.box;
    if (b.width < 90 || b.height < 60) continue;

    // Ignore docked chrome strips that span nearly full width/height
    const spansFullWidth = b.width >= width * 0.85;
    const spansFullHeight = b.height >= height * 0.85;
    if (spansFullWidth && spansFullHeight) continue;

    // Also skip if it sits flush inside a detected chrome panel
    const insideChrome = cvChrome.panels.some((p) =>
      isStrictlyContained(b, p.box, -1),
    );
    if (insideChrome) continue;

    const leftClear = b.x;
    const topClear = b.y;
    const rightClear = width - (b.x + b.width);
    const bottomClear = height - (b.y + b.height);
    const minClear = Math.min(leftClear, topClear, rightClear, bottomClear);

    if (minClear < MIN_FLOATING_CLEARANCE_PX) {
      edgeClippedCount++;
      violations.push({
        code: 'LAW6_FLOATING_EDGE_CLIPPED',
        lawNumber: 6,
        lawId: LAW_IDS[6],
        severity: 'critical',
        message: `CV detected elevated overlay/panel with ${minClear}px viewport edge clearance (minimum >= ${MIN_FLOATING_CLEARANCE_PX}px).`,
        box: roundBox(b),
        source: 'cv',
      });
    }
  }

  return {
    lawNumber: 6,
    lawId: LAW_IDS[6],
    passed: violations.length === 0,
    score: computeLawScore(violations),
    metrics: {
      cvOverlayCandidates: checkedCandidates.size,
      edgeClippedCount,
      missingScrollCount,
      closeObscuredCount,
    },
    violations,
  };
}

// ---------- Main Public Entry Points ----------

function normalizeAuditViewport(
  pngWidth: number,
  pngHeight: number,
  vp?: Viewport | ResolvedViewport,
): { width: number; height: number; scaleFactor: number; dpiScalePercent: number } {
  if (!vp) {
    return {
      width: pngWidth,
      height: pngHeight,
      scaleFactor: 1,
      dpiScalePercent: 100,
    };
  }
  if ('scaleFactor' in vp) {
    return {
      width: vp.width,
      height: vp.height,
      scaleFactor: vp.scaleFactor,
      dpiScalePercent: vp.dpiScalePercent,
    };
  }
  const sf = vp.deviceScaleFactor ?? 1;
  return {
    width: vp.width,
    height: vp.height,
    scaleFactor: sf,
    dpiScalePercent: Math.round(sf * 100),
  };
}

export interface CvNormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface CvDetectedZonePanel {
  readonly role: 'top' | 'bottom' | 'left' | 'right';
  readonly box: BoundingBox;
  readonly normalizedRect: CvNormalizedRect;
}

export interface CvZoneTelemetry {
  readonly width: number;
  readonly height: number;
  readonly panels: readonly CvDetectedZonePanel[];
  readonly workBox: BoundingBox;
  readonly normalizedWorkRect: CvNormalizedRect;
  readonly chromeBudgetRatio: number;
  readonly canvasRatio: number;
  readonly cardCount: number;
  readonly buttonCount: number;
}

function toNormalizedRect(box: BoundingBox, w: number, h: number): CvNormalizedRect {
  return {
    x: Math.round((box.x / w) * 10000) / 10000,
    y: Math.round((box.y / h) * 10000) / 10000,
    w: Math.round((box.width / w) * 10000) / 10000,
    h: Math.round((box.height / h) * 10000) / 10000,
  };
}

/**
 * Extracts normalized CV chrome/canvas zones directly from a PNG buffer using
 * Stage 4 LAB background & edge-strip segmentation.
 */
export function extractCvZoneTelemetry(pngBuffer: Buffer): CvZoneTelemetry {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'extractCvZoneTelemetry requires a non-empty PNG Buffer.',
    );
  }
  let png: PNG;
  try {
    png = PNG.sync.read(pngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in extractCvZoneTelemetry: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (png.width < 8 || png.height < 8) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 8x8 for CV zone extraction (received ${png.width}x${png.height}).`,
    );
  }

  const lab = rgbaToLabChannels(png.data, png.width, png.height);
  const canvasBgLab = estimateCanvasBgLab(lab);
  const cvChrome = detectCvChromePanels(lab, canvasBgLab);
  const cvSeg = segmentCvUiElements(png, lab, cvChrome, canvasBgLab);

  const totalArea = png.width * png.height;
  const chromeArea = computeRectUnionArea(
    cvChrome.panels.map((p) => p.box),
    png.width,
    png.height,
  );
  const chromeBudgetRatio =
    totalArea > 0 ? Math.round((chromeArea / totalArea) * 10000) / 10000 : 0;
  const canvasRatio = Math.round((1 - chromeBudgetRatio) * 10000) / 10000;

  return {
    width: png.width,
    height: png.height,
    panels: cvChrome.panels.map((p) => ({
      role: p.role,
      box: roundBox(p.box),
      normalizedRect: toNormalizedRect(p.box, png.width, png.height),
    })),
    workBox: roundBox(cvChrome.workBox),
    normalizedWorkRect: toNormalizedRect(cvChrome.workBox, png.width, png.height),
    chromeBudgetRatio,
    canvasRatio,
    cardCount: cvSeg.cards.length,
    buttonCount: cvSeg.buttons.length,
  };
}

/**
 * Audits a single UI screenshot (and optional post-session DOM geometry) against
 * all 6 Spacing-Physics Physical Laws.
 */
export function auditSpacingFrame(
  input: SpacingAuditInput,
): SpacingAuditReport {
  if (!Buffer.isBuffer(input.pngBuffer) || input.pngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'auditSpacingFrame requires a non-empty PNG Buffer.',
    );
  }

  let png: PNG;
  try {
    png = PNG.sync.read(input.pngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in auditSpacingFrame: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (png.width < 8 || png.height < 8) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 8x8 for spacing physics audit (received ${png.width}x${png.height}).`,
    );
  }

  const vp = normalizeAuditViewport(png.width, png.height, input.viewport);
  const densityMode: DensityMode = input.densityMode ?? 'standard';
  const lab = rgbaToLabChannels(png.data, png.width, png.height);
  const canvasBgLab = estimateCanvasBgLab(lab);
  const cvChrome = detectCvChromePanels(lab, canvasBgLab);
  const cvSeg = segmentCvUiElements(png, lab, cvChrome, canvasBgLab);

  const law1 = evaluateLaw1(png.width, png.height, input.geometry, cvChrome);
  const law2 = evaluateLaw2(input.geometry, cvSeg);
  const law3 = evaluateLaw3(densityMode, input.geometry, cvSeg);
  const law4 = evaluateLaw4(lab, canvasBgLab, cvChrome, cvSeg, input.geometry);
  const law5 = evaluateLaw5(input.geometry, cvSeg);
  const law6 = evaluateLaw6(png.width, png.height, input.geometry, cvSeg, cvChrome);

  const allLaws: readonly SpacingLawReport[] = [
    law1,
    law2,
    law3,
    law4,
    law5,
    law6,
  ];
  const violations = allLaws.flatMap((l) => l.violations);
  const avgScore =
    allLaws.reduce((acc, l) => acc + l.score, 0) / allLaws.length;
  const hasCritical = violations.some((v) => v.severity === 'critical');
  const score0to100 = clamp(
    Math.round(hasCritical ? Math.min(avgScore, 85) : avgScore),
    0,
    100,
  );
  const passed = violations.length === 0;

  const summary = passed
    ? `PASS (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${input.geometry ? 'hybrid-geometry' : 'pure-cv'}]: all 6 spacing physics laws satisfied.`
    : `FAIL (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${input.geometry ? 'hybrid-geometry' : 'pure-cv'}]: ${violations.length} violation(s) [${violations.map((v) => v.code).join(', ')}].`;

  return {
    width: png.width,
    height: png.height,
    scaleFactor: vp.scaleFactor,
    dpiScalePercent: vp.dpiScalePercent,
    densityMode,
    analysisMode: input.geometry ? 'hybrid-geometry' : 'pure-cv',
    score0to100,
    passed,
    laws: { law1, law2, law3, law4, law5, law6 },
    allLaws,
    violations,
    summary,
  };
}

function resolvePresetName(spec: ViewportSpec): string {
  if (typeof spec === 'string') {
    return spec;
  }
  if ('preset' in spec) {
    return spec.preset;
  }
  return spec.label ?? `${spec.width}x${spec.height}`;
}

/**
 * Resizes a post-session-unlocked driver across Windows DPI presets
 * (desktop1080p, win125, laptop768p, win150), captures each PNG + geometry snapshot,
 * audits all 6 laws, and returns a consolidated MultiDpiSpacingReport.
 */
export async function auditSpacingAcrossWindowsPresets(
  driver: PostSessionGeometryDriver,
  unlockToken: string,
  presets: readonly ViewportSpec[] = DEFAULT_WINDOWS_SPACING_PRESETS,
  densityMode: DensityMode = 'standard',
): Promise<MultiDpiSpacingReport> {
  if (presets.length === 0) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'auditSpacingAcrossWindowsPresets requires at least one viewport preset.',
    );
  }

  const entries: PresetSpacingAuditEntry[] = [];
  const allViolations: (SpacingViolation & { readonly presetName: string })[] =
    [];

  for (const spec of presets) {
    const presetName = resolvePresetName(spec);
    const resolvedVp = resolveViewportSpec(spec);
    const activeVp = await driver.resizeViewport(spec);
    const frame: CapturedFrame = await driver.captureRgbaFrame();
    const geometry = await driver.collectPostSessionGeometry(unlockToken);

    const report = auditSpacingFrame({
      pngBuffer: frame.pngBuffer,
      viewport: activeVp ?? resolvedVp,
      geometry,
      densityMode,
    });

    entries.push({
      presetName,
      viewport: activeVp,
      pngBuffer: frame.pngBuffer,
      geometry,
      report,
    });

    for (const v of report.violations) {
      allViolations.push({ ...v, presetName });
    }
  }

  const totalScore = entries.reduce((acc, e) => acc + e.report.score0to100, 0);
  const overallScore0to100 = Math.round(totalScore / entries.length);
  const passed = entries.every((e) => e.report.passed);

  let worst = entries[0]!;
  for (const e of entries.slice(1)) {
    if (
      e.report.score0to100 < worst.report.score0to100 ||
      (e.report.score0to100 === worst.report.score0to100 &&
        e.report.violations.length > worst.report.violations.length)
    ) {
      worst = e;
    }
  }

  const presetLabel =
    worst.presetName in WINDOWS_DPI_PRESETS
      ? WINDOWS_DPI_PRESETS[worst.presetName as WindowsDpiPresetName].label
      : worst.viewport.label;

  const summary = passed
    ? `MULTI-DPI PASS (${overallScore0to100}/100) across ${entries.length} preset(s): 0 violations.`
    : `MULTI-DPI FAIL (${overallScore0to100}/100) across ${entries.length} preset(s): ${allViolations.length} total violation(s); worst preset "${worst.presetName}" (${presetLabel}) scored ${worst.report.score0to100}/100.`;

  return {
    presets: entries,
    overallScore0to100,
    passed,
    worstPreset: {
      presetName: worst.presetName,
      label: presetLabel,
      score0to100: worst.report.score0to100,
      violationCount: worst.report.violations.length,
    },
    totalViolations: allViolations.length,
    violations: allViolations,
    summary,
  };
}
