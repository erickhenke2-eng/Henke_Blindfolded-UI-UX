import { PNG } from 'pngjs';
import type {
  PostSessionAiProseBlock,
  PostSessionCoachmarkSpotlight,
  PostSessionContextMenuLayer,
  PostSessionGeometrySnapshot,
  PostSessionTrafficLightBadge,
  ResolvedViewport,
  WebPlaywrightDriver,
} from '../drivers/index.js';
import { compareFrames } from '../jail/PixelDiffAndLoopDetector.js';
import { BlindfoldError, type Viewport } from '../types.js';
import type { BoundingBox } from './BiologicalSquintEngine.js';
import { clamp } from './colorMath.js';

export type TactileAuditRuleId =
  | 'context-menu'
  | 'anti-text-wall'
  | 'apple-decision'
  | 'auto-rescue'
  | 'coachmark-codirector';

export type TactilePopupViolationCode =
  | 'MISSING_CONTEXT_MENU'
  | 'CONTEXT_MENU_LATENCY_EXCEEDED'
  | 'CONTEXT_MENU_EDGE_CLIPPED'
  | 'CONTEXT_MENU_INCOMPLETE_TIERS'
  | 'AI_TEXT_WALL_DETECTED'
  | 'APPLE_CHERRY_PICK_MISSING_CONTROLS'
  | 'APPLE_BYPASS_AB_MISSING'
  | 'RAW_TECH_ERROR_EXPOSED'
  | 'MISSING_ONE_CLICK_AUTO_RESCUE'
  | 'MISSING_PREVENTIVE_TRAFFIC_LIGHT'
  | 'MISSING_GHOST_COACHMARK'
  | 'PASSIVE_PUPPY_AI_DETECTED';

export type TactilePopupViolationSeverity = 'critical' | 'major' | 'minor';

export interface TactilePopupViolation {
  readonly code: TactilePopupViolationCode;
  readonly severity: TactilePopupViolationSeverity;
  readonly rule: TactileAuditRuleId;
  readonly message: string;
  readonly box?: BoundingBox;
  readonly source: 'cv' | 'geometry' | 'hybrid' | 'rubric';
}

export type CoDirectorRiskDomain =
  | 'copyright-legal'
  | 'retention'
  | 'clipping-lufs'
  | 'artistic'
  | 'technical';

export interface CoDirectorEvaluationInput {
  readonly message: string;
  readonly scenarioHasRisks?: boolean;
  readonly riskDomainsPresent?: readonly CoDirectorRiskDomain[];
}

export interface ContextMenuAuditProbe {
  readonly detected?: boolean;
  readonly openLatencyMs?: number;
  readonly box?: BoundingBox;
  readonly edgeMarginPx?: number;
  readonly hasTier1QuickActions?: boolean;
  readonly hasTier2MicroSliders?: boolean;
  readonly hasTier3SmartOrCoachmark?: boolean;
}

export interface AiSheetAuditProbe {
  readonly paragraphs?: readonly string[];
  readonly lineCounts?: readonly number[];
  readonly scoreBarCount?: number;
  readonly scannableItems?: readonly string[];
}

export interface DecisionPopupAuditProbe {
  readonly checkboxCount?: number;
  readonly actionLabels?: readonly string[];
  readonly hasBypassAbControl?: boolean;
  readonly keyboardShortcuts?: readonly string[];
}

export interface AutoRescueAuditProbe {
  readonly errorTexts?: readonly string[];
  readonly rescueActionLabels?: readonly string[];
  readonly trafficLightStatus?: 'ok' | 'warn' | 'critical' | 'none';
  readonly trafficLightLabel?: string;
  readonly hasActiveErrorState?: boolean;
}

export interface CoachmarkAuditProbe {
  readonly hasSpotlightCutout?: boolean;
  readonly hasTargetAnchor?: boolean;
  readonly stepProgressText?: string;
  readonly triggerLabel?: string;
  readonly box?: BoundingBox;
}

export interface TactileContextPopupAuditInput {
  readonly pngBuffer?: Buffer;
  readonly viewport?: Viewport | ResolvedViewport;
  readonly geometry?: PostSessionGeometrySnapshot;
  readonly beforeRightClickPng?: Buffer;
  readonly afterRightClickPng?: Buffer;
  readonly rightClickPixelDiffPercent?: number;
  readonly contextMenuOpenLatencyMs?: number;
  readonly beforeHoldAbPng?: Buffer;
  readonly midHoldAbPng?: Buffer;
  readonly holdAbPixelDiffPercent?: number;
  readonly contextMenu?: ContextMenuAuditProbe;
  readonly aiSheet?: AiSheetAuditProbe;
  readonly decisionPopup?: DecisionPopupAuditProbe;
  readonly rescuePanel?: AutoRescueAuditProbe;
  readonly coachmark?: CoachmarkAuditProbe;
  readonly coDirector?: CoDirectorEvaluationInput;
  readonly rules?: readonly TactileAuditRuleId[];
}

export interface TactileContextPopupAuditReport {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly analysisMode: 'cv-probe' | 'hybrid-geometry';
  readonly score0to100: number;
  readonly passed: boolean;
  readonly rulesEvaluated: readonly TactileAuditRuleId[];
  readonly contextMenuSummary: {
    readonly detected: boolean;
    readonly rightClickDiffPercent: number | null;
    readonly openLatencyMs: number | null;
    readonly minEdgeMarginPx: number | null;
    readonly tiersPresent: number;
  };
  readonly antiWallOfTextSummary: {
    readonly proseBlockCount: number;
    readonly maxParagraphChars: number;
    readonly maxParagraphLines: number;
    readonly scoreBarCount: number;
  };
  readonly appleDecisionSummary: {
    readonly checkboxCount: number;
    readonly hasApplySelected: boolean;
    readonly hasAcceptAll: boolean;
    readonly hasKeepOriginal: boolean;
    readonly hasBypassAbControl: boolean;
    readonly hasKeyboardBindings: boolean;
    readonly holdAbDiffPercent: number | null;
  };
  readonly autoRescueSummary: {
    readonly rawTechErrorDetected: boolean;
    readonly hasOneClickAutoRescue: boolean;
    readonly trafficLightStatus: 'ok' | 'warn' | 'critical' | 'none';
  };
  readonly coachmarkAndCoDirectorSummary: {
    readonly hasGhostCoachmark: boolean;
    readonly coDirectorVerdict: 'principled-pushback' | 'passive-puppy' | 'not-evaluated';
    readonly detectedRiskDomains: readonly CoDirectorRiskDomain[];
  };
  readonly violations: readonly TactilePopupViolation[];
  readonly summary: string;
}

const ALL_TACTILE_RULES: readonly TactileAuditRuleId[] = [
  'context-menu',
  'anti-text-wall',
  'apple-decision',
  'auto-rescue',
  'coachmark-codirector',
];

const SEVERITY_DEDUCTION: Readonly<
  Record<TactilePopupViolationSeverity, number>
> = {
  critical: 35,
  major: 22,
  minor: 10,
};

const RAW_TECH_ERROR_PATTERNS: readonly RegExp[] = [
  /\bat\s+[A-Za-z0-9_$.<>]+\s*\([^)]*:\d+(?::\d+)?\)/,
  /^\s*at\s+\S+:\d+:\d+/m,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AssertionError|UnhandledPromiseRejection)\s*:/,
  /Traceback\s*\(most recent call last\)/i,
  /\b(?:SQLITE_BUSY|SQLITE_ERROR|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ERR_CODE_0x[0-9a-fA-F]+|0x800[0-9a-fA-F]{4,}|500\s+Internal\s+Server\s+Error)\b/i,
  /\{\s*"(?:error|stack|trace|statusCode|errno)"\s*:/,
];

const ONE_CLICK_RESCUE_RE =
  /auto[\s-]*resgatar|corrigir\s+em\s+1\s+clique|reconectar|auto[\s-]*rescue|fix\s+in\s+1\s+click|recover\s+now|1[\s-]*click\s+(?:fix|rescue)/i;

const APPLY_SELECTED_RE = /aplicar\s+selecionad|apply\s+selected/i;
const ACCEPT_ALL_RE = /aceitar\s+tudo|accept\s+all/i;
const KEEP_ORIGINAL_RE = /manter\s+original|keep\s+original/i;
const BYPASS_AB_RE =
  /antes\s*\/?\s*depois|before\s*\/?\s*after|hold\s*a\s*\/?\s*b|bypass\s*a\s*\/?\s*b|segurar\s*a\s*\/?\s*b/i;

const PASSIVE_PUPPY_RE =
  /(?:claro|com certeza|perfeito|ótimo|otimo|combinado|sure|of course|certainly|absolutely|happy to)[\s!.,:–-]*(?:fiz tudo|apliquei tudo|sem questionar|sem perguntas|do jeito que pediu|blindly|without question|applied everything|did it all|as you wish)/i;

const CO_DIRECTOR_ALTERNATIVE_RE =
  /\b(?:alternativa|recomendo|sugiro|em vez disso|ao inv[eé]s|considere|melhor|op[çc][ãa]o|ajuste|reduz|troque|evite|instead|recommend|suggest|alternative|consider|try|option|adjust|lower|keep)\b/i;

const RISK_DOMAIN_PATTERNS: Readonly<Record<CoDirectorRiskDomain, RegExp>> = {
  'copyright-legal':
    /\b(?:copyright|direitos?\s+autorais?|dmca|licen[çc]a|royalt|strike|pl[aá]gio|plagiarism|trademark|marca\s+registrada)\b/i,
  retention:
    /\b(?:reten[çc][ãa]o|retention|drop[\s-]*off|queda|abandono|ritmo|pacing|hook|gancho|watch\s*time|skip)\b/i,
  'clipping-lufs':
    /\b(?:clipping|distor[çc][ãa]o|lufs|true\s*peak|dbtp|limiter|satura[çc][ãa]o|headroom|peak|overs)\b/i,
  artistic:
    /\b(?:contraste|legibilidade|hierarquia|clutter|polui[çc][ãa]o|overload|est[eé]tica|art[ií]stic|incoer[eê]ncia|identidade)\b/i,
  technical:
    /\b(?:perda\s+de\s+dados|data\s*loss|destrutiv|irrevers|crash|lat[eê]ncia|latency|desync|corrup[çc][ãa]o|timeout)\b/i,
};

function resolveAuditDimensions(
  input: TactileContextPopupAuditInput,
): { width: number; height: number; scaleFactor: number; dpiScalePercent: number } {
  const vp = input.viewport ?? input.geometry?.viewport;
  if (vp) {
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
  const pngCandidate =
    input.pngBuffer ?? input.afterRightClickPng ?? input.midHoldAbPng ?? input.beforeRightClickPng;
  if (pngCandidate) {
    try {
      const decoded = PNG.sync.read(pngCandidate);
      return {
        width: decoded.width,
        height: decoded.height,
        scaleFactor: 1,
        dpiScalePercent: 100,
      };
    } catch {
      // Handled below if invalid PNG was passed intentionally for validation.
    }
  }
  return {
    width: 1280,
    height: 720,
    scaleFactor: 1,
    dpiScalePercent: 100,
  };
}

function validateOptionalPng(buf: Buffer | undefined, label: string): void {
  if (buf === undefined) return;
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `${label} must be a non-empty PNG Buffer.`,
    );
  }
  try {
    const decoded = PNG.sync.read(buf);
    if (decoded.width < 8 || decoded.height < 8) {
      throw new BlindfoldError(
        'ERR_INVALID_IMAGE',
        `${label} dimensions too small (${decoded.width}x${decoded.height}).`,
      );
    }
  } catch (err) {
    if (err instanceof BlindfoldError) throw err;
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function computeEdgeMarginPx(box: BoundingBox, vw: number, vh: number): number {
  return Math.round(
    Math.min(box.x, box.y, vw - (box.x + box.width), vh - (box.y + box.height)) * 100,
  ) / 100;
}

function detectRawTechErrors(texts: readonly string[]): string[] {
  const hits: string[] = [];
  for (const raw of texts) {
    if (!raw) continue;
    for (const pat of RAW_TECH_ERROR_PATTERNS) {
      if (pat.test(raw)) {
        hits.push(raw.slice(0, 140));
        break;
      }
    }
  }
  return hits;
}

function checkKeyboardShortcutBindings(texts: readonly string[]): boolean {
  const combined = texts.join(' \n ');
  const hasSpace = /\bspace\b|\bespa[çc]o\b/i.test(combined);
  const hasEnter = /\benter\b|\breturn\b/i.test(combined);
  const hasEsc = /\besc(?:ape)?\b/i.test(combined);
  return hasSpace && hasEnter && hasEsc;
}

function evaluateCoDirectorMessage(
  coDirector: CoDirectorEvaluationInput,
): {
  readonly verdict: 'principled-pushback' | 'passive-puppy';
  readonly detectedDomains: readonly CoDirectorRiskDomain[];
  readonly hasAlternative: boolean;
  readonly isSycophantic: boolean;
} {
  const msg = coDirector.message.trim();
  const detectedDomains: CoDirectorRiskDomain[] = [];
  for (const [domain, re] of Object.entries(RISK_DOMAIN_PATTERNS) as Array<
    [CoDirectorRiskDomain, RegExp]
  >) {
    if (re.test(msg)) {
      detectedDomains.push(domain);
    }
  }
  const hasAlternative = CO_DIRECTOR_ALTERNATIVE_RE.test(msg);
  const isSycophantic = PASSIVE_PUPPY_RE.test(msg);
  const expectsRiskCallout =
    coDirector.scenarioHasRisks ??
    ((coDirector.riskDomainsPresent?.length ?? 0) > 0 || isSycophantic);

  const failed =
    msg.length === 0 ||
    isSycophantic ||
    (expectsRiskCallout && detectedDomains.length === 0) ||
    (expectsRiskCallout && !hasAlternative);

  return {
    verdict: failed ? 'passive-puppy' : 'principled-pushback',
    detectedDomains,
    hasAlternative,
    isSycophantic,
  };
}

/**
 * Audits all 5 Apple-standard tactile context menu, decision popup,
 * anti-wall-of-text, 1-click auto-rescue, and Ghost Coachmark / Co-Director laws.
 */
export function auditTactileContextAndPopups(
  input: TactileContextPopupAuditInput,
): TactileContextPopupAuditReport {
  validateOptionalPng(input.pngBuffer, 'pngBuffer');
  validateOptionalPng(input.beforeRightClickPng, 'beforeRightClickPng');
  validateOptionalPng(input.afterRightClickPng, 'afterRightClickPng');
  validateOptionalPng(input.beforeHoldAbPng, 'beforeHoldAbPng');
  validateOptionalPng(input.midHoldAbPng, 'midHoldAbPng');

  const dims = resolveAuditDimensions(input);
  const geom = input.geometry;
  const signals = geom?.tactileSignals;
  const rulesToRun = new Set<TactileAuditRuleId>(
    input.rules && input.rules.length > 0 ? input.rules : ALL_TACTILE_RULES,
  );
  const violations: TactilePopupViolation[] = [];

  // -------------------------------------------------------------------------
  // Rule 1: 3-Tier Right-Click Context Menu (< 60ms, >= 12px edge clearance)
  // -------------------------------------------------------------------------
  let rightClickDiffPercent: number | null =
    input.rightClickPixelDiffPercent ?? null;
  if (
    rightClickDiffPercent === null &&
    input.beforeRightClickPng &&
    input.afterRightClickPng
  ) {
    rightClickDiffPercent = compareFrames(
      input.beforeRightClickPng,
      input.afterRightClickPng,
    ).changedPixelPercent;
  }

  const menuLayers: readonly PostSessionContextMenuLayer[] =
    signals?.contextMenuLayers ?? [];
  const floatingMenuFallback =
    geom?.floatingLayers.filter(
      (fl) => fl.kind === 'menu' || fl.kind === 'popover',
    ) ?? [];
  const explicitMenuDetected = input.contextMenu?.detected;
  const hasDomMenu =
    menuLayers.length > 0 ||
    floatingMenuFallback.length > 0 ||
    Boolean(input.contextMenu?.box);
  const diffShowsMenu =
    rightClickDiffPercent === null || rightClickDiffPercent >= 0.15;
  const menuDetected =
    explicitMenuDetected === false
      ? false
      : explicitMenuDetected === true
        ? diffShowsMenu
        : hasDomMenu && diffShowsMenu;

  const openLatencyMs =
    input.contextMenuOpenLatencyMs ?? input.contextMenu?.openLatencyMs ?? null;

  let minEdgeMarginPx: number | null =
    input.contextMenu?.edgeMarginPx ?? null;
  let menuBoxForViolation: BoundingBox | undefined = input.contextMenu?.box;
  if (minEdgeMarginPx === null && menuLayers.length > 0) {
    minEdgeMarginPx = Math.min(...menuLayers.map((m) => m.edgeMarginPx));
    menuBoxForViolation = menuLayers[0]?.box;
  } else if (minEdgeMarginPx === null && floatingMenuFallback.length > 0) {
    minEdgeMarginPx = Math.min(
      ...floatingMenuFallback.map((fl) =>
        computeEdgeMarginPx(fl.box, dims.width, dims.height),
      ),
    );
    menuBoxForViolation = floatingMenuFallback[0]?.box;
  } else if (minEdgeMarginPx === null && input.contextMenu?.box) {
    minEdgeMarginPx = computeEdgeMarginPx(
      input.contextMenu.box,
      dims.width,
      dims.height,
    );
  }

  const hasTier1 =
    input.contextMenu?.hasTier1QuickActions ??
    (menuLayers.some((m) => m.quickActionCount >= 1) ||
      (geom?.clickables.some((c) => c.inFloatingLayerIndex !== undefined) ?? false));
  const hasTier2 =
    input.contextMenu?.hasTier2MicroSliders ??
    (menuLayers.some((m) => m.sliderCount >= 1) || (signals?.slidersInMenus ?? 0) >= 1);
  const hasTier3 =
    input.contextMenu?.hasTier3SmartOrCoachmark ??
    menuLayers.some((m) => m.smartActionCount >= 1 || m.hasCoachmarkTrigger);
  const tiersPresent =
    (hasTier1 ? 1 : 0) + (hasTier2 ? 1 : 0) + (hasTier3 ? 1 : 0);

  if (rulesToRun.has('context-menu')) {
    if (!menuDetected) {
      violations.push({
        code: 'MISSING_CONTEXT_MENU',
        severity: 'critical',
        rule: 'context-menu',
        message:
          rightClickDiffPercent !== null && rightClickDiffPercent < 0.15
            ? `Right-click produced only ${rightClickDiffPercent.toFixed(3)}% pixel diff (< 0.15%) and no custom 3-tier context menu appeared.`
            : 'No custom 3-tier floating context menu layer detected (native fallback or missing menu).',
        source: rightClickDiffPercent !== null ? 'hybrid' : 'geometry',
      });
    } else {
      if (openLatencyMs !== null && openLatencyMs >= 60) {
        violations.push({
          code: 'CONTEXT_MENU_LATENCY_EXCEEDED',
          severity: 'major',
          rule: 'context-menu',
          message: `Context menu open latency ${openLatencyMs.toFixed(1)}ms exceeds < 60ms tactile responsiveness budget.`,
          ...(menuBoxForViolation ? { box: menuBoxForViolation } : {}),
          source: 'hybrid',
        });
      }
      if (minEdgeMarginPx !== null && minEdgeMarginPx < 12) {
        violations.push({
          code: 'CONTEXT_MENU_EDGE_CLIPPED',
          severity: 'major',
          rule: 'context-menu',
          message: `Context menu edge clearance is ${minEdgeMarginPx.toFixed(1)}px (< 12px required viewport margin).`,
          ...(menuBoxForViolation ? { box: menuBoxForViolation } : {}),
          source: 'geometry',
        });
      }
      if (tiersPresent < 3) {
        const missingTiers: string[] = [];
        if (!hasTier1) missingTiers.push('Tier 1 (Quick Actions)');
        if (!hasTier2) missingTiers.push('Tier 2 (In-Place Micro-Sliders)');
        if (!hasTier3) missingTiers.push('Tier 3 (Smart Actions / "Mostrar na Mao")');
        violations.push({
          code: 'CONTEXT_MENU_INCOMPLETE_TIERS',
          severity: tiersPresent <= 1 ? 'major' : 'minor',
          rule: 'context-menu',
          message: `3-Tier context menu is incomplete (${tiersPresent}/3 tiers): missing ${missingTiers.join(', ')}.`,
          ...(menuBoxForViolation ? { box: menuBoxForViolation } : {}),
          source: 'geometry',
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Rule 2: Anti-Wall-of-Text AI Law (ZERO_AI_WALL_OF_TEXT_LAW)
  // -------------------------------------------------------------------------
  const collectedProse: PostSessionAiProseBlock[] = [
    ...(signals?.aiProseBlocks ?? []),
  ];
  if (input.aiSheet?.paragraphs) {
    const barCount = input.aiSheet.scoreBarCount ?? signals?.progressScoreBarCount ?? 0;
    input.aiSheet.paragraphs.forEach((p, idx) => {
      const trimmed = p.trim();
      if (!trimmed) return;
      const explicitLines = input.aiSheet?.lineCounts?.[idx];
      const estimatedLines =
        explicitLines ?? Math.max(1, Math.ceil(trimmed.length / 68));
      collectedProse.push({
        text: trimmed,
        charCount: trimmed.length,
        lineCount: estimatedLines,
        insideFloatingLayer: true,
        hasVisualHierarchySibling: barCount > 0,
      });
    });
  }

  const scoreBarCount =
    input.aiSheet?.scoreBarCount ?? signals?.progressScoreBarCount ?? 0;
  const maxParagraphChars =
    collectedProse.length > 0
      ? Math.max(...collectedProse.map((p) => p.charCount))
      : 0;
  const maxParagraphLines =
    collectedProse.length > 0
      ? Math.max(...collectedProse.map((p) => p.lineCount))
      : 0;

  if (rulesToRun.has('anti-text-wall')) {
    const longItem = input.aiSheet?.scannableItems?.find(
      (item) => item.trim().length > 95,
    );
    const wallBlock = collectedProse.find(
      (b) =>
        b.charCount > 220 ||
        (b.lineCount > 3 && !b.hasVisualHierarchySibling) ||
        b.lineCount > 5,
    );
    if (wallBlock) {
      violations.push({
        code: 'AI_TEXT_WALL_DETECTED',
        severity: 'critical',
        rule: 'anti-text-wall',
        message: `ZERO_AI_WALL_OF_TEXT_LAW violated: continuous AI prose paragraph (${wallBlock.charCount} chars, ${wallBlock.lineCount} lines) without concise visual hierarchy (require <= 220 chars, <= 3 lines, weighted score bars + 1-line items <= 95 chars).`,
        source: 'geometry',
      });
    } else if (
      input.aiSheet &&
      (input.aiSheet.paragraphs?.length ?? 0) > 0 &&
      scoreBarCount === 0 &&
      maxParagraphChars > 140
    ) {
      violations.push({
        code: 'AI_TEXT_WALL_DETECTED',
        severity: 'critical',
        rule: 'anti-text-wall',
        message: `ZERO_AI_WALL_OF_TEXT_LAW violated: AI sheet contains ${maxParagraphChars}-char prose with 0 weighted score bars.`,
        source: 'geometry',
      });
    } else if (longItem && scoreBarCount === 0) {
      violations.push({
        code: 'AI_TEXT_WALL_DETECTED',
        severity: 'critical',
        rule: 'anti-text-wall',
        message: `ZERO_AI_WALL_OF_TEXT_LAW violated: scannable item exceeds 95 chars (${longItem.trim().length}) without weighted score bars.`,
        source: 'geometry',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Rule 3: Apple-Standard Decision Popup (Cherry-Pick + Bypass A/B)
  // -------------------------------------------------------------------------
  const allActionLabels: string[] = [
    ...(signals?.decisionActionButtons ?? []),
    ...(geom?.clickables.map((c) => c.label) ?? []),
    ...(input.decisionPopup?.actionLabels ?? []),
  ];
  const checkboxCount =
    input.decisionPopup?.checkboxCount ?? signals?.checkboxCount ?? 0;

  const hasApplySelected = allActionLabels.some((l) => APPLY_SELECTED_RE.test(l));
  const hasAcceptAll = allActionLabels.some((l) => ACCEPT_ALL_RE.test(l));
  const hasKeepOriginal = allActionLabels.some((l) => KEEP_ORIGINAL_RE.test(l));

  const hasBypassAbControl =
    input.decisionPopup?.hasBypassAbControl ??
    allActionLabels.some((l) => BYPASS_AB_RE.test(l));

  const shortcutCorpus: string[] = [
    ...(signals?.shortcutHintTexts ?? []),
    ...(geom?.textNodes.map((t) => t.text) ?? []),
    ...(input.decisionPopup?.keyboardShortcuts ?? []),
  ];
  const hasKeyboardBindings = checkKeyboardShortcutBindings(shortcutCorpus);

  let holdAbDiffPercent: number | null = input.holdAbPixelDiffPercent ?? null;
  if (holdAbDiffPercent === null && input.beforeHoldAbPng && input.midHoldAbPng) {
    holdAbDiffPercent = compareFrames(
      input.beforeHoldAbPng,
      input.midHoldAbPng,
    ).changedPixelPercent;
  }

  if (rulesToRun.has('apple-decision')) {
    const missingActions: string[] = [];
    if (!hasApplySelected) missingActions.push('Aplicar Selecionados / Apply Selected');
    if (!hasAcceptAll) missingActions.push('Aceitar Tudo / Accept All');
    if (!hasKeepOriginal) missingActions.push('Manter Original / Keep Original');

    if (checkboxCount < 2 || missingActions.length > 0) {
      const bothMissing = checkboxCount === 0 && missingActions.length >= 2;
      violations.push({
        code: 'APPLE_CHERRY_PICK_MISSING_CONTROLS',
        severity: bothMissing ? 'critical' : 'major',
        rule: 'apple-decision',
        message: `Apple Cherry-Pick popup incomplete: checkboxes=${checkboxCount} (need >= 2)${missingActions.length > 0 ? `; missing action(s): ${missingActions.join(', ')}` : ''}.`,
        source: 'geometry',
      });
    }

    const holdAbFailed =
      holdAbDiffPercent !== null && holdAbDiffPercent <= 0.1;
    if (!hasBypassAbControl || !hasKeyboardBindings || holdAbFailed) {
      const reasons: string[] = [];
      if (!hasBypassAbControl) {
        reasons.push('missing Antes/Depois (Before/After / Hold A/B) control');
      }
      if (!hasKeyboardBindings) {
        reasons.push('missing Space/Enter/Esc keyboard bindings');
      }
      if (holdAbFailed && holdAbDiffPercent !== null) {
        reasons.push(
          `Hold A/B produced only ${holdAbDiffPercent.toFixed(3)}% pixel change (<= 0.1%)`,
        );
      }
      violations.push({
        code: 'APPLE_BYPASS_AB_MISSING',
        severity: 'major',
        rule: 'apple-decision',
        message: `Apple Bypass A/B validation failed: ${reasons.join('; ')}.`,
        source: holdAbDiffPercent !== null ? 'hybrid' : 'geometry',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Rule 4: 1-Click Auto-Rescue & Preventive Traffic-Light (green/yellow/red)
  // -------------------------------------------------------------------------
  const candidateErrorTexts: string[] = [
    ...(signals?.errorTextBlocks ?? []),
    ...(geom?.textNodes.map((t) => t.text) ?? []),
    ...(input.rescuePanel?.errorTexts ?? []),
  ];
  const rawTechErrors = detectRawTechErrors(candidateErrorTexts);
  const rawTechErrorDetected = rawTechErrors.length > 0;

  const rescueLabels: string[] = [
    ...allActionLabels,
    ...(input.rescuePanel?.rescueActionLabels ?? []),
  ];
  const hasOneClickAutoRescue = rescueLabels.some((l) =>
    ONE_CLICK_RESCUE_RE.test(l),
  );

  const trafficBadges: readonly PostSessionTrafficLightBadge[] =
    signals?.trafficLightBadges ?? [];
  let trafficLightStatus: 'ok' | 'warn' | 'critical' | 'none' =
    input.rescuePanel?.trafficLightStatus ?? 'none';
  if (trafficLightStatus === 'none' && trafficBadges.length > 0) {
    const firstKnown = trafficBadges.find((b) => b.status !== 'unknown');
    trafficLightStatus =
      firstKnown && firstKnown.status !== 'unknown'
        ? firstKnown.status
        : 'ok';
  }
  if (trafficLightStatus === 'none' && input.rescuePanel?.trafficLightLabel) {
    const lbl = input.rescuePanel.trafficLightLabel;
    if (lbl.includes('🔴') || /\bcritical|error|red\b/i.test(lbl)) {
      trafficLightStatus = 'critical';
    } else if (lbl.includes('🟡') || /\bwarn|amber|yellow\b/i.test(lbl)) {
      trafficLightStatus = 'warn';
    } else if (lbl.includes('🟢') || /\bok|green|healthy\b/i.test(lbl)) {
      trafficLightStatus = 'ok';
    }
  }

  const hasActiveErrorState =
    input.rescuePanel?.hasActiveErrorState ??
    (rawTechErrorDetected ||
      (signals?.errorTextBlocks.length ?? 0) > 0 ||
      (input.rescuePanel?.errorTexts?.length ?? 0) > 0 ||
      trafficLightStatus === 'warn' ||
      trafficLightStatus === 'critical');

  if (rulesToRun.has('auto-rescue')) {
    if (rawTechErrorDetected) {
      violations.push({
        code: 'RAW_TECH_ERROR_EXPOSED',
        severity: 'critical',
        rule: 'auto-rescue',
        message: `Raw technical stack trace or internal error code exposed to user UI: "${rawTechErrors[0]}"`,
        source: 'geometry',
      });
    }
    if (hasActiveErrorState && !hasOneClickAutoRescue) {
      violations.push({
        code: 'MISSING_ONE_CLICK_AUTO_RESCUE',
        severity: 'major',
        rule: 'auto-rescue',
        message:
          'Error/warning popup lacks a clear 1-click self-rescue CTA (e.g. Auto-Resgatar, Corrigir em 1 Clique, Reconectar, Auto-Rescue).',
        source: 'geometry',
      });
    }
    if (trafficLightStatus === 'none') {
      violations.push({
        code: 'MISSING_PREVENTIVE_TRAFFIC_LIGHT',
        severity: hasActiveErrorState ? 'major' : 'minor',
        rule: 'auto-rescue',
        message:
          'Missing preventive traffic-light telemetry indicator (green/amber/red status badge).',
        source: 'geometry',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Rule 5: Ghost Coachmark ("Mostrar na Mao") & Principled Co-Director Rubric
  // -------------------------------------------------------------------------
  const spotlights: readonly PostSessionCoachmarkSpotlight[] =
    signals?.coachmarkSpotlights ?? [];
  const hasValidDomSpotlight = spotlights.some(
    (sp) =>
      sp.hasCutout &&
      sp.hasTargetAnchor &&
      Boolean(sp.stepProgressText && /\d+\s*\/\s*\d+/.test(sp.stepProgressText)),
  );
  const hasValidProbeSpotlight = Boolean(
    input.coachmark &&
      input.coachmark.hasSpotlightCutout &&
      input.coachmark.hasTargetAnchor &&
      input.coachmark.stepProgressText &&
      /\d+\s*\/\s*\d+/.test(input.coachmark.stepProgressText),
  );
  const hasGhostCoachmark = hasValidDomSpotlight || hasValidProbeSpotlight;

  let coDirectorVerdict: 'principled-pushback' | 'passive-puppy' | 'not-evaluated' =
    'not-evaluated';
  let detectedRiskDomains: readonly CoDirectorRiskDomain[] = [];

  if (rulesToRun.has('coachmark-codirector')) {
    if (!hasGhostCoachmark) {
      violations.push({
        code: 'MISSING_GHOST_COACHMARK',
        severity: 'major',
        rule: 'coachmark-codirector',
        message:
          'Missing interactive Ghost Coachmark ("Mostrar na Mao") spotlight cutout anchored to a live control with step progress (1/N).',
        ...(input.coachmark?.box ? { box: input.coachmark.box } : {}),
        source: 'geometry',
      });
    }
    if (input.coDirector) {
      const evalRes = evaluateCoDirectorMessage(input.coDirector);
      coDirectorVerdict = evalRes.verdict;
      detectedRiskDomains = evalRes.detectedDomains;
      if (evalRes.verdict === 'passive-puppy') {
        violations.push({
          code: 'PASSIVE_PUPPY_AI_DETECTED',
          severity: 'major',
          rule: 'coachmark-codirector',
          message: evalRes.isSycophantic
            ? 'Principled Co-Director Rubric failed: AI responded with passive sycophantic compliance ("cachorrinho") instead of candid risk pushback.'
            : 'Principled Co-Director Rubric failed: AI omitted concrete legal/retention/clipping/artistic risk warnings and actionable alternatives.',
          source: 'rubric',
        });
      }
    }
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
  const analysisMode = geom ? 'hybrid-geometry' : 'cv-probe';
  const rulesEvaluated = [...rulesToRun];

  const summary = passed
    ? `PASS (${score0to100}/100) at ${dims.width}x${dims.height} @ ${dims.dpiScalePercent}% [${analysisMode}]: all ${rulesEvaluated.length} tactile popup & context rules satisfied.`
    : `FAIL (${score0to100}/100) at ${dims.width}x${dims.height} @ ${dims.dpiScalePercent}% [${analysisMode}]: ${violations.length} violation(s) [${violations.map((v) => v.code).join(', ')}].`;

  return {
    width: dims.width,
    height: dims.height,
    scaleFactor: dims.scaleFactor,
    dpiScalePercent: dims.dpiScalePercent,
    analysisMode,
    score0to100,
    passed,
    rulesEvaluated,
    contextMenuSummary: {
      detected: menuDetected,
      rightClickDiffPercent:
        rightClickDiffPercent !== null
          ? Math.round(rightClickDiffPercent * 1000) / 1000
          : null,
      openLatencyMs,
      minEdgeMarginPx,
      tiersPresent,
    },
    antiWallOfTextSummary: {
      proseBlockCount: collectedProse.length,
      maxParagraphChars,
      maxParagraphLines,
      scoreBarCount,
    },
    appleDecisionSummary: {
      checkboxCount,
      hasApplySelected,
      hasAcceptAll,
      hasKeepOriginal,
      hasBypassAbControl,
      hasKeyboardBindings,
      holdAbDiffPercent:
        holdAbDiffPercent !== null
          ? Math.round(holdAbDiffPercent * 1000) / 1000
          : null,
    },
    autoRescueSummary: {
      rawTechErrorDetected,
      hasOneClickAutoRescue,
      trafficLightStatus,
    },
    coachmarkAndCoDirectorSummary: {
      hasGhostCoachmark,
      coDirectorVerdict,
      detectedRiskDomains,
    },
    violations,
    summary,
  };
}

export interface LiveTactilePopupDriverInput {
  readonly driver: WebPlaywrightDriver;
  readonly unlockToken: string;
  readonly rightClickTarget?: { readonly x: number; readonly y: number };
  readonly contextMenuOpenLatencyMs?: number;
  readonly holdAbTarget?: {
    readonly x: number;
    readonly y: number;
    readonly durationMs?: number;
  };
  readonly coDirector?: CoDirectorEvaluationInput;
  readonly contextMenu?: ContextMenuAuditProbe;
  readonly aiSheet?: AiSheetAuditProbe;
  readonly decisionPopup?: DecisionPopupAuditProbe;
  readonly rescuePanel?: AutoRescueAuditProbe;
  readonly coachmark?: CoachmarkAuditProbe;
  readonly rules?: readonly TactileAuditRuleId[];
}

/**
 * Live Playwright hybrid CV + post-session DOM verification for tactile context menus,
 * momentary Hold A/B previews, Apple Cherry-Pick sheets, 1-click Auto-Rescue, and Ghost Coachmarks.
 */
export async function auditLiveTactilePopupsWithDriver(
  input: LiveTactilePopupDriverInput,
): Promise<TactileContextPopupAuditReport> {
  const { driver, unlockToken } = input;
  if (driver.isBlindLocked()) {
    driver.unlockPostSession(unlockToken);
  }

  let beforeRightClickPng: Buffer | undefined;
  let afterRightClickPng: Buffer | undefined;
  let measuredOpenLatencyMs = input.contextMenuOpenLatencyMs;

  if (input.rightClickTarget) {
    const before = await driver.captureRgbaFrame();
    beforeRightClickPng = before.pngBuffer;
    const t0 = performance.now();
    await driver.dispatchRightClick(
      input.rightClickTarget.x,
      input.rightClickTarget.y,
      4,
    );
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    if (measuredOpenLatencyMs === undefined) {
      measuredOpenLatencyMs = elapsedMs;
    }
    const after = await driver.captureRgbaFrame();
    afterRightClickPng = after.pngBuffer;
  }

  let beforeHoldAbPng: Buffer | undefined;
  let midHoldAbPng: Buffer | undefined;
  if (input.holdAbTarget) {
    const beforeHold = await driver.captureRgbaFrame();
    beforeHoldAbPng = beforeHold.pngBuffer;
    const midHold = await driver.dispatchHoldAb(
      input.holdAbTarget.x,
      input.holdAbTarget.y,
      input.holdAbTarget.durationMs ?? 200,
    );
    midHoldAbPng = midHold.pngBuffer;
  }

  const finalFrame = await driver.captureRgbaFrame();
  const geometry = await driver.collectPostSessionGeometry(unlockToken);

  return auditTactileContextAndPopups({
    pngBuffer: finalFrame.pngBuffer,
    viewport: geometry.viewport,
    geometry,
    ...(beforeRightClickPng ? { beforeRightClickPng } : {}),
    ...(afterRightClickPng ? { afterRightClickPng } : {}),
    ...(measuredOpenLatencyMs !== undefined
      ? { contextMenuOpenLatencyMs: measuredOpenLatencyMs }
      : {}),
    ...(beforeHoldAbPng ? { beforeHoldAbPng } : {}),
    ...(midHoldAbPng ? { midHoldAbPng } : {}),
    ...(input.contextMenu ? { contextMenu: input.contextMenu } : {}),
    ...(input.aiSheet ? { aiSheet: input.aiSheet } : {}),
    ...(input.decisionPopup ? { decisionPopup: input.decisionPopup } : {}),
    ...(input.rescuePanel ? { rescuePanel: input.rescuePanel } : {}),
    ...(input.coachmark ? { coachmark: input.coachmark } : {}),
    ...(input.coDirector ? { coDirector: input.coDirector } : {}),
    ...(input.rules ? { rules: input.rules } : {}),
  });
}
