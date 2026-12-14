import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ZeroRepoJail } from '../jail/ZeroRepoJail.js';
import {
  BlindfoldError,
  type CoordinateRulerOptions,
} from '../types.js';
import { clamp } from './colorMath.js';

export type ScreenQuadrant =
  | 'top-bar'
  | 'left-rail'
  | 'center-stage'
  | 'right-inspector'
  | 'bottom-dock';

export const CANONICAL_QUADRANTS: readonly ScreenQuadrant[] = [
  'top-bar',
  'left-rail',
  'center-stage',
  'right-inspector',
  'bottom-dock',
] as const;

export type ScanClassification = 'INSTANT' | 'SEARCHED' | 'BURIED';

export interface QuadrantBounds {
  readonly quadrant: ScreenQuadrant;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface OverviewPngResult {
  readonly pngBuffer: Buffer;
  readonly width: number;
  readonly height: number;
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface FocusQuadrantOptions {
  readonly attachRuler?: boolean;
  readonly rulerOptions?: CoordinateRulerOptions;
}

export interface FocusedQuadrantResult {
  readonly quadrant: ScreenQuadrant;
  readonly pngBuffer: Buffer;
  readonly ruledPngBuffer: Buffer | null;
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly rulerOffsetX: number;
  readonly rulerOffsetY: number;
  readonly mapLocalToGlobal: (
    localX: number,
    localY: number,
  ) => { readonly x: number; readonly y: number };
}

export interface ActiveScanState {
  readonly targetLabel: string | null;
  readonly overviewCharged: boolean;
  readonly scannedQuadrants: readonly ScreenQuadrant[];
  readonly totalScanSeconds: number;
}

export interface CompletedScanRecord {
  readonly targetLabel: string;
  readonly overviewCharged: boolean;
  readonly scannedQuadrants: readonly ScreenQuadrant[];
  readonly scanCount: number;
  readonly totalScanSeconds: number;
  readonly classification: ScanClassification;
  readonly completedAt: string;
}

export interface QuadrantScanTrackerState {
  readonly activeSearch: ActiveScanState;
  readonly completedSearches: readonly CompletedScanRecord[];
}

export const OVERVIEW_BASE_FIXATION_SECONDS = 0.4;
export const QUADRANT_REPEAT_PENALTY_SECONDS = 0.9;

export const QUADRANT_SCAN_COSTS_SECONDS: Readonly<
  Record<ScreenQuadrant, number>
> = {
  'top-bar': 0.8,
  'center-stage': 0.8,
  'left-rail': 1.1,
  'right-inspector': 1.1,
  'bottom-dock': 1.4,
};

function roundSeconds(val: number): number {
  return Math.round(val * 1000) / 1000;
}

function validateViewportDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 8 ||
    height < 8
  ) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Viewport dimensions must be at least 8x8 (received ${width}x${height}).`,
    );
  }
}

/**
 * Computes deterministic, non-overlapping pixel bounds partitioning (width, height)
 * into the 5 canonical desktop/web quadrants.
 */
export function getAllQuadrantBounds(
  width: number,
  height: number,
): Readonly<Record<ScreenQuadrant, QuadrantBounds>> {
  const w = Math.floor(width);
  const h = Math.floor(height);
  validateViewportDimensions(w, h);

  // Adaptive proportions that gracefully scale down for small test viewports while
  // matching desktop proportions (e.g. 1280x720, 1920x1080).
  const maxTop = Math.max(1, Math.floor(h * 0.25));
  const maxBottom = Math.max(1, Math.floor(h * 0.25));
  let topH = clamp(Math.round(h * 0.10), 1, Math.min(120, maxTop));
  let bottomH = clamp(Math.round(h * 0.12), 1, Math.min(140, maxBottom));

  if (h >= 240) {
    topH = clamp(Math.round(h * 0.10), 32, 120);
    bottomH = clamp(Math.round(h * 0.12), 32, 140);
  }

  // Ensure middle band always has positive height >= 1
  if (topH + bottomH >= h) {
    topH = Math.max(1, Math.floor(h * 0.2));
    bottomH = Math.max(1, Math.floor(h * 0.2));
  }

  const midY = topH;
  const midH = h - topH - bottomH;

  const maxLeft = Math.max(1, Math.floor(w * 0.3));
  const maxRight = Math.max(1, Math.floor(w * 0.3));
  let leftW = clamp(Math.round(w * 0.2), 1, Math.min(340, maxLeft));
  let rightW = clamp(Math.round(w * 0.22), 1, Math.min(380, maxRight));

  if (w >= 320) {
    leftW = clamp(Math.round(w * 0.2), 48, 340);
    rightW = clamp(Math.round(w * 0.22), 48, 380);
  }

  if (leftW + rightW >= w) {
    leftW = Math.max(1, Math.floor(w * 0.25));
    rightW = Math.max(1, Math.floor(w * 0.25));
  }

  const centerW = w - leftW - rightW;

  return {
    'top-bar': {
      quadrant: 'top-bar',
      x: 0,
      y: 0,
      width: w,
      height: topH,
    },
    'left-rail': {
      quadrant: 'left-rail',
      x: 0,
      y: midY,
      width: leftW,
      height: midH,
    },
    'center-stage': {
      quadrant: 'center-stage',
      x: leftW,
      y: midY,
      width: centerW,
      height: midH,
    },
    'right-inspector': {
      quadrant: 'right-inspector',
      x: leftW + centerW,
      y: midY,
      width: rightW,
      height: midH,
    },
    'bottom-dock': {
      quadrant: 'bottom-dock',
      x: 0,
      y: topH + midH,
      width: w,
      height: bottomH,
    },
  };
}

export function getQuadrantBounds(
  quadrant: ScreenQuadrant,
  width: number,
  height: number,
): QuadrantBounds {
  return getAllQuadrantBounds(width, height)[quadrant];
}

export function classifyPointQuadrant(
  x: number,
  y: number,
  width: number,
  height: number,
): ScreenQuadrant {
  const bounds = getAllQuadrantBounds(width, height);
  const cx = clamp(Math.floor(x), 0, Math.floor(width) - 1);
  const cy = clamp(Math.floor(y), 0, Math.floor(height) - 1);

  for (const q of CANONICAL_QUADRANTS) {
    const b = bounds[q];
    if (cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height) {
      return q;
    }
  }
  return 'center-stage';
}

export function classifyScanTime(totalSeconds: number): ScanClassification {
  if (totalSeconds < 1.6) {
    return 'INSTANT';
  }
  if (totalSeconds <= 4.0) {
    return 'SEARCHED';
  }
  return 'BURIED';
}

async function readImageMetadata(
  rawPngBuffer: Buffer,
  label: string,
): Promise<{ width: number; height: number }> {
  if (!Buffer.isBuffer(rawPngBuffer) || rawPngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `${label} must be a non-empty PNG Buffer.`,
    );
  }
  try {
    const meta = await sharp(rawPngBuffer).metadata();
    if (!meta.width || !meta.height || meta.width <= 0 || meta.height <= 0) {
      throw new BlindfoldError(
        'ERR_INVALID_IMAGE',
        `Invalid ${label} image dimensions: ${meta.width}x${meta.height}`,
      );
    }
    return { width: meta.width, height: meta.height };
  } catch (err) {
    if (err instanceof BlindfoldError) {
      throw err;
    }
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to inspect ${label} PNG: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Generates a reduced 640px-wide overview PNG via sharp so the blindfolded agent
 * perceives layout gestalt before spending ocular scan tax on HD quadrants.
 */
export async function generateOverviewPng(
  rawPngBuffer: Buffer,
  targetWidth = 640,
): Promise<OverviewPngResult> {
  if (!Number.isFinite(targetWidth) || targetWidth < 16) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `targetWidth must be >= 16 (received ${targetWidth}).`,
    );
  }
  const { width: originalWidth, height: originalHeight } =
    await readImageMetadata(rawPngBuffer, 'generateOverviewPng');

  const widthInt = Math.round(targetWidth);
  const pngBuffer = await sharp(rawPngBuffer)
    .resize({ width: widthInt })
    .png()
    .toBuffer();

  const outMeta = await readImageMetadata(pngBuffer, 'overview output');
  return {
    pngBuffer,
    width: outMeta.width,
    height: outMeta.height,
    originalWidth,
    originalHeight,
    scaleX: outMeta.width / originalWidth,
    scaleY: outMeta.height / originalHeight,
  };
}

/**
 * Extracts full native HD pixels of a canonical quadrant via sharp, attaches a
 * coordinate ruler via ZeroRepoJail, and returns exact global coordinate offsets.
 */
export async function focusQuadrantHd(
  rawPngBuffer: Buffer,
  quadrant: ScreenQuadrant,
  options: FocusQuadrantOptions = {},
): Promise<FocusedQuadrantResult> {
  const { width: fullWidth, height: fullHeight } = await readImageMetadata(
    rawPngBuffer,
    'focusQuadrantHd',
  );
  const bounds = getQuadrantBounds(quadrant, fullWidth, fullHeight);

  const cropBuffer = await sharp(rawPngBuffer)
    .extract({
      left: bounds.x,
      top: bounds.y,
      width: bounds.width,
      height: bounds.height,
    })
    .png()
    .toBuffer();

  const attachRuler = options.attachRuler ?? true;
  const ruler = attachRuler
    ? ZeroRepoJail.renderCoordinateRulerPng(cropBuffer, options.rulerOptions)
    : null;

  return {
    quadrant,
    pngBuffer: cropBuffer,
    ruledPngBuffer: ruler ? ruler.pngBuffer : null,
    originX: bounds.x,
    originY: bounds.y,
    width: bounds.width,
    height: bounds.height,
    fullWidth,
    fullHeight,
    rulerOffsetX: ruler ? ruler.offsetX : 0,
    rulerOffsetY: ruler ? ruler.offsetY : 0,
    mapLocalToGlobal: (localX: number, localY: number) => ({
      x: bounds.x + localX,
      y: bounds.y + localY,
    }),
  };
}

function createEmptyActiveSearch(): ActiveScanState {
  return {
    targetLabel: null,
    overviewCharged: false,
    scannedQuadrants: [],
    totalScanSeconds: 0,
  };
}

export class QuadrantScanTracker {
  private activeSearch: ActiveScanState;
  private completedSearches: CompletedScanRecord[];

  constructor(initialState?: QuadrantScanTrackerState) {
    if (initialState) {
      this.activeSearch = {
        targetLabel: initialState.activeSearch.targetLabel ?? null,
        overviewCharged: Boolean(initialState.activeSearch.overviewCharged),
        scannedQuadrants: [...initialState.activeSearch.scannedQuadrants],
        totalScanSeconds: Number(initialState.activeSearch.totalScanSeconds) || 0,
      };
      this.completedSearches = [...initialState.completedSearches];
    } else {
      this.activeSearch = createEmptyActiveSearch();
      this.completedSearches = [];
    }
  }

  public static fromState(
    state: QuadrantScanTrackerState,
  ): QuadrantScanTracker {
    return new QuadrantScanTracker(state);
  }

  public static load(filePath: string): QuadrantScanTracker {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return new QuadrantScanTracker();
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw) as QuadrantScanTrackerState;
    return new QuadrantScanTracker(parsed);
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

  public getState(): QuadrantScanTrackerState {
    return {
      activeSearch: {
        ...this.activeSearch,
        scannedQuadrants: [...this.activeSearch.scannedQuadrants],
      },
      completedSearches: [...this.completedSearches],
    };
  }

  public beginSearch(targetLabel?: string): void {
    this.activeSearch = {
      targetLabel: targetLabel ?? null,
      overviewCharged: true,
      scannedQuadrants: [],
      totalScanSeconds: OVERVIEW_BASE_FIXATION_SECONDS,
    };
  }

  public recordOverview(targetLabel?: string): number {
    if (!this.activeSearch.overviewCharged) {
      this.activeSearch = {
        targetLabel: targetLabel ?? this.activeSearch.targetLabel,
        overviewCharged: true,
        scannedQuadrants: [...this.activeSearch.scannedQuadrants],
        totalScanSeconds: roundSeconds(
          this.activeSearch.totalScanSeconds + OVERVIEW_BASE_FIXATION_SECONDS,
        ),
      };
    } else if (targetLabel !== undefined) {
      this.activeSearch = {
        ...this.activeSearch,
        targetLabel,
      };
    }
    return this.activeSearch.totalScanSeconds;
  }

  public recordQuadrantFocus(quadrant: ScreenQuadrant): number {
    if (!this.activeSearch.overviewCharged) {
      this.recordOverview();
    }
    const isRepeat = this.activeSearch.scannedQuadrants.length > 0;
    const quadrantCost = QUADRANT_SCAN_COSTS_SECONDS[quadrant];
    const repeatPenalty = isRepeat ? QUADRANT_REPEAT_PENALTY_SECONDS : 0;
    const nextSeconds = roundSeconds(
      this.activeSearch.totalScanSeconds + quadrantCost + repeatPenalty,
    );

    this.activeSearch = {
      ...this.activeSearch,
      scannedQuadrants: [...this.activeSearch.scannedQuadrants, quadrant],
      totalScanSeconds: nextSeconds,
    };
    return nextSeconds;
  }

  public getCurrentScanSeconds(): number {
    return this.activeSearch.totalScanSeconds;
  }

  public getCurrentClassification(): ScanClassification {
    return classifyScanTime(this.activeSearch.totalScanSeconds);
  }

  public completeSearch(targetLabel?: string): CompletedScanRecord {
    if (!this.activeSearch.overviewCharged) {
      this.recordOverview(targetLabel);
    }
    const totalSeconds = roundSeconds(this.activeSearch.totalScanSeconds);
    const record: CompletedScanRecord = {
      targetLabel:
        targetLabel ?? this.activeSearch.targetLabel ?? 'unnamed-target',
      overviewCharged: this.activeSearch.overviewCharged,
      scannedQuadrants: [...this.activeSearch.scannedQuadrants],
      scanCount: this.activeSearch.scannedQuadrants.length,
      totalScanSeconds: totalSeconds,
      classification: classifyScanTime(totalSeconds),
      completedAt: new Date().toISOString(),
    };
    this.completedSearches.push(record);
    this.activeSearch = createEmptyActiveSearch();
    return record;
  }

  public getCompletedSearches(): readonly CompletedScanRecord[] {
    return [...this.completedSearches];
  }
}
