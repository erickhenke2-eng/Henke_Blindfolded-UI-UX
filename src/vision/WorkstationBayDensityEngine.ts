import { PNG } from 'pngjs';
import {
  WINDOWS_DPI_PRESETS,
  resolveViewportSpec,
  type CapturedFrame,
  type PostSessionContainer,
  type PostSessionElementGeometry,
  type PostSessionGeometrySnapshot,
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
import {
  DEFAULT_WINDOWS_SPACING_PRESETS,
  computeRectUnionArea,
  type PostSessionGeometryDriver,
} from './SpacingPhysicsEngine.js';

export type WorkstationBayViolationCode =
  | 'WEB_CENTERED_CONTAINER_WASTE'
  | 'DOCKED_BAY_OCCUPANCY_BELOW_90'
  | 'MISSING_CRISP_BAY_DIVIDERS'
  | 'WEB_PADDING_INFLATION';

export type WorkstationBayViolationSeverity = 'critical' | 'major' | 'minor';

export interface WorkstationBayDensityViolation {
  readonly code: WorkstationBayViolationCode;
  readonly severity: WorkstationBayViolationSeverity;
  readonly message: string;
  readonly box?: BoundingBox;
  readonly source: 'cv' | 'geometry' | 'hybrid';
}

export interface WorkstationBayDensityInput {
  readonly pngBuffer: Buffer;
  readonly viewport?: Viewport | ResolvedViewport;
  readonly geometry?: PostSessionGeometrySnapshot;
}

export interface WorkstationBayDensityReport {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly analysisMode: 'pure-cv' | 'hybrid-geometry';
  readonly score0to100: number;
  readonly passed: boolean;
  readonly leftEmptyMarginRatio: number;
  readonly rightEmptyMarginRatio: number;
  readonly deadVoidRatio: number;
  readonly dockedBayOccupancyRatio: number;
  readonly crispDividerCount: number;
  readonly maxContainerPaddingPx: number;
  readonly maxHeadingFontSizePx: number;
  readonly maxStructuralRadiusPx: number;
  readonly maxDockedShadowBlurPx: number;
  readonly violations: readonly WorkstationBayDensityViolation[];
  readonly summary: string;
}

export interface PresetWorkstationDensityEntry {
  readonly presetName: string;
  readonly viewport: ResolvedViewport;
  readonly pngBuffer: Buffer;
  readonly geometry: PostSessionGeometrySnapshot;
  readonly report: WorkstationBayDensityReport;
}

export interface MultiDpiWorkstationDensityReport {
  readonly presets: readonly PresetWorkstationDensityEntry[];
  readonly overallScore0to100: number;
  readonly passed: boolean;
  readonly worstPreset: {
    readonly presetName: string;
    readonly label: string;
    readonly score0to100: number;
    readonly violationCount: number;
  };
  readonly totalViolations: number;
  readonly violations: readonly (WorkstationBayDensityViolation & {
    readonly presetName: string;
  })[];
  readonly summary: string;
}

const MAX_LATERAL_EMPTY_MARGIN_RATIO = 0.15;
const MAX_DEAD_VOID_RATIO = 0.25;
const MIN_DOCKED_BAY_OCCUPANCY_RATIO = 0.9;
const MAX_BAY_PADDING_PX = 32;
const MAX_TOOL_HEADING_FONT_PX = 28;
const MAX_STRUCTURAL_RADIUS_PX = 12;
const MAX_DOCKED_SHADOW_BLUR_PX = 24;

const SEVERITY_DEDUCTION: Readonly<Record<WorkstationBayViolationSeverity, number>> = {
  critical: 35,
  major: 22,
  minor: 10,
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundBox(b: BoundingBox): BoundingBox {
  return {
    x: round2(b.x),
    y: round2(b.y),
    width: round2(b.width),
    height: round2(b.height),
  };
}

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
  step = 2,
): LabColor {
  const w = lab.width;
  const cx0 = clamp(Math.floor(x0), 0, w - 1);
  const cx1 = clamp(Math.floor(x1), cx0, w - 1);
  const cy0 = clamp(Math.floor(y0), 0, lab.height - 1);
  const cy1 = clamp(Math.floor(y1), cy0, lab.height - 1);
  const bins = new Map<
    number,
    { count: number; sumL: number; sumA: number; sumB: number }
  >();

  for (let y = cy0; y <= cy1; y += step) {
    const row = y * w;
    for (let x = cx0; x <= cx1; x += step) {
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
        prev.count++;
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
  for (const e of bins.values()) {
    if (!best || e.count > best.count) {
      best = e;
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

interface CvBridgeBounds {
  readonly topBridgeHeightPx: number;
  readonly bottomBridgeHeightPx: number;
  readonly workY0: number;
  readonly workY1: number;
}

function rowHorizontalEdgeScore(
  lab: LabChannels,
  y: number,
  x0: number,
  x1: number,
): number {
  if (y <= 0 || y >= lab.height) {
    return 0;
  }
  const w = lab.width;
  const step = Math.max(1, Math.floor((x1 - x0 + 1) / 180));
  let total = 0;
  let strong = 0;
  for (let x = x0; x <= x1; x += step) {
    total++;
    const d = labDistAt(lab, y * w + x, (y - 1) * w + x);
    if (d >= 2.2) {
      strong++;
    }
  }
  return total > 0 ? strong / total : 0;
}

function detectMasterBridgesCv(lab: LabChannels): CvBridgeBounds {
  const w = lab.width;
  const h = lab.height;
  const x0 = Math.min(w - 1, 8);
  const x1 = Math.max(x0, w - 9);

  let topBridgeHeightPx = 0;
  const topStripLab = estimateModeLabInRegion(lab, x0, 4, x1, Math.min(h - 1, 20), 3);
  const belowTopLab = estimateModeLabInRegion(
    lab,
    x0,
    Math.min(h - 1, 76),
    x1,
    Math.min(h - 1, 140),
    4,
  );
  for (let y = 24; y <= Math.min(68, h - 40); y++) {
    const edgeScore = rowHorizontalEdgeScore(lab, y, x0, x1);
    const nextRowLab = estimateModeLabInRegion(
      lab,
      x0,
      Math.min(h - 1, y + 2),
      x1,
      Math.min(h - 1, y + 6),
      4,
    );
    const prevRowLab = estimateModeLabInRegion(
      lab,
      x0,
      Math.max(0, y - 6),
      x1,
      Math.max(0, y - 2),
      4,
    );
    if (
      edgeScore >= 0.72 &&
      (labPairDist(prevRowLab, nextRowLab) >= 1.8 ||
        labPairDist(topStripLab, belowTopLab) >= 1.8 ||
        rowHorizontalEdgeScore(lab, y + 1, x0, x1) >= 0.6)
    ) {
      topBridgeHeightPx = y;
      break;
    }
  }

  let bottomBridgeHeightPx = 0;
  const bottomStripLab = estimateModeLabInRegion(
    lab,
    x0,
    Math.max(0, h - 18),
    x1,
    Math.max(0, h - 3),
    3,
  );
  const aboveBottomLab = estimateModeLabInRegion(
    lab,
    x0,
    Math.max(0, h - 130),
    x1,
    Math.max(0, h - 70),
    4,
  );
  for (let bh = 20; bh <= Math.min(56, h - topBridgeHeightPx - 40); bh++) {
    const y = h - bh;
    const edgeScore = rowHorizontalEdgeScore(lab, y, x0, x1);
    const prevRowLab = estimateModeLabInRegion(
      lab,
      x0,
      Math.max(0, y - 6),
      x1,
      Math.max(0, y - 2),
      4,
    );
    const nextRowLab = estimateModeLabInRegion(
      lab,
      x0,
      Math.min(h - 1, y + 2),
      x1,
      Math.min(h - 1, y + 6),
      4,
    );
    if (
      edgeScore >= 0.72 &&
      (labPairDist(prevRowLab, nextRowLab) >= 1.8 ||
        labPairDist(bottomStripLab, aboveBottomLab) >= 1.8 ||
        rowHorizontalEdgeScore(lab, y + 1, x0, x1) >= 0.6)
    ) {
      bottomBridgeHeightPx = bh;
      break;
    }
  }

  return {
    topBridgeHeightPx,
    bottomBridgeHeightPx,
    workY0: topBridgeHeightPx,
    workY1: h - bottomBridgeHeightPx - 1,
  };
}

interface CvDividerScanResult {
  readonly verticalDividersX: readonly number[];
  readonly horizontalDividersY: readonly number[];
  readonly crispDividerCount: number;
}

function detectCrispBayDividersCv(
  lab: LabChannels,
  workY0: number,
  workY1: number,
): CvDividerScanResult {
  const w = lab.width;
  const yStart = clamp(workY0 + 3, 0, lab.height - 1);
  const yEnd = clamp(workY1 - 3, yStart, lab.height - 1);
  const spanH = yEnd - yStart + 1;
  if (spanH < 24 || w < 32) {
    return { verticalDividersX: [], horizontalDividersY: [], crispDividerCount: 0 };
  }

  const yStep = Math.max(1, Math.floor(spanH / 64));
  const vertRaw: number[] = [];

  for (let x = 8; x < w - 8; x++) {
    let samples = 0;
    let lineHits = 0;
    for (let y = yStart; y <= yEnd; y += yStep) {
      samples++;
      const idx = y * w + x;
      const dL1 = labDistAt(lab, idx, y * w + (x - 1));
      const dR1 = labDistAt(lab, idx, y * w + (x + 1));
      const dL2 = labDistAt(lab, idx, y * w + (x - 2));
      const dR2 = labDistAt(lab, idx, y * w + (x + 2));
      const stepEdge =
        dL1 >= 2.6 &&
        labDistAt(lab, y * w + (x - 1), y * w + (x - 3)) <= 2.0 &&
        labDistAt(lab, y * w + (x + 1), y * w + (x + 3)) <= 2.0;
      const seamLine = Math.min(dL2, dR2) >= 2.2 && (dL1 >= 2.0 || dR1 >= 2.0);
      if (seamLine || stepEdge) {
        lineHits++;
      }
    }
    if (samples > 0 && lineHits / samples >= 0.45) {
      vertRaw.push(x);
    }
  }

  // Group contiguous columns; accept crisp 1px-3px runs, reject thick >6px bands
  const verticalDividersX: number[] = [];
  let i = 0;
  while (i < vertRaw.length) {
    const start = vertRaw[i]!;
    let end = start;
    while (i + 1 < vertRaw.length && vertRaw[i + 1]! <= end + 2) {
      i++;
      end = vertRaw[i]!;
    }
    if (end - start + 1 <= 4) {
      verticalDividersX.push(Math.round((start + end) / 2));
    }
    i++;
  }

  // Horizontal crisp dividers inside workspace (spanning >= 35% of width)
  const xStart = 8;
  const xEnd = w - 9;
  const xStep = Math.max(1, Math.floor((xEnd - xStart + 1) / 96));
  const horizRaw: number[] = [];
  for (let y = yStart + 8; y <= yEnd - 8; y++) {
    let samples = 0;
    let lineHits = 0;
    for (let x = xStart; x <= xEnd; x += xStep) {
      samples++;
      const idx = y * w + x;
      const dU1 = labDistAt(lab, idx, (y - 1) * w + x);
      const dD1 = labDistAt(lab, idx, (y + 1) * w + x);
      const dU2 = labDistAt(lab, idx, (y - 2) * w + x);
      const dD2 = labDistAt(lab, idx, (y + 2) * w + x);
      const stepEdge =
        dU1 >= 2.6 &&
        labDistAt(lab, (y - 1) * w + x, (y - 3) * w + x) <= 2.0 &&
        labDistAt(lab, (y + 1) * w + x, (y + 3) * w + x) <= 2.0;
      const seamLine = Math.min(dU2, dD2) >= 2.2 && (dU1 >= 2.0 || dD1 >= 2.0);
      if (seamLine || stepEdge) {
        lineHits++;
      }
    }
    if (samples > 0 && lineHits / samples >= 0.35) {
      horizRaw.push(y);
    }
  }

  const horizontalDividersY: number[] = [];
  let hi = 0;
  while (hi < horizRaw.length) {
    const start = horizRaw[hi]!;
    let end = start;
    while (hi + 1 < horizRaw.length && horizRaw[hi + 1]! <= end + 2) {
      hi++;
      end = horizRaw[hi]!;
    }
    if (end - start + 1 <= 4) {
      horizontalDividersY.push(Math.round((start + end) / 2));
    }
    hi++;
  }

  return {
    verticalDividersX,
    horizontalDividersY,
    crispDividerCount: verticalDividersX.length + horizontalDividersY.length,
  };
}

interface CvLateralMarginMetrics {
  readonly leftEmptyMarginRatio: number;
  readonly rightEmptyMarginRatio: number;
  readonly deadVoidRatio: number;
  readonly dockedBayOccupancyRatio: number;
  readonly roundedCardRadiusPx: number;
  readonly inflatedCardPaddingPx: number;
  readonly effectiveDividerCount: number;
}

function analyzeCvWorkspaceDensity(
  lab: LabChannels,
  workY0: number,
  workY1: number,
  dividers: CvDividerScanResult,
): CvLateralMarginMetrics {
  const w = lab.width;
  const y0 = clamp(workY0 + 4, 0, lab.height - 1);
  const y1 = clamp(workY1 - 4, y0, lab.height - 1);
  const spanH = y1 - y0 + 1;
  if (spanH < 16 || w < 32) {
    return {
      leftEmptyMarginRatio: 0,
      rightEmptyMarginRatio: 0,
      deadVoidRatio: 1,
      dockedBayOccupancyRatio: 0,
      roundedCardRadiusPx: 0,
      inflatedCardPaddingPx: 0,
      effectiveDividerCount: 0,
    };
  }

  const leftStripLab = estimateModeLabInRegion(lab, 2, y0, Math.min(w - 1, 14), y1, 2);
  const rightStripLab = estimateModeLabInRegion(lab, Math.max(0, w - 15), y0, w - 3, y1, 2);
  const yStep = Math.max(1, Math.floor(spanH / 120));

  const columnNonBgRatio = (x: number, ref: LabColor): number => {
    let total = 0;
    let diff = 0;
    for (let y = y0; y <= y1; y += yStep) {
      total++;
      if (labDistToRef(lab, y * w + x, ref) >= 3.2) {
        diff++;
      }
    }
    return total > 0 ? diff / total : 0;
  };

  let leftUniformPx = 0;
  for (let x = 0; x < w; x++) {
    if (columnNonBgRatio(x, leftStripLab) >= 0.025) {
      break;
    }
    leftUniformPx++;
  }

  let rightUniformPx = 0;
  for (let x = w - 1; x >= 0; x--) {
    if (columnNonBgRatio(x, rightStripLab) >= 0.025) {
      break;
    }
    rightUniformPx++;
  }

  // Check if outer strips are empty centered-web margins vs functional docked bays.
  // A functional docked bay at the edge has internal text/controls (stopping the uniform scan early)
  // OR is a distinct recessed/anodized bay bounded by a crisp divider while NOT sharing an
  // empty uniform margin on both sides wrapping a centered container.
  const sameOuterBg = labPairDist(leftStripLab, rightStripLab) <= 3.5;
  const bothSidesWideUniform =
    sameOuterBg && leftUniformPx / w > MAX_LATERAL_EMPTY_MARGIN_RATIO && rightUniformPx / w > MAX_LATERAL_EMPTY_MARGIN_RATIO;

  // Exclude outer perimeter edges of a centered floating card surrounded by empty margins
  const effectiveVerticalDividers = bothSidesWideUniform
    ? dividers.verticalDividersX.filter(
        (vx) => vx > leftUniformPx + 3 && vx < w - rightUniformPx - 4,
      )
    : dividers.verticalDividersX;
  const effectiveHorizontalDividers = bothSidesWideUniform
    ? dividers.horizontalDividersY.filter((hy) => {
        // Ignore horizontal edges that span across the centered card border against outer empty background
        const leftEdgeDiff = labDistToRef(lab, hy * w + Math.max(0, leftUniformPx - 2), leftStripLab);
        return leftEdgeDiff >= 3.2;
      })
    : dividers.horizontalDividersY;
  const effectiveDividerCount =
    effectiveVerticalDividers.length + effectiveHorizontalDividers.length;

  const leftEmptyMarginRatio = bothSidesWideUniform ? round4(leftUniformPx / w) : round4(leftUniformPx > w * 0.25 ? leftUniformPx / w : 0);
  const rightEmptyMarginRatio = bothSidesWideUniform ? round4(rightUniformPx / w) : round4(rightUniformPx > w * 0.25 ? rightUniformPx / w : 0);

  // Compute active content/bay occupancy and dead void ratio
  const globalWorkBg = estimateModeLabInRegion(lab, 0, y0, w - 1, y1, 4);
  let activeBgPixels = 0;
  let totalSampled = 0;
  const sxStep = Math.max(1, Math.floor(w / 240));
  const syStep = Math.max(1, Math.floor(spanH / 140));
  for (let y = y0; y <= y1; y += syStep) {
    const row = y * w;
    for (let x = 0; x < w; x += sxStep) {
      totalSampled++;
      if (labDistToRef(lab, row + x, globalWorkBg) <= 3.0) {
        activeBgPixels++;
      }
    }
  }
  const uniformGlobalRatio = totalSampled > 0 ? activeBgPixels / totalSampled : 1;

  // Partition workspace by vertical dividers to verify bay occupancy
  const xBounds = [0, ...dividers.verticalDividersX, w];
  const yBounds = [y0, ...dividers.horizontalDividersY, y1 + 1];
  let occupiedCellArea = 0;
  let emptyCellArea = 0;
  const totalCellArea = w * spanH;

  for (let xi = 0; xi < xBounds.length - 1; xi++) {
    const bx0 = xBounds[xi]!;
    const bx1 = xBounds[xi + 1]!;
    const bw = bx1 - bx0;
    if (bw < 12) continue;

    for (let yi = 0; yi < yBounds.length - 1; yi++) {
      const by0 = yBounds[yi]!;
      const by1 = yBounds[yi + 1]!;
      const bh = by1 - by0;
      if (bh < 12) continue;

      const cellArea = bw * bh;
      const cellMode = estimateModeLabInRegion(lab, bx0 + 3, by0 + 3, bx1 - 4, by1 - 4, 3);
      let cellTotal = 0;
      let cellInk = 0;
      const cxStep = Math.max(1, Math.floor(bw / 60));
      const cyStep = Math.max(1, Math.floor(bh / 60));
      for (let y = by0 + 2; y <= by1 - 3; y += cyStep) {
        for (let x = bx0 + 2; x <= bx1 - 3; x += cxStep) {
          cellTotal++;
          if (labDistToRef(lab, y * w + x, cellMode) >= 3.2) {
            cellInk++;
          }
        }
      }
      const inkRatio = cellTotal > 0 ? cellInk / cellTotal : 0;
      const isOuterEmptyMargin =
        bothSidesWideUniform &&
        ((xi === 0 && leftUniformPx >= bw - 4) ||
          (xi === xBounds.length - 2 && rightUniformPx >= bw - 4));

      if (isOuterEmptyMargin || (inkRatio < 0.002 && dividers.crispDividerCount === 0)) {
        emptyCellArea += cellArea;
      } else {
        occupiedCellArea += cellArea;
      }
    }
  }

  let dockedBayOccupancyRatio =
    totalCellArea > 0 ? occupiedCellArea / totalCellArea : 0;
  let deadVoidRatio =
    totalCellArea > 0 ? emptyCellArea / totalCellArea : 1;

  if (bothSidesWideUniform) {
    const centeredSpanRatio = Math.max(
      0,
      1 - (leftUniformPx + rightUniformPx) / w,
    );
    dockedBayOccupancyRatio = Math.min(dockedBayOccupancyRatio, centeredSpanRatio);
    deadVoidRatio = Math.max(deadVoidRatio, (leftUniformPx + rightUniformPx) / w);
  } else if (dividers.crispDividerCount === 0 && uniformGlobalRatio > 0.88) {
    // Almost completely empty unpartitioned canvas with no dividers
    dockedBayOccupancyRatio = Math.min(dockedBayOccupancyRatio, 1 - uniformGlobalRatio);
    deadVoidRatio = Math.max(deadVoidRatio, uniformGlobalRatio);
  }

  // Detect CV rounded card corner radius & padding inflation when centered card exists
  let roundedCardRadiusPx = 0;
  let inflatedCardPaddingPx = 0;
  if (leftUniformPx > 16 && rightUniformPx > 16 && leftUniformPx + rightUniformPx < w - 60) {
    const cardX0 = leftUniformPx;
    const cardX1 = w - rightUniformPx - 1;
    // Find top and bottom of centered card
    let cardY0 = -1;
    let cardY1 = -1;
    for (let y = y0; y <= y1; y++) {
      if (labDistToRef(lab, y * w + Math.floor((cardX0 + cardX1) / 2), leftStripLab) >= 3.2) {
        cardY0 = y;
        break;
      }
    }
    for (let y = y1; y >= y0; y--) {
      if (labDistToRef(lab, y * w + Math.floor((cardX0 + cardX1) / 2), leftStripLab) >= 3.2) {
        cardY1 = y;
        break;
      }
    }
    if (cardY0 >= 0 && cardY1 - cardY0 >= 40 && cardX1 - cardX0 >= 60) {
      // Corner notch check on top-left corner of centered card
      let cornerGap = 0;
      for (let d = 0; d < 28; d++) {
        if (cardX0 + d <= cardX1 && cardY0 + d <= cardY1) {
          if (labDistToRef(lab, (cardY0 + d) * w + (cardX0 + d), leftStripLab) < 3.0) {
            cornerGap++;
          } else {
            break;
          }
        }
      }
      if (cornerGap >= 4) {
        // Diagonal inset ~= r * (1 - 1/sqrt(2)) ~= 0.2929 * r
        roundedCardRadiusPx = round2(cornerGap / 0.293);
      }
      // Interior padding check
      const cardBg = estimateModeLabInRegion(lab, cardX0 + 16, cardY0 + 16, cardX1 - 16, cardY1 - 16, 3);
      let padLeft = 0;
      for (let x = cardX0 + 2; x < cardX1 - 2; x++) {
        let hit = false;
        for (let y = cardY0 + 2; y <= cardY1 - 2; y += 2) {
          if (labDistToRef(lab, y * w + x, cardBg) >= 4.0) {
            hit = true;
            break;
          }
        }
        if (hit) break;
        padLeft++;
      }
      inflatedCardPaddingPx = padLeft;
    }
  }

  return {
    leftEmptyMarginRatio: round4(clamp(leftEmptyMarginRatio, 0, 1)),
    rightEmptyMarginRatio: round4(clamp(rightEmptyMarginRatio, 0, 1)),
    deadVoidRatio: round4(clamp(deadVoidRatio, 0, 1)),
    dockedBayOccupancyRatio: round4(clamp(dockedBayOccupancyRatio, 0, 1)),
    roundedCardRadiusPx,
    inflatedCardPaddingPx,
    effectiveDividerCount,
  };
}

function isBoxContainedIn(inner: BoundingBox, outer: BoundingBox, tol = 3): boolean {
  return (
    inner.x >= outer.x - tol &&
    inner.y >= outer.y - tol &&
    inner.x + inner.width <= outer.x + outer.width + tol &&
    inner.y + inner.height <= outer.y + outer.height + tol
  );
}

function isTransparentColor(raw?: string): boolean {
  if (!raw) return false;
  const m = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(raw);
  if (m) {
    return Number.parseFloat(m[1] ?? '1') <= 0.05;
  }
  return raw === 'transparent';
}

function isFloatingElement(el: PostSessionElementGeometry, geometry: PostSessionGeometrySnapshot): boolean {
  if (el.dataRole && /^(dialog|alertdialog|menu|listbox|tooltip|popover)$/i.test(el.dataRole)) {
    return true;
  }
  const cls = `${el.className ?? ''} ${el.id ?? ''}`.toLowerCase();
  if (/\b(modal|dialog|popover|tooltip|context-menu|ws-context-menu|ws-cherry-pick|ws-coachmark|dropdown)\b/.test(cls)) {
    return true;
  }
  for (const fl of geometry.floatingLayers) {
    if (
      el.x >= fl.box.x - 2 &&
      el.y >= fl.box.y - 2 &&
      el.x + el.width <= fl.box.x + fl.box.width + 2 &&
      el.y + el.height <= fl.box.y + fl.box.height + 2
    ) {
      return true;
    }
  }
  return false;
}

function countGeometryCrispDividers(
  bays: readonly BoundingBox[],
  containers: readonly PostSessionContainer[],
  elements: readonly PostSessionElementGeometry[],
  workY0: number,
  workY1: number,
): number {
  let count = 0;

  // 1. Adjacent docked bay pairs sharing an edge within 0..3px gap
  const seenPairs = new Set<string>();
  for (let i = 0; i < bays.length; i++) {
    const a = bays[i]!;
    for (let j = i + 1; j < bays.length; j++) {
      const b = bays[j]!;
      const overlapY =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const overlapX =
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const gapX = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width));
      const gapY = Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height));

      const verticalNeighbor = overlapY >= 24 && gapX >= -2 && gapX <= 3;
      const horizontalNeighbor = overlapX >= 24 && gapY >= -2 && gapY <= 3;
      if (verticalNeighbor || horizontalNeighbor) {
        const key = `${i}:${j}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          count++;
        }
      }
    }
  }

  // 2. Explicit 1px-2px divider elements inside workspace
  for (const el of elements) {
    if (el.y + el.height < workY0 || el.y > workY1) continue;
    const isVertDivider = el.width >= 0.75 && el.width <= 2.5 && el.height >= 40;
    const isHorizDivider = el.height >= 0.75 && el.height <= 2.5 && el.width >= 40;
    if (isVertDivider || isHorizDivider) {
      count++;
    }
  }

  // 3. Containers with explicit 1px-2px border dividers
  if (count === 0) {
    for (const c of containers) {
      if (
        c.inFloatingLayerIndex === undefined &&
        c.borderTopWidthPx !== undefined &&
        c.borderTopWidthPx >= 0.75 &&
        c.borderTopWidthPx <= 2.5 &&
        c.box.width >= 80 &&
        c.box.height >= 40
      ) {
        count++;
      }
    }
  }

  return count;
}

/**
 * Audits workspace bay partitioning, density, edge-to-edge occupancy, and web padding inflation.
 * Supports BOTH pure-CV PNG analysis AND hybrid post-session DOM geometry + CV analysis.
 */
export function auditWorkstationBayDensity(
  input: WorkstationBayDensityInput,
): WorkstationBayDensityReport {
  if (!Buffer.isBuffer(input.pngBuffer) || input.pngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'auditWorkstationBayDensity requires a non-empty PNG Buffer.',
    );
  }

  let png: PNG;
  try {
    png = PNG.sync.read(input.pngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in auditWorkstationBayDensity: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (png.width < 16 || png.height < 16) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 16x16 for workstation bay density audit (received ${png.width}x${png.height}).`,
    );
  }

  const vp = normalizeAuditViewport(png.width, png.height, input.viewport);
  const lab = rgbaToLabChannels(png.data, png.width, png.height);
  const cvBridges = detectMasterBridgesCv(lab);

  const geom = input.geometry;
  let workY0 = cvBridges.workY0;
  let workY1 = cvBridges.workY1;

  if (geom) {
    const topPanel = geom.chromePanels.find(
      (p) => p.role === 'top' && p.box.y <= 4 && p.box.width >= geom.viewport.width * 0.85,
    );
    const bottomPanel = geom.chromePanels.find(
      (p) =>
        p.role === 'bottom' &&
        p.box.y + p.box.height >= geom.viewport.height - 4 &&
        p.box.width >= geom.viewport.width * 0.85,
    );
    if (topPanel) {
      workY0 = Math.round(topPanel.box.y + topPanel.box.height);
    }
    if (bottomPanel) {
      workY1 = Math.round(bottomPanel.box.y - 1);
    }
  }

  const cvDividers = detectCrispBayDividersCv(lab, workY0, workY1);
  const cvMetrics = analyzeCvWorkspaceDensity(lab, workY0, workY1, cvDividers);

  const violations: WorkstationBayDensityViolation[] = [];
  let leftEmptyMarginRatio = cvMetrics.leftEmptyMarginRatio;
  let rightEmptyMarginRatio = cvMetrics.rightEmptyMarginRatio;
  let deadVoidRatio = cvMetrics.deadVoidRatio;
  let dockedBayOccupancyRatio = cvMetrics.dockedBayOccupancyRatio;
  let crispDividerCount = cvMetrics.effectiveDividerCount;
  let maxContainerPaddingPx = cvMetrics.inflatedCardPaddingPx;
  let maxHeadingFontSizePx = 0;
  let maxStructuralRadiusPx = cvMetrics.roundedCardRadiusPx;
  let maxDockedShadowBlurPx = 0;

  if (geom) {
    const vw = geom.viewport.width;
    const vh = geom.viewport.height;
    const usableH = Math.max(1, workY1 - workY0 + 1);
    const usableArea = vw * usableH;

    // Collect leaf containers (exclude outer wrappers that solely group >= 2 child bay containers)
    const rawContainers = geom.containers.filter(
      (c) =>
        c.inFloatingLayerIndex === undefined &&
        c.box.width >= 40 &&
        c.box.height >= 24 &&
        !(c.box.width >= vw - 2 && c.box.height >= vh - 2 && !c.hasVisualBoundary),
    );

    const leafContainers = rawContainers.filter((c, idx) => {
      if (c.bayRole) {
        return true;
      }
      const containedChildren = rawContainers.filter(
        (other, oIdx) =>
          oIdx !== idx &&
          other.box.width * other.box.height < c.box.width * c.box.height * 0.9 &&
          isBoxContainedIn(other.box, c.box),
      );
      if (containedChildren.length >= 2) {
        const childUnion = computeRectUnionArea(
          containedChildren.map((cc) => cc.box),
          vw,
          vh,
        );
        if (childUnion >= c.box.width * c.box.height * 0.6) {
          return false;
        }
      }
      return true;
    });

    // Build visible content bounds inside inter-bridge area to detect narrow centered columns
    const visibleContentBoxes: BoundingBox[] = [];
    for (const p of geom.chromePanels) {
      if (p.role === 'left' || p.role === 'right') {
        visibleContentBoxes.push(p.box);
      }
    }
    for (const c of leafContainers) {
      if (c.hasVisualBoundary && !isTransparentColor(c.backgroundColor)) {
        visibleContentBoxes.push(c.box);
      } else if (c.innerContentBox && c.innerContentBox.width > 0 && c.innerContentBox.height > 0) {
        visibleContentBoxes.push(c.innerContentBox);
      } else if (c.childBoxes.length > 0) {
        visibleContentBoxes.push(...c.childBoxes);
      }
    }
    for (const cl of geom.clickables) {
      if (cl.inFloatingLayerIndex === undefined && cl.box.y >= workY0 - 2 && cl.box.y <= workY1 + 2) {
        visibleContentBoxes.push(cl.box);
      }
    }
    for (const tn of geom.textNodes) {
      if (tn.box.y >= workY0 - 2 && tn.box.y <= workY1 + 2 && tn.box.width < vw * 0.95) {
        visibleContentBoxes.push(tn.box);
      }
    }

    if (visibleContentBoxes.length > 0) {
      let minX = vw;
      let maxX = 0;
      for (const b of visibleContentBoxes) {
        if (b.y + b.height < workY0 || b.y > workY1) continue;
        if (b.width >= vw * 0.96) continue;
        minX = Math.min(minX, Math.max(0, b.x));
        maxX = Math.max(maxX, Math.min(vw, b.x + b.width));
      }
      if (maxX > minX) {
        const geomLeftMargin = round4(clamp(minX / vw, 0, 1));
        const geomRightMargin = round4(clamp((vw - maxX) / vw, 0, 1));
        leftEmptyMarginRatio = Math.max(leftEmptyMarginRatio, geomLeftMargin);
        rightEmptyMarginRatio = Math.max(rightEmptyMarginRatio, geomRightMargin);
      }
    }

    // Identify docked bays
    const dockedBayBoxes: BoundingBox[] = [];
    for (const p of geom.chromePanels) {
      if (p.role === 'left' || p.role === 'right') {
        dockedBayBoxes.push({
          x: p.box.x,
          y: Math.max(0, p.box.y - workY0),
          width: p.box.width,
          height: Math.max(0, Math.min(workY1 + 1, p.box.y + p.box.height) - Math.max(workY0, p.box.y)),
        });
      }
    }
    for (const c of leafContainers) {
      const box = c.box;
      if (box.y + box.height < workY0 || box.y > workY1) continue;
      const bLeftMargin = box.x / vw;
      const bRightMargin = (vw - (box.x + box.width)) / vw;
      const isCenteredWebColumn =
        bLeftMargin > MAX_LATERAL_EMPTY_MARGIN_RATIO &&
        bRightMargin > MAX_LATERAL_EMPTY_MARGIN_RATIO &&
        c.isDockedBay !== true;
      const radius = c.borderRadiusPx ?? 0;
      const shadowBlur = c.boxShadowBlurPx ?? 0;
      const qualifiesAsDockedBay =
        c.isDockedBay === true ||
        (c.hasVisualBoundary &&
          !isCenteredWebColumn &&
          radius <= MAX_STRUCTURAL_RADIUS_PX &&
          shadowBlur <= MAX_DOCKED_SHADOW_BLUR_PX);
      if (qualifiesAsDockedBay) {
        const cy0 = Math.max(workY0, box.y);
        const cy1 = Math.min(workY1 + 1, box.y + box.height);
        if (cy1 > cy0) {
          dockedBayBoxes.push({
            x: box.x,
            y: cy0 - workY0,
            width: box.width,
            height: cy1 - cy0,
          });
        }
      }
    }

    const bayUnionArea = computeRectUnionArea(dockedBayBoxes, vw, usableH);
    dockedBayOccupancyRatio = round4(clamp(bayUnionArea / usableArea, 0, 1));

    // Occupied area for dead void check (any real bay or non-wrapper bounded panel)
    const occupiedAreaBoxes: BoundingBox[] = [...dockedBayBoxes];
    for (const c of leafContainers) {
      if (!c.hasVisualBoundary || isTransparentColor(c.backgroundColor)) continue;
      const cy0 = Math.max(workY0, c.box.y);
      const cy1 = Math.min(workY1 + 1, c.box.y + c.box.height);
      if (cy1 > cy0) {
        occupiedAreaBoxes.push({
          x: c.box.x,
          y: cy0 - workY0,
          width: c.box.width,
          height: cy1 - cy0,
        });
      }
    }
    const occupiedUnion = computeRectUnionArea(occupiedAreaBoxes, vw, usableH);
    const geomDeadVoid = round4(clamp(1 - occupiedUnion / usableArea, 0, 1));
    deadVoidRatio = dockedBayOccupancyRatio >= 0.9 ? geomDeadVoid : Math.max(deadVoidRatio, geomDeadVoid);

    const geomDividers = countGeometryCrispDividers(
      dockedBayBoxes,
      leafContainers,
      geom.elements,
      workY0,
      workY1,
    );
    crispDividerCount = Math.max(cvMetrics.effectiveDividerCount, geomDividers);

    // Web Padding Inflation checks from geometry
    for (const c of leafContainers) {
      const maxPad = Math.max(
        c.padding.top,
        c.padding.right,
        c.padding.bottom,
        c.padding.left,
      );
      if (maxPad > maxContainerPaddingPx) {
        maxContainerPaddingPx = round2(maxPad);
      }
      if (
        (c.box.width > 20 || c.box.height > 20) &&
        (c.borderRadiusPx ?? 0) > maxStructuralRadiusPx
      ) {
        maxStructuralRadiusPx = round2(c.borderRadiusPx ?? 0);
      }
      if ((c.boxShadowBlurPx ?? 0) > maxDockedShadowBlurPx) {
        maxDockedShadowBlurPx = round2(c.boxShadowBlurPx ?? 0);
      }
    }

    for (const el of geom.elements) {
      const floating = isFloatingElement(el, geom);
      const isHeadingTag = /^h[1-6]$/.test(el.tag);
      const isHeadingHint =
        isHeadingTag ||
        /\b(title|heading|hero)\b/i.test(`${el.className ?? ''} ${el.id ?? ''}`);
      if ((isHeadingHint || el.fontSizePx > MAX_TOOL_HEADING_FONT_PX) && el.fontSizePx > maxHeadingFontSizePx) {
        maxHeadingFontSizePx = round2(el.fontSizePx);
      }

      // Ignore small <= 20px round LED dots / knobs for structural radius
      const isSmallLedOrKnob = el.width <= 20 && el.height <= 20;
      if (!isSmallLedOrKnob && (el.borderRadiusPx ?? 0) > maxStructuralRadiusPx) {
        maxStructuralRadiusPx = round2(el.borderRadiusPx ?? 0);
      }

      if (!floating && (el.boxShadowBlurPx ?? 0) > maxDockedShadowBlurPx) {
        maxDockedShadowBlurPx = round2(el.boxShadowBlurPx ?? 0);
      }

      const isOuterWrapper =
        el.width >= vw - 2 && el.height >= vh - 2 && isTransparentColor(el.backgroundColor);
      if (!floating && !isOuterWrapper && (el.tag === 'div' || el.tag === 'section' || el.tag === 'aside' || el.tag === 'main')) {
        const elPad = Math.max(
          el.paddingTopPx,
          el.paddingRightPx,
          el.paddingBottomPx,
          el.paddingLeftPx,
        );
        if (elPad > maxContainerPaddingPx) {
          maxContainerPaddingPx = round2(elPad);
        }
      }
    }
  }

  const source: 'cv' | 'geometry' | 'hybrid' = geom ? 'hybrid' : 'cv';

  // Rule 1: WEB_CENTERED_CONTAINER_WASTE
  if (
    (leftEmptyMarginRatio > MAX_LATERAL_EMPTY_MARGIN_RATIO &&
      rightEmptyMarginRatio > MAX_LATERAL_EMPTY_MARGIN_RATIO) ||
    deadVoidRatio > MAX_DEAD_VOID_RATIO
  ) {
    violations.push({
      code: 'WEB_CENTERED_CONTAINER_WASTE',
      severity: 'critical',
      message: `Centered web container waste / dead void detected: leftMargin=${(leftEmptyMarginRatio * 100).toFixed(1)}%, rightMargin=${(rightEmptyMarginRatio * 100).toFixed(1)}%, deadVoid=${(deadVoidRatio * 100).toFixed(1)}% (require <= 15% lateral margins and <= 25% dead void).`,
      box: roundBox({
        x: 0,
        y: workY0,
        width: png.width,
        height: Math.max(1, workY1 - workY0 + 1),
      }),
      source,
    });
  }

  // Rule 2: Docked Bay Partitioning >= 90% & Crisp 1px-2px Dividers
  if (dockedBayOccupancyRatio < MIN_DOCKED_BAY_OCCUPANCY_RATIO) {
    violations.push({
      code: 'DOCKED_BAY_OCCUPANCY_BELOW_90',
      severity: 'critical',
      message: `Docked bay occupancy is ${(dockedBayOccupancyRatio * 100).toFixed(1)}% between master bridges (require >= 90.0%).`,
      box: roundBox({
        x: 0,
        y: workY0,
        width: png.width,
        height: Math.max(1, workY1 - workY0 + 1),
      }),
      source,
    });
  }

  if (crispDividerCount < 1) {
    violations.push({
      code: 'MISSING_CRISP_BAY_DIVIDERS',
      severity: 'major',
      message: `Detected ${crispDividerCount} crisp 1px-2px bay dividers partitioning the inter-bridge workspace (require >= 1).`,
      box: roundBox({
        x: 0,
        y: workY0,
        width: png.width,
        height: Math.max(1, workY1 - workY0 + 1),
      }),
      source,
    });
  }

  // Rule 3: WEB_PADDING_INFLATION
  if (maxContainerPaddingPx > MAX_BAY_PADDING_PX) {
    violations.push({
      code: 'WEB_PADDING_INFLATION',
      severity: 'major',
      message: `Container internal padding ${maxContainerPaddingPx}px exceeds tool bay maximum of ${MAX_BAY_PADDING_PX}px.`,
      source,
    });
  }
  if (maxHeadingFontSizePx > MAX_TOOL_HEADING_FONT_PX) {
    violations.push({
      code: 'WEB_PADDING_INFLATION',
      severity: 'major',
      message: `Tool heading font size ${maxHeadingFontSizePx}px exceeds maximum of ${MAX_TOOL_HEADING_FONT_PX}px.`,
      source,
    });
  }
  if (maxStructuralRadiusPx > MAX_STRUCTURAL_RADIUS_PX) {
    violations.push({
      code: 'WEB_PADDING_INFLATION',
      severity: 'major',
      message: `Structural container/panel border-radius ${maxStructuralRadiusPx}px exceeds workstation maximum of ${MAX_STRUCTURAL_RADIUS_PX}px.`,
      source,
    });
  }
  if (maxDockedShadowBlurPx > MAX_DOCKED_SHADOW_BLUR_PX) {
    violations.push({
      code: 'WEB_PADDING_INFLATION',
      severity: 'major',
      message: `Non-floating docked container box-shadow blur ${maxDockedShadowBlurPx}px exceeds maximum of ${MAX_DOCKED_SHADOW_BLUR_PX}px.`,
      source,
    });
  }

  let score = 100;
  for (const v of violations) {
    score -= SEVERITY_DEDUCTION[v.severity];
  }
  const hasCritical = violations.some((v) => v.severity === 'critical');
  const score0to100 = clamp(
    Math.round(hasCritical ? Math.min(score, 85) : score),
    0,
    100,
  );
  const passed = violations.length === 0;
  const analysisMode = geom ? 'hybrid-geometry' : 'pure-cv';

  const summary = passed
    ? `PASS (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${analysisMode}]: ${(dockedBayOccupancyRatio * 100).toFixed(1)}% docked bay occupancy, ${crispDividerCount} crisp divider(s), 0 web bloat violations.`
    : `FAIL (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${analysisMode}]: ${violations.length} violation(s) [${violations.map((v) => v.code).join(', ')}].`;

  return {
    width: png.width,
    height: png.height,
    scaleFactor: vp.scaleFactor,
    dpiScalePercent: vp.dpiScalePercent,
    analysisMode,
    score0to100,
    passed,
    leftEmptyMarginRatio,
    rightEmptyMarginRatio,
    deadVoidRatio,
    dockedBayOccupancyRatio,
    crispDividerCount,
    maxContainerPaddingPx,
    maxHeadingFontSizePx,
    maxStructuralRadiusPx,
    maxDockedShadowBlurPx,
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
 * Audits WorkstationBayDensity across Windows DPI presets (desktop1080p, win125, laptop768p, win150).
 */
export async function auditWorkstationBayDensityAcrossPresets(
  driver: PostSessionGeometryDriver,
  unlockToken: string,
  presets: readonly ViewportSpec[] = DEFAULT_WINDOWS_SPACING_PRESETS,
): Promise<MultiDpiWorkstationDensityReport> {
  if (presets.length === 0) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'auditWorkstationBayDensityAcrossPresets requires at least one viewport preset.',
    );
  }

  const entries: PresetWorkstationDensityEntry[] = [];
  const allViolations: (WorkstationBayDensityViolation & {
    readonly presetName: string;
  })[] = [];

  for (const spec of presets) {
    const presetName = resolvePresetName(spec);
    const resolvedVp = resolveViewportSpec(spec);
    const activeVp = await driver.resizeViewport(spec);
    const frame: CapturedFrame = await driver.captureRgbaFrame();
    const geometry = await driver.collectPostSessionGeometry(unlockToken);

    const report = auditWorkstationBayDensity({
      pngBuffer: frame.pngBuffer,
      viewport: activeVp ?? resolvedVp,
      geometry,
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
    ? `MULTI-DPI WORKSTATION DENSITY PASS (${overallScore0to100}/100) across ${entries.length} preset(s): 0 violations.`
    : `MULTI-DPI WORKSTATION DENSITY FAIL (${overallScore0to100}/100) across ${entries.length} preset(s): ${allViolations.length} total violation(s); worst preset "${worst.presetName}" (${presetLabel}) scored ${worst.report.score0to100}/100.`;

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
