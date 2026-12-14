import { PNG } from 'pngjs';
import type {
  PostSessionGeometrySnapshot,
  ResolvedViewport,
} from '../drivers/index.js';
import { BlindfoldError, type Viewport } from '../types.js';
import type { BoundingBox } from './BiologicalSquintEngine.js';
import {
  clamp,
  labChroma,
  rgbaToLabChannels,
  srgbToLab,
  type LabChannels,
  type LabColor,
} from './colorMath.js';

export type AnalogDigitalCraftViolationCode =
  | 'FLAT_WEB_SURFACE_NO_RECESS'
  | 'MISSING_SPECULAR_TOP_BEVEL'
  | 'DEAD_TELEMETRY'
  | 'RGB_GAMER_POLLUTION'
  | 'LED_BUDGET_WARNING'
  | 'LED_MISSING_DARK_HOUSING'
  | 'MISSING_MASTER_TELEMETRY_BRIDGE'
  | 'MISSING_TABULAR_NUMS'
  | 'FAT_LIGHT_SCROLLBAR_DETECTED';

export type AnalogDigitalCraftViolationSeverity = 'critical' | 'major' | 'minor';

export interface AnalogDigitalCraftViolation {
  readonly code: AnalogDigitalCraftViolationCode;
  readonly severity: AnalogDigitalCraftViolationSeverity;
  readonly message: string;
  readonly box?: BoundingBox;
  readonly source: 'cv' | 'geometry' | 'hybrid';
}

export interface AnalogDigitalCraftInput {
  readonly pngBuffer: Buffer;
  readonly viewport?: Viewport | ResolvedViewport;
  readonly geometry?: PostSessionGeometrySnapshot;
}

export interface AnalogDigitalCraftReport {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly analysisMode: 'pure-cv' | 'hybrid-geometry';
  readonly score0to100: number;
  readonly passed: boolean;
  readonly anodizedPlateLuminance: number;
  readonly recessedWellLuminance: number;
  readonly plateWellDeltaL: number;
  readonly hasSpecularTopBevel: boolean;
  readonly emissiveLedPixelPercent: number;
  readonly ledDarkHousingRatio: number;
  readonly hasTopMasterBridge: boolean;
  readonly hasBottomMasterBridge: boolean;
  readonly hasTabularNums: boolean;
  readonly hasThinDarkScrollbar: boolean;
  readonly violations: readonly AnalogDigitalCraftViolation[];
  readonly summary: string;
}

const SEVERITY_DEDUCTION: Readonly<
  Record<AnalogDigitalCraftViolationSeverity, number>
> = {
  critical: 35,
  major: 22,
  minor: 10,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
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

function parseRgbCssColor(
  raw?: string,
): { r: number; g: number; b: number; a: number } | null {
  if (!raw) return null;
  const m =
    /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i.exec(
      raw,
    );
  if (!m) return null;
  return {
    r: Number.parseFloat(m[1] ?? '0'),
    g: Number.parseFloat(m[2] ?? '0'),
    b: Number.parseFloat(m[3] ?? '0'),
    a: m[4] !== undefined ? Number.parseFloat(m[4]) : 1,
  };
}

function rgbToHsv(
  r: number,
  g: number,
  b: number,
): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const v = max;
  const s = max > 0 ? d / max : 0;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) * 60;
    } else {
      h = ((rn - gn) / d + 4) * 60;
    }
  }
  return { h, s, v };
}

function isTelemetryLedHue(hueDeg: number): boolean {
  // Green (80..165), Amber/Yellow (20..80), Ruby/Red (335..360 or 0..20), Cyan/Blue (165..260)
  return (
    (hueDeg >= 0 && hueDeg <= 260) || (hueDeg >= 335 && hueDeg <= 360)
  );
}

function rowHorizontalEdgeScore(
  lab: LabChannels,
  y: number,
  x0: number,
  x1: number,
): number {
  if (y <= 0 || y >= lab.height) return 0;
  const w = lab.width;
  const step = Math.max(1, Math.floor((x1 - x0 + 1) / 180));
  let total = 0;
  let strong = 0;
  for (let x = x0; x <= x1; x += step) {
    total++;
    if (labDistAt(lab, y * w + x, (y - 1) * w + x) >= 2.2) {
      strong++;
    }
  }
  return total > 0 ? strong / total : 0;
}

function estimateMeanLInBand(
  lab: LabChannels,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const w = lab.width;
  const cx0 = clamp(Math.floor(x0), 0, w - 1);
  const cx1 = clamp(Math.floor(x1), cx0, w - 1);
  const cy0 = clamp(Math.floor(y0), 0, lab.height - 1);
  const cy1 = clamp(Math.floor(y1), cy0, lab.height - 1);
  let sum = 0;
  let count = 0;
  const xStep = Math.max(1, Math.floor((cx1 - cx0 + 1) / 80));
  for (let y = cy0; y <= cy1; y++) {
    const row = y * w;
    for (let x = cx0; x <= cx1; x += xStep) {
      sum += lab.l[row + x] ?? 0;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function detectMasterBridgesCv(lab: LabChannels): {
  hasTop: boolean;
  hasBottom: boolean;
  topHeightPx: number;
  bottomHeightPx: number;
} {
  const w = lab.width;
  const h = lab.height;
  const x0 = Math.min(w - 1, 8);
  const x1 = Math.max(x0, w - 9);

  let topHeightPx = 0;
  const topMeanL = estimateMeanLInBand(lab, x0, 4, x1, Math.min(h - 1, 18));
  for (let y = 24; y <= Math.min(68, h - 40); y++) {
    const edge = rowHorizontalEdgeScore(lab, y, x0, x1);
    const belowMeanL = estimateMeanLInBand(
      lab,
      x0,
      Math.min(h - 1, y + 2),
      x1,
      Math.min(h - 1, y + 10),
    );
    if (
      edge >= 0.7 &&
      (Math.abs(topMeanL - belowMeanL) >= 1.5 ||
        rowHorizontalEdgeScore(lab, y + 1, x0, x1) >= 0.55)
    ) {
      topHeightPx = y;
      break;
    }
  }

  let bottomHeightPx = 0;
  const botMeanL = estimateMeanLInBand(
    lab,
    x0,
    Math.max(0, h - 16),
    x1,
    Math.max(0, h - 3),
  );
  for (let bh = 20; bh <= Math.min(56, h - topHeightPx - 40); bh++) {
    const y = h - bh;
    const edge = rowHorizontalEdgeScore(lab, y, x0, x1);
    const aboveMeanL = estimateMeanLInBand(
      lab,
      x0,
      Math.max(0, y - 10),
      x1,
      Math.max(0, y - 2),
    );
    if (
      edge >= 0.7 &&
      (Math.abs(botMeanL - aboveMeanL) >= 1.5 ||
        rowHorizontalEdgeScore(lab, y + 1, x0, x1) >= 0.55)
    ) {
      bottomHeightPx = bh;
      break;
    }
  }

  return {
    hasTop: topHeightPx >= 24 && topHeightPx <= 68,
    hasBottom: bottomHeightPx >= 20 && bottomHeightPx <= 56,
    topHeightPx,
    bottomHeightPx,
  };
}

function detectSpecularTopBevelCv(lab: LabChannels): boolean {
  const w = lab.width;
  const h = lab.height;
  const xStep = Math.max(1, Math.floor(w / 320));
  const minRunSamples = Math.max(12, Math.floor(w / xStep / 10));

  for (let y = 1; y < h - 7; y++) {
    let run = 0;
    let bestRun = 0;
    for (let x = 2; x < w - 2; x += xStep) {
      const idx = y * w + x;
      const idxBelow3 = (y + 3) * w + x;
      const idxBelow5 = (y + 5) * w + x;
      const idxAbove = (y - 1) * w + x;

      const lLine = lab.l[idx] ?? 0;
      const lBelow3 = lab.l[idxBelow3] ?? 0;
      const lBelow5 = lab.l[idxBelow5] ?? 0;
      const lAbove = lab.l[idxAbove] ?? 0;
      const cBelow = Math.hypot(lab.a[idxBelow3] ?? 0, lab.b[idxBelow3] ?? 0);
      const deltaBevel = lLine - lBelow3;

      const isAnodizedInterior =
        cBelow < 16 &&
        lBelow3 >= 9 &&
        lBelow3 <= 33 &&
        Math.abs(lBelow3 - lBelow5) <= 2.2;
      const isSpecularEdge =
        deltaBevel >= 2.5 &&
        deltaBevel <= 22.0 &&
        lLine - lAbove >= 1.2;

      if (isAnodizedInterior && isSpecularEdge) {
        run++;
        if (run > bestRun) bestRun = run;
      } else {
        run = 0;
      }
    }
    if (bestRun >= minRunSamples) {
      return true;
    }
  }

  return false;
}

function detectSpecularTopBevelGeometry(
  geometry?: PostSessionGeometrySnapshot,
): boolean {
  if (!geometry) return false;
  for (const c of geometry.containers) {
    if (
      c.borderTopWidthPx !== undefined &&
      c.borderTopWidthPx >= 0.75 &&
      c.borderTopWidthPx <= 2.5
    ) {
      const topRgb = parseRgbCssColor(c.borderTopColor);
      const bgRgb = parseRgbCssColor(c.backgroundColor);
      if (topRgb && bgRgb && topRgb.a > 0.03 && bgRgb.a > 0.5) {
        const topLab = srgbToLab(topRgb.r, topRgb.g, topRgb.b);
        const bgLab = srgbToLab(bgRgb.r, bgRgb.g, bgRgb.b);
        const delta = topLab.l - bgLab.l;
        if (bgLab.l >= 9 && bgLab.l <= 33 && delta >= 2.5 && delta <= 22.0) {
          return true;
        }
      }
    }
  }
  for (const el of geometry.elements) {
    if (
      el.width >= 80 &&
      el.height >= 24 &&
      el.borderTopWidthPx !== undefined &&
      el.borderTopWidthPx >= 0.75 &&
      el.borderTopWidthPx <= 2.5
    ) {
      const topRgb = parseRgbCssColor(el.borderTopColor);
      const bgRgb = parseRgbCssColor(el.backgroundColor);
      if (topRgb && bgRgb && topRgb.a > 0.03 && bgRgb.a > 0.5) {
        const topLab = srgbToLab(topRgb.r, topRgb.g, topRgb.b);
        const bgLab = srgbToLab(bgRgb.r, bgRgb.g, bgRgb.b);
        const delta = topLab.l - bgLab.l;
        if (bgLab.l >= 9 && bgLab.l <= 33 && delta >= 2.5 && delta <= 22.0) {
          return true;
        }
      }
    }
  }
  return false;
}

function analyzePlateAndRecessedWell(
  lab: LabChannels,
  workY0: number,
  workY1: number,
): {
  anodizedPlateLuminance: number;
  recessedWellLuminance: number;
  plateWellDeltaL: number;
  hasPlateWellHierarchy: boolean;
} {
  const w = lab.width;
  const y0 = clamp(workY0, 0, lab.height - 1);
  const y1 = clamp(workY1, y0, lab.height - 1);
  const xStep = Math.max(1, Math.floor(w / 240));
  const yStep = Math.max(1, Math.floor((y1 - y0 + 1) / 180));

  const hist = new Int32Array(102);
  let neutralCount = 0;

  for (let y = y0; y <= y1; y += yStep) {
    const row = y * w;
    for (let x = 0; x < w; x += xStep) {
      const idx = row + x;
      const l = lab.l[idx] ?? 0;
      const a = lab.a[idx] ?? 0;
      const b = lab.b[idx] ?? 0;
      const c = Math.hypot(a, b);
      if (c < 16) {
        const bin = clamp(Math.round(l), 0, 100);
        hist[bin] = (hist[bin] ?? 0) + 1;
        neutralCount++;
      }
    }
  }

  if (neutralCount === 0) {
    return {
      anodizedPlateLuminance: 0,
      recessedWellLuminance: 0,
      plateWellDeltaL: 0,
      hasPlateWellHierarchy: false,
    };
  }

  // Find anodized plate mode in [10..32]
  let plateBin = -1;
  let plateBinCount = 0;
  let plateRangeCount = 0;
  for (let bin = 10; bin <= 32; bin++) {
    const cnt = hist[bin] ?? 0;
    plateRangeCount += cnt;
    if (cnt > plateBinCount) {
      plateBinCount = cnt;
      plateBin = bin;
    }
  }

  let globalModeBin = 0;
  let globalModeCount = 0;
  for (let bin = 0; bin <= 100; bin++) {
    const cnt = hist[bin] ?? 0;
    if (cnt > globalModeCount) {
      globalModeCount = cnt;
      globalModeBin = bin;
    }
  }

  const hasAnodizedPlate =
    plateBin >= 10 && plateRangeCount >= Math.max(20, neutralCount * 0.06);
  const anodizedPlateLuminance = hasAnodizedPlate ? plateBin : globalModeBin;

  // Find recessed well mode in [0..12] strictly darker than plate by >= 3.0 L*
  const maxWellBin = Math.min(12, Math.floor(anodizedPlateLuminance - 3));
  let wellBin = -1;
  let wellBinCount = 0;
  let wellRangeCount = 0;
  if (maxWellBin >= 0) {
    for (let bin = 0; bin <= maxWellBin; bin++) {
      const cnt = hist[bin] ?? 0;
      wellRangeCount += cnt;
      if (cnt > wellBinCount) {
        wellBinCount = cnt;
        wellBin = bin;
      }
    }
  }

  const hasRecessedWell =
    hasAnodizedPlate &&
    wellBin >= 0 &&
    wellRangeCount >= Math.max(40, neutralCount * 0.05) &&
    anodizedPlateLuminance - wellBin >= 3.0;

  const recessedWellLuminance = hasRecessedWell
    ? wellBin
    : anodizedPlateLuminance;
  const plateWellDeltaL = round2(
    Math.max(0, anodizedPlateLuminance - recessedWellLuminance),
  );

  return {
    anodizedPlateLuminance: round2(anodizedPlateLuminance),
    recessedWellLuminance: round2(recessedWellLuminance),
    plateWellDeltaL,
    hasPlateWellHierarchy: hasAnodizedPlate && hasRecessedWell && plateWellDeltaL >= 3.0,
  };
}

function detectFatLightScrollbarCv(
  lab: LabChannels,
  workY0: number,
  workY1: number,
): boolean {
  const w = lab.width;
  const y0 = clamp(workY0 + 8, 0, lab.height - 1);
  const y1 = clamp(workY1 - 8, y0, lab.height - 1);
  const spanH = y1 - y0 + 1;
  if (spanH < 60 || w < 40) return false;

  const yStep = Math.max(1, Math.floor(spanH / 80));
  const brightColFlags = new Uint8Array(w);

  for (let x = 0; x < w; x++) {
    let total = 0;
    let brightNeutral = 0;
    for (let y = y0; y <= y1; y += yStep) {
      total++;
      const idx = y * w + x;
      const l = lab.l[idx] ?? 0;
      const c = Math.hypot(lab.a[idx] ?? 0, lab.b[idx] ?? 0);
      if (l > 65 && c < 18) {
        brightNeutral++;
      }
    }
    if (total > 0 && brightNeutral / total >= 0.72) {
      brightColFlags[x] = 1;
    }
  }

  // Look for vertical bright scrollbar strips 13..24px wide near right edge or adjacent to dark interior
  let x = 0;
  while (x < w) {
    if (brightColFlags[x] === 1) {
      const start = x;
      while (x < w && brightColFlags[x] === 1) {
        x++;
      }
      const runW = x - start;
      if (runW >= 13 && runW <= 24) {
        // Confirm at least one side (left of strip) is dark workstation surface (L* < 40)
        const checkX = Math.max(0, start - 3);
        const leftL = estimateMeanLInBand(lab, checkX, y0, checkX, y1);
        if (leftL < 42) {
          return true;
        }
      }
    } else {
      x++;
    }
  }

  return false;
}

function checkTabularNumsFromGeometry(
  geometry?: PostSessionGeometrySnapshot,
): { checked: boolean; numericCount: number; hasTabularNums: boolean } {
  if (!geometry) {
    return { checked: false, numericCount: 0, hasTabularNums: true };
  }
  if (geometry.workstationMeta) {
    const count = geometry.workstationMeta.numericElementCount;
    return {
      checked: true,
      numericCount: count,
      hasTabularNums: count === 0 ? true : geometry.workstationMeta.hasTabularNums,
    };
  }

  // Fallback inspection if synthetic geometry omitted workstationMeta
  const monoRe =
    /\b(mono|consolas|courier|fira\s*code|jetbrains|sf\s*mono|menlo|monaco|roboto\s*mono|ibm\s*plex\s*mono|cascadia|ui-monospace)\b/i;
  const numRe = /^\s*[+\-~]?[\d]+(?:[:.,/][\d]+)*(?:\s*(?:db|hz|khz|ms|s|bpm|%|lufs|px))?\s*$/i;
  let numCount = 0;
  let tabCount = 0;
  for (const tn of geometry.textNodes) {
    if (!numRe.test(tn.text) || !/\d/.test(tn.text)) continue;
    numCount++;
    const matchEl = geometry.elements.find(
      (e) =>
        Math.abs(e.x - tn.box.x) <= 2 &&
        Math.abs(e.y - tn.box.y) <= 2 &&
        Math.abs(e.width - tn.box.width) <= 4,
    );
    if (
      matchEl &&
      ((matchEl.fontVariantNumeric &&
        matchEl.fontVariantNumeric.includes('tabular-nums')) ||
        (matchEl.fontFamily && monoRe.test(matchEl.fontFamily)))
    ) {
      tabCount++;
    }
  }
  return {
    checked: true,
    numericCount: numCount,
    hasTabularNums: numCount === 0 ? true : tabCount >= Math.ceil(numCount * 0.8),
  };
}

/**
 * Audits 40%-analog-inspired dark workstation craft:
 * - Anodized bay plates vs darker recessed wells + 1px top specular bevel
 * - Pro Tools / FL Studio 1%-5% emissive LED pixel budget inside dark housings
 * - Persistent Top & Bottom Master Telemetry Bridges
 * - tabular-nums on numeric telemetry readouts
 * - Thin dark scrollbars (rejecting bright wide default OS scrollbars)
 */
export function auditAnalogDigitalCraft(
  input: AnalogDigitalCraftInput,
): AnalogDigitalCraftReport {
  if (!Buffer.isBuffer(input.pngBuffer) || input.pngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'auditAnalogDigitalCraft requires a non-empty PNG Buffer.',
    );
  }

  let png: PNG;
  try {
    png = PNG.sync.read(input.pngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in auditAnalogDigitalCraft: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (png.width < 16 || png.height < 16) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Image must be at least 16x16 for analog-digital craft audit (received ${png.width}x${png.height}).`,
    );
  }

  const vp = normalizeAuditViewport(png.width, png.height, input.viewport);
  const lab = rgbaToLabChannels(png.data, png.width, png.height);
  const geom = input.geometry;
  const source: 'cv' | 'geometry' | 'hybrid' = geom ? 'hybrid' : 'cv';

  // 1. Master Telemetry Bridges
  const cvBridges = detectMasterBridgesCv(lab);
  const geomTopBridge =
    geom?.workstationMeta?.hasTopMasterBridge === true ||
    (geom?.chromePanels.some(
      (p) =>
        p.role === 'top' &&
        p.box.width >= geom.viewport.width * 0.85 &&
        p.box.height >= 24 &&
        p.box.height <= 68,
    ) ??
      false);
  const geomBottomBridge =
    geom?.workstationMeta?.hasBottomMasterBridge === true ||
    (geom?.chromePanels.some(
      (p) =>
        p.role === 'bottom' &&
        p.box.width >= geom.viewport.width * 0.85 &&
        p.box.height >= 20 &&
        p.box.height <= 56,
    ) ??
      false);

  const hasTopMasterBridge = geomTopBridge || cvBridges.hasTop;
  const hasBottomMasterBridge = geomBottomBridge || cvBridges.hasBottom;

  const topH =
    geom?.workstationMeta?.topBridgeHeightPx ||
    (cvBridges.hasTop ? cvBridges.topHeightPx : 0);
  const botH =
    geom?.workstationMeta?.bottomBridgeHeightPx ||
    (cvBridges.hasBottom ? cvBridges.bottomHeightPx : 0);
  const workY0 = topH;
  const workY1 = png.height - botH - 1;

  // 2. Physical Depth Hierarchy (Anodized Plate vs Recessed Well + 1px Top Specular Bevel)
  const depth = analyzePlateAndRecessedWell(lab, workY0, workY1);
  const hasSpecularTopBevel =
    detectSpecularTopBevelCv(lab) || detectSpecularTopBevelGeometry(geom);

  // 3. Pro Tools / FL Studio Emissive LED Pixel Budget & Dark Housing
  const totalPixels = png.width * png.height;
  const emissiveMask = new Uint8Array(totalPixels);
  const emissiveIndices: number[] = [];

  for (let i = 0; i < totalPixels; i++) {
    const p4 = i * 4;
    const r = png.data[p4] ?? 0;
    const g = png.data[p4 + 1] ?? 0;
    const b = png.data[p4 + 2] ?? 0;
    const a = png.data[p4 + 3] ?? 255;
    if (a < 32) continue;

    const lStar = lab.l[i] ?? 0;
    const chroma = labChroma({
      l: lStar,
      a: lab.a[i] ?? 0,
      b: lab.b[i] ?? 0,
    });
    const hsv = rgbToHsv(r, g, b);

    const isVividLab = chroma >= 36 && lStar >= 38;
    const isVividHsv =
      hsv.s >= 0.52 && hsv.v >= 0.5 && isTelemetryLedHue(hsv.h);

    if (isVividLab || isVividHsv) {
      emissiveMask[i] = 1;
      emissiveIndices.push(i);
    }
  }

  const emissiveLedPixelPercent = round4(
    (emissiveIndices.length / Math.max(1, totalPixels)) * 100,
  );

  // Dark housing check within 2px..8px neighborhood around lit LED pixels
  let ledDarkHousingRatio = 0;
  if (emissiveIndices.length > 0) {
    const sampleStep = Math.max(1, Math.floor(emissiveIndices.length / 6000));
    const radii = [2, 3, 5, 8];
    const dirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    let sampled = 0;
    let housed = 0;
    const w = png.width;
    const h = png.height;

    for (let k = 0; k < emissiveIndices.length; k += sampleStep) {
      sampled++;
      const idx = emissiveIndices[k]!;
      const px = idx % w;
      const py = (idx - px) / w;
      let foundDark = false;

      for (const r of radii) {
        for (const [dx, dy] of dirs) {
          const nx = px + dx * r;
          const ny = py + dy * r;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (emissiveMask[nIdx] === 1) continue;
          if ((lab.l[nIdx] ?? 100) <= 20) {
            foundDark = true;
            break;
          }
        }
        if (foundDark) break;
      }
      if (foundDark) {
        housed++;
      }
    }
    ledDarkHousingRatio = round4(sampled > 0 ? housed / sampled : 0);
  }

  // 4. Tabular nums & Thin dark scrollbar checks
  const tabularCheck = checkTabularNumsFromGeometry(geom);
  const hasTabularNums = tabularCheck.hasTabularNums;

  const detectedFatLightScrollbar =
    geom?.workstationMeta?.detectedWideLightScrollbar === true ||
    detectFatLightScrollbarCv(lab, workY0, workY1);
  const hasThinDarkScrollbar = !detectedFatLightScrollbar;

  // Assemble Violations
  const violations: AnalogDigitalCraftViolation[] = [];

  if (!depth.hasPlateWellHierarchy) {
    violations.push({
      code: 'FLAT_WEB_SURFACE_NO_RECESS',
      severity: 'major',
      message: `No physical anodized-plate vs recessed-well depth hierarchy detected (plateL*=${depth.anodizedPlateLuminance}, wellL*=${depth.recessedWellLuminance}, deltaL*=${depth.plateWellDeltaL}; require plate L*~10..28, recessed well L*<=12, deltaL*>=3.0).`,
      source: 'cv',
    });
  }

  if (!hasSpecularTopBevel) {
    violations.push({
      code: 'MISSING_SPECULAR_TOP_BEVEL',
      severity: 'major',
      message:
        'Anodized surfaces lack a 1px top specular bevel (+2.5..+22.0 L* highlight edge above darker plate interior).',
      source,
    });
  }

  if (emissiveLedPixelPercent < 0.05) {
    violations.push({
      code: 'DEAD_TELEMETRY',
      severity: 'critical',
      message: `Emissive telemetry LED pixel coverage is ${emissiveLedPixelPercent.toFixed(3)}% (< 0.05%): lifeless flat UI with dead telemetry.`,
      source: 'cv',
    });
  } else if (emissiveLedPixelPercent > 8.0) {
    violations.push({
      code: 'RGB_GAMER_POLLUTION',
      severity: 'critical',
      message: `Emissive pixel coverage is ${emissiveLedPixelPercent.toFixed(2)}% (> 8.0%): excessive neon/RGB gamer clutter violates 1%-5% LED telemetry budget.`,
      source: 'cv',
    });
  } else if (emissiveLedPixelPercent > 5.0) {
    violations.push({
      code: 'LED_BUDGET_WARNING',
      severity: 'minor',
      message: `Emissive LED pixel coverage is ${emissiveLedPixelPercent.toFixed(2)}% (slightly above 5.0% studio sweet spot).`,
      source: 'cv',
    });
  } else if (emissiveLedPixelPercent < 0.25) {
    violations.push({
      code: 'LED_BUDGET_WARNING',
      severity: 'minor',
      message: `Emissive LED pixel coverage is ${emissiveLedPixelPercent.toFixed(2)}% (below 0.25% compact studio meter minimum).`,
      source: 'cv',
    });
  }

  if (emissiveLedPixelPercent >= 0.05 && ledDarkHousingRatio < 0.65) {
    violations.push({
      code: 'LED_MISSING_DARK_HOUSING',
      severity: 'major',
      message: `Only ${(ledDarkHousingRatio * 100).toFixed(1)}% of lit emissive LED pixels sit inside dark recessed housings (L* <= 20 within 2px-8px; require >= 65%).`,
      source: 'cv',
    });
  }

  if (!hasTopMasterBridge || !hasBottomMasterBridge) {
    const missing: string[] = [];
    if (!hasTopMasterBridge) missing.push('Top Master Bridge (24px-68px)');
    if (!hasBottomMasterBridge) missing.push('Bottom Master Bridge (20px-56px)');
    violations.push({
      code: 'MISSING_MASTER_TELEMETRY_BRIDGE',
      severity: 'major',
      message: `Missing persistent full-width workstation telemetry bridge(s): ${missing.join(' & ')}.`,
      source,
    });
  }

  if (tabularCheck.checked && tabularCheck.numericCount > 0 && !hasTabularNums) {
    violations.push({
      code: 'MISSING_TABULAR_NUMS',
      severity: 'major',
      message: `Numeric telemetry readouts (${tabularCheck.numericCount} detected) lack font-variant-numeric: tabular-nums or monospace font family.`,
      source: 'geometry',
    });
  }

  if (detectedFatLightScrollbar) {
    violations.push({
      code: 'FAT_LIGHT_SCROLLBAR_DETECTED',
      severity: 'major',
      message:
        'Detected bright (L* > 65) wide (> 12px) default OS scrollbar instead of thin dark scrollbar (<= 10px).',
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
    ? `PASS (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${analysisMode}]: plateL*=${depth.anodizedPlateLuminance}, wellL*=${depth.recessedWellLuminance}, LED=${emissiveLedPixelPercent.toFixed(2)}% (housing ${(ledDarkHousingRatio * 100).toFixed(0)}%), top+bottom bridges verified.`
    : `FAIL (${score0to100}/100) at ${vp.width}x${vp.height} @ ${vp.dpiScalePercent}% [${analysisMode}]: ${violations.length} violation(s) [${violations.map((v) => v.code).join(', ')}].`;

  return {
    width: png.width,
    height: png.height,
    scaleFactor: vp.scaleFactor,
    dpiScalePercent: vp.dpiScalePercent,
    analysisMode,
    score0to100,
    passed,
    anodizedPlateLuminance: depth.anodizedPlateLuminance,
    recessedWellLuminance: depth.recessedWellLuminance,
    plateWellDeltaL: depth.plateWellDeltaL,
    hasSpecularTopBevel,
    emissiveLedPixelPercent,
    ledDarkHousingRatio,
    hasTopMasterBridge,
    hasBottomMasterBridge,
    hasTabularNums,
    hasThinDarkScrollbar,
    violations,
    summary,
  };
}
