import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlindfoldError } from '../types.js';
import { extractCvZoneTelemetry, type CvZoneTelemetry } from '../vision/SpacingPhysicsEngine.js';
import {
  ALL_CATALOG_BLUEPRINTS,
  APPLE_TACTILE_ARCHETYPES,
  DAW_ANALOG_ARCHETYPES,
  SHOWCASE_ARCHETYPES,
  WORKBENCH_ARCHETYPES,
} from './catalogData.js';
import type {
  AnatomicalZone,
  AppAnatomicalBlueprint,
  AppMode,
  ArchetypeConsensus,
  ArchetypeId,
  ArchetypeMatchCandidate,
  InspectorSide,
  ScreenMatchResult,
} from './types.js';
import type { ScreenQuadrant } from '../vision/QuadrantScanTax.js';

export function resolveBenchPackageRoot(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkgPath = path.join(current, 'package.json');
    const benchBlueprints = path.join(current, 'src', 'bench');
    if (fs.existsSync(pkgPath) && fs.existsSync(benchBlueprints)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

export function resolveBlueprintsRoot(): string {
  return path.join(resolveBenchPackageRoot(), 'src', 'bench', 'blueprints');
}

export function resolveWireframesRoot(): string {
  return path.join(resolveBenchPackageRoot(), 'src', 'bench', 'wireframes');
}

export function validateBlueprint(bp: AppAnatomicalBlueprint): void {
  if (!bp.id || !bp.name || !bp.vendor) {
    throw new BlindfoldError('ERR_DRIVER_ERROR', `Invalid blueprint identity: ${JSON.stringify(bp)}`);
  }
  if (
    bp.mode !== 'workbench' &&
    bp.mode !== 'showcase' &&
    bp.mode !== 'daw-and-analog-hardware' &&
    bp.mode !== 'apple-tactile-popups-and-context'
  ) {
    throw new BlindfoldError('ERR_DRIVER_ERROR', `Invalid mode on blueprint ${bp.id}: ${String(bp.mode)}`);
  }
  if (!Array.isArray(bp.zones) || bp.zones.length === 0) {
    throw new BlindfoldError('ERR_DRIVER_ERROR', `Blueprint ${bp.id} has no zones.`);
  }
  for (const z of bp.zones) {
    const { x, y, w, h } = z.rect;
    if (
      x < -0.001 ||
      y < -0.001 ||
      w <= 0 ||
      h <= 0 ||
      x + w > 1.005 ||
      y + h > 1.005
    ) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Zone ${z.id} on blueprint ${bp.id} has out-of-range normalized rect ${JSON.stringify(z.rect)}.`,
      );
    }
  }
  const ctaR = bp.primaryCta.rect;
  if (
    ctaR.x < -0.001 ||
    ctaR.y < -0.001 ||
    ctaR.w <= 0 ||
    ctaR.h <= 0 ||
    ctaR.x + ctaR.w > 1.005 ||
    ctaR.y + ctaR.h > 1.005
  ) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Primary CTA on blueprint ${bp.id} has out-of-range normalized rect ${JSON.stringify(ctaR)}.`,
    );
  }
  if (bp.copyThis.length === 0 || bp.avoidThis.length === 0) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Blueprint ${bp.id} must have non-empty copyThis and avoidThis.`,
    );
  }
}

let cachedBlueprints: readonly AppAnatomicalBlueprint[] | null = null;

function readJsonDir(dirPath: string): AppAnatomicalBlueprint[] {
  if (!fs.existsSync(dirPath)) return [];
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const out: AppAnatomicalBlueprint[] = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(dirPath, file), 'utf8');
    const parsed = JSON.parse(raw) as AppAnatomicalBlueprint;
    validateBlueprint(parsed);
    out.push(parsed);
  }
  return out;
}

export function loadAllBlueprints(forceReload = false): readonly AppAnatomicalBlueprint[] {
  if (cachedBlueprints && !forceReload) {
    return cachedBlueprints;
  }
  const root = resolveBlueprintsRoot();
  const wb = readJsonDir(path.join(root, 'workbench'));
  const sc = readJsonDir(path.join(root, 'showcase'));
  const dawAnalog = readJsonDir(path.join(root, 'daw-and-analog-hardware'));
  const appleTactile = readJsonDir(path.join(root, 'apple-tactile-popups-and-context'));
  const combined = [...wb, ...sc, ...dawAnalog, ...appleTactile];
  if (combined.length > 0) {
    cachedBlueprints = combined;
    return combined;
  }
  // Fallback to in-memory catalog only if JSON assets haven't been emitted yet
  for (const bp of ALL_CATALOG_BLUEPRINTS) {
    validateBlueprint(bp);
  }
  cachedBlueprints = ALL_CATALOG_BLUEPRINTS;
  return ALL_CATALOG_BLUEPRINTS;
}

export function listBlueprints(filter?: {
  readonly mode?: AppMode;
  readonly archetypeId?: ArchetypeId;
  readonly query?: string;
}): readonly AppAnatomicalBlueprint[] {
  const all = loadAllBlueprints();
  const q = filter?.query?.trim().toLowerCase();
  return all.filter((bp) => {
    if (filter?.mode && bp.mode !== filter.mode) return false;
    if (filter?.archetypeId && bp.archetypeId !== filter.archetypeId) return false;
    if (q) {
      const hay = `${bp.id} ${bp.name} ${bp.vendor} ${bp.archetypeId} ${bp.archetypeName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getBlueprintById(id: string): AppAnatomicalBlueprint | undefined {
  const normalized = id.trim().toLowerCase();
  return loadAllBlueprints().find((bp) => bp.id.toLowerCase() === normalized);
}

export function getAllArchetypeIds(mode?: AppMode): readonly ArchetypeId[] {
  const wbIds = Object.keys(WORKBENCH_ARCHETYPES) as ArchetypeId[];
  const scIds = Object.keys(SHOWCASE_ARCHETYPES) as ArchetypeId[];
  const dawAnalogIds = Object.keys(DAW_ANALOG_ARCHETYPES) as ArchetypeId[];
  const appleTactileIds = Object.keys(APPLE_TACTILE_ARCHETYPES) as ArchetypeId[];
  if (mode === 'workbench') return wbIds;
  if (mode === 'showcase') return scIds;
  if (mode === 'daw-and-analog-hardware') return dawAnalogIds;
  if (mode === 'apple-tactile-popups-and-context') return appleTactileIds;
  return [...wbIds, ...scIds, ...dawAnalogIds, ...appleTactileIds];
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

const ARCHETYPE_CHAMPION_PRIORITY: Readonly<Record<ArchetypeId, readonly string[]>> = {
  'daw-audio': ['logic-pro', 'ableton-live', 'fl-studio'],
  'video-nle-vfx': ['final-cut-pro', 'capcut-desktop', 'davinci-resolve'],
  'ide-ai-dev': ['xcode-instruments', 'visual-studio-code', 'cursor'],
  'design-3d-visual': ['figma', 'blender', 'canva-desktop'],
  'productivity-apple-hig': ['linear', 'keynote', 'raycast'],
  'communication-community': ['discord', 'slack', 'telegram-desktop'],
  'browsers-research': ['arc-browser', 'google-chrome', 'zen-browser'],
  'stores-launchers-streaming': ['steam', 'spotify-desktop', 'obs-studio'],
  'monitoring-finance-dashboards': ['tradingview-desktop', 'vercel-dashboard', 'stripe-dashboard'],
  'creative-utilities-nocode': ['n8n', 'comfyui', 'lm-studio'],
  'showcase-kinetic-hero': ['kinetic-dark-saas-hero', 'creative-studio-showreel'],
  'showcase-editorial-dark': ['editorial-dark-showcase', 'ai-launch-manifesto'],
  'showcase-product-bento': ['split-interactive-demo', 'architectural-bento-showcase'],
  'showcase-developer-docs': ['developer-docs-landing', 'high-contrast-pricing-showcase'],
  'daw-and-analog-hardware': ['logic-pro-single-window', 'ssl-4000-eg-channel-strip', 'fabfilter-pro-q-pro-c'],
  'apple-tactile-popups-and-context': ['apple-cherry-pick-decision-popup', 'macos-hig-3tier-context-menu', 'apple-instant-bypass-ab-compare'],
};

export function computeArchetypeConsensus(
  archetypeId: ArchetypeId,
  sourceBlueprints: readonly AppAnatomicalBlueprint[],
): ArchetypeConsensus {
  const rawApps = sourceBlueprints.filter((b) => b.archetypeId === archetypeId);
  if (rawApps.length === 0) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `No blueprints found for archetype "${archetypeId}".`,
    );
  }
  const priorityOrder = ARCHETYPE_CHAMPION_PRIORITY[archetypeId] ?? [];
  const apps = [...rawApps].sort((a, b) => {
    const ai = priorityOrder.indexOf(a.id);
    const bi = priorityOrder.indexOf(b.id);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.name.localeCompare(b.name);
  });
  const first = apps[0]!;
  const ctaDist: Record<ScreenQuadrant, number> = {
    'top-bar': 0,
    'left-rail': 0,
    'center-stage': 0,
    'right-inspector': 0,
    'bottom-dock': 0,
  };
  const inspDist: Record<InspectorSide, number> = {
    left: 0,
    right: 0,
    bottom: 0,
    none: 0,
  };
  let cmdPresentCount = 0;
  const shortcutFreq = new Map<string, number>();

  for (const app of apps) {
    ctaDist[app.primaryCta.quadrant] = (ctaDist[app.primaryCta.quadrant] ?? 0) + 1;
    inspDist[app.inspector.side] = (inspDist[app.inspector.side] ?? 0) + 1;
    if (app.commandSearch.present) {
      cmdPresentCount++;
      const token = app.commandSearch.shortcut.split('/')[0]?.trim() ?? app.commandSearch.shortcut;
      shortcutFreq.set(token, (shortcutFreq.get(token) ?? 0) + 1);
    }
  }

  let dominantCtaQuadrant: ScreenQuadrant = 'top-bar';
  let bestCtaCount = -1;
  for (const q of Object.keys(ctaDist) as ScreenQuadrant[]) {
    if (ctaDist[q] > bestCtaCount) {
      bestCtaCount = ctaDist[q];
      dominantCtaQuadrant = q;
    }
  }

  let dominantInspectorSide: InspectorSide = 'right';
  let bestInspCount = -1;
  for (const s of Object.keys(inspDist) as InspectorSide[]) {
    if (inspDist[s] > bestInspCount) {
      bestInspCount = inspDist[s];
      dominantInspectorSide = s;
    }
  }

  const inspectorWidths = apps
    .filter((a) => a.inspector.present && a.inspector.widthPx > 0)
    .map((a) => a.inspector.widthPx);
  const medianInspectorWidthPx = Math.round(median(inspectorWidths));
  const medianChromeBudgetRatio = round4(median(apps.map((a) => a.chromeBudgetRatio)));
  const medianCanvasRatio = round4(1 - medianChromeBudgetRatio);

  const commonShortcuts = Array.from(shortcutFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([s]) => s);

  // Build consensus zones for archetype wireframe
  const hasTop = apps.filter((a) => a.zones.some((z) => z.role === 'top-bar')).length >= apps.length * 0.5;
  const hasLeft = apps.filter((a) => a.zones.some((z) => z.role === 'left-rail')).length >= apps.length * 0.45;
  const hasRight = apps.filter((a) => a.zones.some((z) => z.role === 'right-inspector')).length >= apps.length * 0.45;
  const hasBottom = apps.filter((a) => a.zones.some((z) => z.role === 'bottom-dock')).length >= apps.length * 0.4;

  const topH = hasTop ? 0.058 : 0;
  const bottomH = hasBottom ? 0.22 : 0;
  const midY = topH;
  const midH = round4(1 - topH - bottomH);
  const leftW = hasLeft ? 0.18 : 0;
  const rightW = hasRight ? 0.20 : 0;
  const stageW = round4(1 - leftW - rightW);

  const res = { width: 1440, height: 900 };
  const consensusZones: AnatomicalZone[] = [];
  if (hasTop) {
    consensusZones.push({
      id: 'consensus-top',
      role: 'top-bar',
      label: 'Consensus Top Bar',
      rect: { x: 0, y: 0, w: 1, h: topH },
      typicalPx: { width: res.width, height: Math.round(topH * res.height) },
      collapsibleAtWindowsDpi: false,
    });
  }
  if (hasLeft) {
    consensusZones.push({
      id: 'consensus-left',
      role: 'left-rail',
      label: 'Consensus Left Rail',
      rect: { x: 0, y: midY, w: leftW, h: midH },
      typicalPx: { width: Math.round(leftW * res.width), height: Math.round(midH * res.height) },
      collapsibleAtWindowsDpi: true,
    });
  }
  if (hasRight) {
    consensusZones.push({
      id: 'consensus-right',
      role: 'right-inspector',
      label: 'Consensus Right Inspector',
      rect: { x: round4(1 - rightW), y: midY, w: rightW, h: midH },
      typicalPx: { width: Math.round(rightW * res.width), height: Math.round(midH * res.height) },
      collapsibleAtWindowsDpi: true,
    });
  }
  if (hasBottom) {
    consensusZones.push({
      id: 'consensus-bottom',
      role: 'bottom-dock',
      label: 'Consensus Bottom Dock',
      rect: { x: 0, y: round4(1 - bottomH), w: 1, h: bottomH },
      typicalPx: { width: res.width, height: Math.round(bottomH * res.height) },
      collapsibleAtWindowsDpi: true,
    });
  }
  consensusZones.push({
    id: 'consensus-stage',
    role: first.mode === 'showcase' ? 'hero-stage' : 'primary-stage',
    label: first.mode === 'showcase' ? 'Consensus Showcase Stage' : 'Consensus Primary Stage',
    rect: { x: leftW, y: midY, w: stageW, h: midH },
    typicalPx: { width: Math.round(stageW * res.width), height: Math.round(midH * res.height) },
    collapsibleAtWindowsDpi: false,
  });

  const antiPatternSet = new Set<string>();
  for (const app of apps) {
    for (const item of app.avoidThis) {
      antiPatternSet.add(item);
      if (antiPatternSet.size >= 6) break;
    }
    if (antiPatternSet.size >= 6) break;
  }

  const meta =
    first.mode === 'workbench'
      ? WORKBENCH_ARCHETYPES[archetypeId as keyof typeof WORKBENCH_ARCHETYPES]
      : first.mode === 'showcase'
        ? SHOWCASE_ARCHETYPES[archetypeId as keyof typeof SHOWCASE_ARCHETYPES]
        : first.mode === 'daw-and-analog-hardware'
          ? DAW_ANALOG_ARCHETYPES[archetypeId as keyof typeof DAW_ANALOG_ARCHETYPES]
          : APPLE_TACTILE_ARCHETYPES[archetypeId as keyof typeof APPLE_TACTILE_ARCHETYPES];

  return {
    archetypeId,
    archetypeName: first.archetypeName,
    mode: first.mode,
    appCount: apps.length,
    dominantCtaQuadrant,
    dominantCtaQuadrantPct: Math.round((bestCtaCount / apps.length) * 100),
    ctaQuadrantDistribution: ctaDist,
    dominantInspectorSide,
    dominantInspectorSidePct: Math.round((bestInspCount / apps.length) * 100),
    inspectorSideDistribution: inspDist,
    medianInspectorWidthPx,
    medianChromeBudgetRatio,
    medianCanvasRatio,
    commandSearchAdoptionPct: Math.round((cmdPresentCount / apps.length) * 100),
    commonShortcuts,
    topChampions: apps.slice(0, 3),
    consensusZones,
    antiPatterns: Array.from(antiPatternSet),
    windowsDpiConsensusNote: meta?.windowsDpiNote ?? first.windowsDpiAdaptations.scale125Note,
  };
}

export function getArchetypeConsensus(archetypeId: ArchetypeId): ArchetypeConsensus {
  return computeArchetypeConsensus(archetypeId, loadAllBlueprints());
}

const ARCHETYPE_KEYWORDS: Readonly<Record<ArchetypeId, readonly string[]>> = {
  'daw-audio': ['daw', 'audio', 'midi', 'piano roll', 'track', 'mixer', 'tempo', 'bpm', 'synth', 'waveform', 'logic', 'fl studio', 'ableton'],
  'video-nle-vfx': ['video', 'nle', 'timeline', 'export', 'render', 'color', 'frame', 'clip', 'final cut', 'capcut', 'premiere', 'resolve'],
  'ide-ai-dev': ['ide', 'code', 'editor', 'terminal', 'git', 'debug', 'diff', 'api', 'sql', 'docker', 'vscode', 'cursor', 'xcode'],
  'design-3d-visual': ['figma', 'canvas', 'layers', 'vector', 'artboard', '3d', 'blender', 'brush', 'color', 'spline', 'miro'],
  'productivity-apple-hig': ['notes', 'tasks', 'issue', 'linear', 'notion', 'obsidian', 'vault', 'launcher', 'finder', 'keynote', 'raycast'],
  'communication-community': ['chat', 'channel', 'message', 'thread', 'voice', 'call', 'inbox', 'discord', 'slack', 'teams', 'zoom'],
  'browsers-research': ['browser', 'tab', 'url', 'address', 'bookmark', 'reader', 'arc', 'chrome', 'firefox', 'edge'],
  'stores-launchers-streaming': ['stream', 'game', 'library', 'play', 'install', 'music', 'playlist', 'obs', 'steam', 'spotify'],
  'monitoring-finance-dashboards': ['dashboard', 'chart', 'metrics', 'grafana', 'deploy', 'billing', 'process', 'trading', 'vercel', 'stripe'],
  'creative-utilities-nocode': ['workflow', 'node', 'llm', 'prompt', 'automation', 'screenshot', 'n8n', 'comfyui', 'lm studio'],
  'showcase-kinetic-hero': ['hero', 'saas', 'kinetic', 'showreel', 'motionsites', 'landing', 'above the fold'],
  'showcase-editorial-dark': ['editorial', 'manifesto', 'darkmodedesign', 'typography', 'essay', 'corridor'],
  'showcase-product-bento': ['bento', 'split', 'demo', 'interactive', 'godly', 'land-book', 'cards'],
  'showcase-developer-docs': ['docs', 'documentation', 'api', 'pricing', 'tiers', 'reference'],
  'daw-and-analog-hardware': ['daw', 'analog', 'hardware', 'channel strip', 'ssl', 'uad', '1176', 'la-2a', 'neve', 'fabfilter', 'pro-q', 'console', 'rack', 'meter', 'vu', 'fader', 'bypass', 'a/b'],
  'apple-tactile-popups-and-context': ['apple', 'hig', 'macos', 'popup', 'context menu', 'cherry-pick', 'coachmark', 'radial', 'marking menu', 'autorescue', 'traffic light', 'bypass', 'micro-slider'],
};

function scoreBlueprintMatch(
  bp: AppAnatomicalBlueprint,
  cv: CvZoneTelemetry,
  keywords: readonly string[],
): number {
  const hasTop = cv.panels.some((p) => p.role === 'top');
  const hasLeft = cv.panels.some((p) => p.role === 'left');
  const hasRight = cv.panels.some((p) => p.role === 'right');
  const hasBottom = cv.panels.some((p) => p.role === 'bottom');

  const bpTop = bp.zones.some((z) => z.role === 'top-bar');
  const bpLeft = bp.zones.some((z) => z.role === 'left-rail');
  const bpRight = bp.zones.some((z) => z.role === 'right-inspector');
  const bpBottom = bp.zones.some((z) => z.role === 'bottom-dock');

  let score = 100;
  // Chrome budget closeness (max 35 pts penalty)
  score -= Math.min(35, Math.abs(cv.chromeBudgetRatio - bp.chromeBudgetRatio) * 110);

  // Panel geometry parity (max 40 pts)
  if (hasTop !== bpTop) score -= 8;
  if (hasLeft !== bpLeft) score -= 12;
  if (hasRight !== bpRight) score -= 12;
  if (hasBottom !== bpBottom) score -= 12;

  // Check panel thickness alignment when both exist
  for (const p of cv.panels) {
    const matchZone = bp.zones.find(
      (z) =>
        (p.role === 'top' && z.role === 'top-bar') ||
        (p.role === 'bottom' && z.role === 'bottom-dock') ||
        (p.role === 'left' && z.role === 'left-rail') ||
        (p.role === 'right' && z.role === 'right-inspector'),
    );
    if (matchZone) {
      const diff =
        p.role === 'top' || p.role === 'bottom'
          ? Math.abs(p.normalizedRect.h - matchZone.rect.h)
          : Math.abs(p.normalizedRect.w - matchZone.rect.w);
      score -= Math.min(10, diff * 45);
    }
  }

  // Keyword match against specific blueprint text
  if (keywords.length > 0) {
    const hay = `${bp.id} ${bp.name} ${bp.archetypeName} ${bp.copyThis.join(' ')}`.toLowerCase();
    for (const kw of keywords) {
      if (hay.includes(kw.toLowerCase())) {
        score += 12;
      }
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

export function matchArchetypeFromScreen(input: {
  readonly pngBuffer: Buffer;
  readonly mode?: AppMode;
  readonly hintArchetypeId?: ArchetypeId;
  readonly keywords?: readonly string[];
}): ScreenMatchResult {
  const cv = extractCvZoneTelemetry(input.pngBuffer);
  const keywords = (input.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
  const allBlueprints = loadAllBlueprints();

  const candidateArchetypeIds = getAllArchetypeIds(input.mode);
  const candidates: ArchetypeMatchCandidate[] = [];

  const hasLeft = cv.panels.some((p) => p.role === 'left');
  const hasRight = cv.panels.some((p) => p.role === 'right');
  const hasBottom = cv.panels.some((p) => p.role === 'bottom');
  const hasTop = cv.panels.some((p) => p.role === 'top');

  for (const archId of candidateArchetypeIds) {
    const consensus = computeArchetypeConsensus(archId, allBlueprints);
    const apps = allBlueprints.filter((b) => b.archetypeId === archId);

    // Structural similarity against consensus
    let structural = 78;
    structural -= Math.min(35, Math.abs(cv.chromeBudgetRatio - consensus.medianChromeBudgetRatio) * 115);

    const consTop = consensus.consensusZones.some((z) => z.role === 'top-bar');
    const consLeft = consensus.consensusZones.some((z) => z.role === 'left-rail');
    const consRight = consensus.consensusZones.some((z) => z.role === 'right-inspector');
    const consBottom = consensus.consensusZones.some((z) => z.role === 'bottom-dock');

    if (hasTop === consTop) structural += 4; else structural -= 7;
    if (hasLeft === consLeft) structural += 6; else structural -= 10;
    if (hasRight === consRight) structural += 6; else structural -= 10;
    if (hasBottom === consBottom) structural += 6; else structural -= 10;

    if (consensus.mode === 'showcase' && cv.chromeBudgetRatio <= 0.14) {
      structural += 8;
    }

    const structuralScore = Math.max(0, Math.min(100, Math.round(structural)));

    // Keyword & hint boost
    let keywordBoost = 0;
    const reasons: string[] = [
      `chrome=${Math.round(cv.chromeBudgetRatio * 100)}% vs median=${Math.round(consensus.medianChromeBudgetRatio * 100)}%`,
      `panels=[${cv.panels.map((p) => p.role).join(',') || 'stage-only'}]`,
    ];

    if (input.hintArchetypeId === archId) {
      keywordBoost += 35;
      reasons.push(`explicit archetype hint (${archId})`);
    }

    const archTokens = ARCHETYPE_KEYWORDS[archId] ?? [];
    for (const kw of keywords) {
      if (
        archId.toLowerCase().includes(kw) ||
        consensus.archetypeName.toLowerCase().includes(kw) ||
        archTokens.some((t) => t.includes(kw) || kw.includes(t))
      ) {
        keywordBoost += 18;
        reasons.push(`keyword "${kw}"`);
      }
    }

    const similarityScore = Math.max(0, Math.min(100, Math.round(structuralScore * 0.72 + Math.min(35, keywordBoost))));
    const priorityOrder = ARCHETYPE_CHAMPION_PRIORITY[archId] ?? [];
    const rankedApps = [...apps].sort((a, b) => {
      const sa = scoreBlueprintMatch(a, cv, keywords) + (priorityOrder.includes(a.id) ? 5 : 0);
      const sb = scoreBlueprintMatch(b, cv, keywords) + (priorityOrder.includes(b.id) ? 5 : 0);
      return sb - sa;
    });

    candidates.push({
      archetypeId: archId,
      archetypeName: consensus.archetypeName,
      mode: consensus.mode,
      similarityScore,
      structuralScore,
      keywordBoost,
      matchedReasons: reasons,
      topChampions: rankedApps.slice(0, 3),
    });
  }

  candidates.sort((a, b) => b.similarityScore - a.similarityScore);
  const bestArchetype = candidates[0]!;

  return {
    extractedChromeRatio: cv.chromeBudgetRatio,
    extractedCanvasRatio: cv.canvasRatio,
    detectedPanelRoles: cv.panels.map((p) => p.role),
    bestArchetype,
    rankedArchetypes: candidates,
    topChampionBlueprints: bestArchetype.topChampions,
  };
}
