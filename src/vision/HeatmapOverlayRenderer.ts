import { PNG } from 'pngjs';
import { BlindfoldError, type RgbaColor } from '../types.js';
import {
  FONT_HEIGHT,
  drawLineH,
  drawLineV,
  drawRectFilled,
  drawTextOnPng,
  measureTextWidth,
} from '../utils/bitmapFont.js';
import type {
  BoundingBox,
  SquintAnalysisResult,
} from './BiologicalSquintEngine.js';
import type { ButtonCamouflageReport } from './ButtonCamouflageScorer.js';
import { clamp } from './colorMath.js';
import type { SpacingAuditReport } from './SpacingPhysicsEngine.js';

export type HeatmapZoneSeverity = 'green' | 'amber' | 'red';

export interface HeatmapOverlayRegion {
  readonly box: BoundingBox;
  readonly severity: HeatmapZoneSeverity;
  readonly label: string;
  readonly fillAlpha?: number;
  readonly borderThickness?: number;
}

export interface HeatmapPointAlert {
  readonly x: number;
  readonly y: number;
  readonly label?: string;
}

export interface HeatmapOverlayOptions {
  readonly regions?: readonly HeatmapOverlayRegion[];
  readonly spacingReport?: SpacingAuditReport;
  readonly camouflageReports?: readonly ButtonCamouflageReport[];
  readonly squintResult?: SquintAnalysisResult;
  readonly deadClicks?: readonly HeatmapPointAlert[];
  readonly uxTrapLoops?: readonly HeatmapPointAlert[];
  readonly healthyStageBox?: BoundingBox;
  readonly fillAlpha?: number;
  readonly borderThickness?: number;
}

export const HEATMAP_COLORS: Readonly<Record<HeatmapZoneSeverity, RgbaColor>> = {
  green: { r: 34, g: 197, b: 94, a: 255 },   // #22C55E
  amber: { r: 245, g: 158, b: 11, a: 255 },  // #F59E0B
  red: { r: 239, g: 68, b: 68, a: 255 },     // #EF4444
};

const LABEL_BACKING_COLOR: RgbaColor = { r: 15, g: 23, b: 42, a: 235 };
const LABEL_TEXT_COLOR: RgbaColor = { r: 248, g: 250, b: 252, a: 255 };
const HALO_DARK_COLOR: RgbaColor = { r: 10, g: 14, b: 22, a: 255 };

function decodePngOrThrow(buffer: Buffer, context: string): PNG {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `${context} requires a non-empty PNG Buffer.`,
    );
  }
  let png: PNG;
  try {
    png = PNG.sync.read(buffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in ${context}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (png.width < 8 || png.height < 8) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image in ${context} must be at least 8x8 (received ${png.width}x${png.height}).`,
    );
  }
  return png;
}

function blendPixel(
  png: PNG,
  x: number,
  y: number,
  color: RgbaColor,
  alpha: number,
): void {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= png.width || py >= png.height) {
    return;
  }
  const idx = (py * png.width + px) * 4;
  const inv = 1 - alpha;
  png.data[idx] = Math.round((png.data[idx] ?? 0) * inv + color.r * alpha);
  png.data[idx + 1] = Math.round((png.data[idx + 1] ?? 0) * inv + color.g * alpha);
  png.data[idx + 2] = Math.round((png.data[idx + 2] ?? 0) * inv + color.b * alpha);
  png.data[idx + 3] = 255;
}

function blendRect(
  png: PNG,
  box: BoundingBox,
  color: RgbaColor,
  alpha: number,
): void {
  const x0 = clamp(Math.floor(box.x), 0, png.width);
  const y0 = clamp(Math.floor(box.y), 0, png.height);
  const x1 = clamp(Math.ceil(box.x + box.width), x0, png.width);
  const y1 = clamp(Math.ceil(box.y + box.height), y0, png.height);
  const a = clamp(alpha, 0, 1);

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      blendPixel(png, x, y, color, a);
    }
  }
}

function drawCrispBoxBorder(
  png: PNG,
  box: BoundingBox,
  color: RgbaColor,
  thickness: number,
): void {
  const tMax = Math.max(1, Math.floor(thickness));
  const x0 = clamp(Math.floor(box.x), 0, png.width - 1);
  const y0 = clamp(Math.floor(box.y), 0, png.height - 1);
  const x1 = clamp(Math.floor(box.x + box.width - 1), x0, png.width - 1);
  const y1 = clamp(Math.floor(box.y + box.height - 1), y0, png.height - 1);

  for (let t = 0; t < tMax; t++) {
    const lx0 = Math.min(x0 + t, x1);
    const lx1 = Math.max(x1 - t, x0);
    const ly0 = Math.min(y0 + t, y1);
    const ly1 = Math.max(y1 - t, y0);
    drawLineH(png, lx0, lx1, ly0, color);
    drawLineH(png, lx0, lx1, ly1, color);
    drawLineV(png, lx0, ly0, ly1, color);
    drawLineV(png, lx1, ly0, ly1, color);
  }
}

function drawBitmapPillLabel(
  png: PNG,
  text: string,
  anchorX: number,
  anchorY: number,
  borderColor: RgbaColor,
  preferAbove = true,
): void {
  const clean = text.trim();
  if (clean.length === 0) {
    return;
  }
  const padX = 4;
  const padY = 3;
  const textW = measureTextWidth(clean, 1, 1);
  const pillW = textW + padX * 2;
  const pillH = FONT_HEIGHT + padY * 2;

  const px = clamp(Math.floor(anchorX), 1, Math.max(1, png.width - pillW - 1));
  const aboveY = Math.floor(anchorY - pillH - 2);
  const belowY = Math.floor(anchorY + 2);
  const py = preferAbove && aboveY >= 1
    ? aboveY
    : clamp(belowY, 1, Math.max(1, png.height - pillH - 1));

  // Semi-opaque dark backing pill for crisp readability over any screenshot surface
  for (let y = py; y < py + pillH; y++) {
    for (let x = px; x < px + pillW; x++) {
      blendPixel(png, x, y, LABEL_BACKING_COLOR, 0.88);
    }
  }
  drawCrispBoxBorder(
    png,
    { x: px, y: py, width: pillW, height: pillH },
    borderColor,
    1,
  );
  drawTextOnPng(png, clean, px + padX, py + padY, LABEL_TEXT_COLOR, 1, 1);
}

function collectRegionsFromOptions(
  width: number,
  height: number,
  options: HeatmapOverlayOptions,
): HeatmapOverlayRegion[] {
  const regions: HeatmapOverlayRegion[] = [];
  const defaultAlpha = options.fillAlpha ?? 0.24;
  const defaultBorder = options.borderThickness ?? 2;

  if (options.healthyStageBox) {
    regions.push({
      box: options.healthyStageBox,
      severity: 'green',
      label: 'HEALTHY CANVAS',
      fillAlpha: 0.12,
      borderThickness: defaultBorder,
    });
  }

  if (options.spacingReport) {
    for (const v of options.spacingReport.violations) {
      const box: BoundingBox = v.box ?? {
        x: 16,
        y: 16 + regions.length * 28,
        width: Math.min(260, width - 32),
        height: 40,
      };
      const severity: HeatmapZoneSeverity =
        v.severity === 'minor' ? 'amber' : 'red';
      regions.push({
        box,
        severity,
        label: v.code,
        fillAlpha: defaultAlpha,
        borderThickness: defaultBorder,
      });
    }
  }

  if (options.camouflageReports) {
    for (const rep of options.camouflageReports) {
      const severity: HeatmapZoneSeverity =
        rep.verdict === 'STANDOUT'
          ? 'green'
          : rep.verdict === 'MODERATE'
            ? 'amber'
            : 'red';
      regions.push({
        box: rep.detectedBounds,
        severity,
        label: `${rep.verdict} ${rep.findabilityScore}/100`,
        fillAlpha: defaultAlpha,
        borderThickness: defaultBorder,
      });
    }
  }

  if (options.squintResult) {
    for (const peak of options.squintResult.peaks.slice(0, 3)) {
      const severity: HeatmapZoneSeverity =
        peak.rank === 1 ? 'green' : 'amber';
      regions.push({
        box: peak.boundingBox,
        severity,
        label: `PEAK #${peak.rank} (${peak.score0to100})`,
        fillAlpha: 0.14,
        borderThickness: defaultBorder,
      });
    }
  }

  if (options.deadClicks) {
    for (const dc of options.deadClicks) {
      const box: BoundingBox = {
        x: clamp(dc.x - 24, 0, width - 48),
        y: clamp(dc.y - 18, 0, height - 36),
        width: 48,
        height: 36,
      };
      regions.push({
        box,
        severity: 'red',
        label: dc.label ?? 'DEAD_CLICK_DETECTED',
        fillAlpha: 0.3,
        borderThickness: defaultBorder,
      });
    }
  }

  if (options.uxTrapLoops) {
    for (const loop of options.uxTrapLoops) {
      const box: BoundingBox = {
        x: clamp(loop.x - 32, 0, width - 64),
        y: clamp(loop.y - 24, 0, height - 48),
        width: 64,
        height: 48,
      };
      regions.push({
        box,
        severity: 'red',
        label: loop.label ?? 'UX_TRAP_LOOP_DETECTED',
        fillAlpha: 0.3,
        borderThickness: defaultBorder,
      });
    }
  }

  if (options.regions) {
    for (const r of options.regions) {
      regions.push(r);
    }
  }

  return regions;
}

/**
 * Pure pngjs RGBA overlay compositor that draws semi-transparent Green/Amber/Red
 * diagnostic regions, crisp 2px borders, and high-contrast bitmap labels over a
 * real captured screenshot PNG.
 */
export function renderHeatmapOverlayPng(
  rawPngBuffer: Buffer,
  options: HeatmapOverlayOptions = {},
): Buffer {
  const png = decodePngOrThrow(rawPngBuffer, 'renderHeatmapOverlayPng');
  const regions = collectRegionsFromOptions(png.width, png.height, options);

  // Order draw layers: green -> amber -> red so critical red alerts sit cleanly on top.
  const order: Readonly<Record<HeatmapZoneSeverity, number>> = {
    green: 0,
    amber: 1,
    red: 2,
  };
  const sorted = [...regions].sort(
    (a, b) => order[a.severity] - order[b.severity],
  );

  for (const region of sorted) {
    const color = HEATMAP_COLORS[region.severity];
    const fillAlpha = region.fillAlpha ?? options.fillAlpha ?? 0.24;
    const borderThickness =
      region.borderThickness ?? options.borderThickness ?? 2;

    blendRect(png, region.box, color, fillAlpha);
    drawCrispBoxBorder(png, region.box, color, borderThickness);
  }

  for (const region of sorted) {
    const color = HEATMAP_COLORS[region.severity];
    drawBitmapPillLabel(
      png,
      region.label,
      region.box.x,
      region.box.y,
      color,
      true,
    );
  }

  return PNG.sync.write(png);
}

function drawCircleRing(
  png: PNG,
  cx: number,
  cy: number,
  radius: number,
  thickness: number,
  color: RgbaColor,
): void {
  const inner = radius - thickness * 0.5;
  const outer = radius + thickness * 0.5;
  const rCeil = Math.ceil(outer) + 1;
  const x0 = clamp(Math.floor(cx - rCeil), 0, png.width - 1);
  const x1 = clamp(Math.ceil(cx + rCeil), 0, png.width - 1);
  const y0 = clamp(Math.floor(cy - rCeil), 0, png.height - 1);
  const y1 = clamp(Math.ceil(cy + rCeil), 0, png.height - 1);

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist >= inner && dist <= outer) {
        blendPixel(png, x, y, color, 1);
      }
    }
  }
}

/**
 * Draws a crisp red target bullseye + crosshair + `(x, y)` coordinate tag onto
 * a before-click PNG screenshot for the Cognitive Film frame viewer.
 */
export function renderClickMarkerOverlayPng(
  pngBuffer: Buffer,
  clickPoint: { readonly x: number; readonly y: number },
  stepLabel?: string,
): Buffer {
  const png = decodePngOrThrow(pngBuffer, 'renderClickMarkerOverlayPng');
  const cx = clamp(Math.round(clickPoint.x), 0, png.width - 1);
  const cy = clamp(Math.round(clickPoint.y), 0, png.height - 1);
  const red = HEATMAP_COLORS.red;

  // Dark outer halo for contrast on bright surfaces
  drawCircleRing(png, cx, cy, 18, 4, HALO_DARK_COLOR);
  drawCircleRing(png, cx, cy, 8, 3, HALO_DARK_COLOR);

  // Crisp red bullseye rings
  drawCircleRing(png, cx, cy, 18, 2, red);
  drawCircleRing(png, cx, cy, 8, 2, red);

  // Center impact dot
  drawRectFilled(png, cx - 2, cy - 2, 5, 5, HALO_DARK_COLOR);
  drawRectFilled(png, cx - 1, cy - 1, 3, 3, red);

  // Crosshair arms with 5px gap around center pixel
  const armLen = 28;
  const gap = 5;
  drawLineH(png, Math.max(0, cx - armLen), Math.max(0, cx - gap), cy - 1, HALO_DARK_COLOR);
  drawLineH(png, Math.max(0, cx - armLen), Math.max(0, cx - gap), cy + 1, HALO_DARK_COLOR);
  drawLineH(png, Math.max(0, cx - armLen), Math.max(0, cx - gap), cy, red);

  drawLineH(png, Math.min(png.width - 1, cx + gap), Math.min(png.width - 1, cx + armLen), cy - 1, HALO_DARK_COLOR);
  drawLineH(png, Math.min(png.width - 1, cx + gap), Math.min(png.width - 1, cx + armLen), cy + 1, HALO_DARK_COLOR);
  drawLineH(png, Math.min(png.width - 1, cx + gap), Math.min(png.width - 1, cx + armLen), cy, red);

  drawLineV(png, cx - 1, Math.max(0, cy - armLen), Math.max(0, cy - gap), HALO_DARK_COLOR);
  drawLineV(png, cx + 1, Math.max(0, cy - armLen), Math.max(0, cy - gap), HALO_DARK_COLOR);
  drawLineV(png, cx, Math.max(0, cy - armLen), Math.max(0, cy - gap), red);

  drawLineV(png, cx - 1, Math.min(png.height - 1, cy + gap), Math.min(png.height - 1, cy + armLen), HALO_DARK_COLOR);
  drawLineV(png, cx + 1, Math.min(png.height - 1, cy + gap), Math.min(png.height - 1, cy + armLen), HALO_DARK_COLOR);
  drawLineV(png, cx, Math.min(png.height - 1, cy + gap), Math.min(png.height - 1, cy + armLen), red);

  const coordText = stepLabel
    ? `${stepLabel} (${cx}, ${cy})`
    : `(${cx}, ${cy})`;
  const pillW = measureTextWidth(coordText, 1, 1) + 8;
  const preferLeft = cx + 24 + pillW >= png.width - 2;
  const anchorX = preferLeft ? Math.max(2, cx - 22 - pillW) : cx + 22;
  const anchorY = cy < 26 ? cy + 22 : cy - 6;

  drawBitmapPillLabel(png, coordText, anchorX, anchorY, red, cy >= 26);

  return PNG.sync.write(png);
}
