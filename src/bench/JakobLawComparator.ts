import path from 'node:path';
import { PNG } from 'pngjs';
import { BlindfoldError } from '../types.js';
import { classifyPointQuadrant, type ScreenQuadrant } from '../vision/QuadrantScanTax.js';
import {
  getArchetypeConsensus,
  matchArchetypeFromScreen,
  resolveWireframesRoot,
} from './ArchetypeMatcher.js';
import type {
  InspectorSide,
  JakobCompareInput,
  JakobCompareReport,
  JakobLawFinding,
} from './types.js';

function inferImageDimensions(pngBuffer: Buffer): { width: number; height: number } {
  try {
    const png = PNG.sync.read(pngBuffer);
    return { width: png.width, height: png.height };
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG in compareAgainstArchetype: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function inferObservedInspectorSide(
  declared: InspectorSide | undefined,
  detectedPanels: readonly ('top' | 'bottom' | 'left' | 'right')[],
): InspectorSide | null {
  if (declared) return declared;
  const hasLeft = detectedPanels.includes('left');
  const hasRight = detectedPanels.includes('right');
  const hasBottom = detectedPanels.includes('bottom');
  if (hasRight && !hasLeft) return 'right';
  if (hasLeft && !hasRight) return 'left';
  if (hasBottom && !hasLeft && !hasRight) return 'bottom';
  if (!hasLeft && !hasRight && !hasBottom) return 'none';
  return null;
}

function inferObservedCtaQuadrant(
  input: JakobCompareInput,
  width: number,
  height: number,
): ScreenQuadrant | null {
  if (input.declaredCtaBox) {
    const cx = input.declaredCtaBox.x + input.declaredCtaBox.width * 0.5;
    const cy = input.declaredCtaBox.y + input.declaredCtaBox.height * 0.5;
    return classifyPointQuadrant(cx, cy, width, height);
  }
  if (input.buttonFindability) {
    const pt = input.buttonFindability.clickedPoint;
    return classifyPointQuadrant(pt.x, pt.y, width, height);
  }
  if (input.squintResult && input.squintResult.peaks.length > 0) {
    return input.squintResult.peaks[0]!.quadrant;
  }
  return null;
}

export function compareAgainstArchetype(input: JakobCompareInput): JakobCompareReport {
  const dims = inferImageDimensions(input.pngBuffer);
  const match = matchArchetypeFromScreen({
    pngBuffer: input.pngBuffer,
    ...(input.mode ? { mode: input.mode } : {}),
    ...(input.hintArchetypeId ? { hintArchetypeId: input.hintArchetypeId } : {}),
    ...(input.keywords ? { keywords: input.keywords } : {}),
  });

  const bestArch = match.bestArchetype;
  const consensus = getArchetypeConsensus(bestArch.archetypeId);
  const championNames = consensus.topChampions.map((c) => c.name);
  const championSummary = championNames.join(', ');

  const findings: JakobLawFinding[] = [];
  const recommendations: string[] = [];

  // 1. Primary CTA Quadrant Muscle Memory Check
  const observedCtaQuadrant = inferObservedCtaQuadrant(input, dims.width, dims.height);
  if (
    observedCtaQuadrant !== null &&
    consensus.dominantCtaQuadrantPct >= 50 &&
    observedCtaQuadrant !== consensus.dominantCtaQuadrant
  ) {
    const severity = consensus.dominantCtaQuadrantPct >= 75 ? 'critical' : 'major';
    findings.push({
      code: 'JAKOB_CTA_QUADRANT_MISMATCH',
      severity,
      title: 'Primary CTA breaks archetype spatial muscle memory',
      message: `In ${consensus.dominantCtaQuadrantPct}% of ${consensus.archetypeName} apps (${championSummary}), the Primary CTA sits in the "${consensus.dominantCtaQuadrant}" zone, whereas this screen places it in "${observedCtaQuadrant}".`,
      consensusPct: consensus.dominantCtaQuadrantPct,
      championExamples: championNames,
      expected: consensus.dominantCtaQuadrant,
      observed: observedCtaQuadrant,
    });
    recommendations.push(
      `Relocate the Primary CTA from "${observedCtaQuadrant}" to "${consensus.dominantCtaQuadrant}" to align with ${championSummary}.`,
    );
  }

  // 2. Chrome vs Canvas Budget Check
  const law1Chrome = input.spacingReport?.laws.law1.metrics.chromeRatio;
  const observedChrome =
    typeof law1Chrome === 'number' ? law1Chrome : match.extractedChromeRatio;
  const maxAllowedChrome = Math.min(0.45, consensus.medianChromeBudgetRatio + 0.12);

  if (observedChrome > maxAllowedChrome || observedChrome > 0.42) {
    const obsPct = Math.round(observedChrome * 100);
    const medPct = Math.round(consensus.medianChromeBudgetRatio * 100);
    findings.push({
      code: 'JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE',
      severity: observedChrome > 0.5 ? 'critical' : 'major',
      title: 'Fixed chrome budget starves primary working stage',
      message: `${consensus.archetypeName} champions (${championSummary}) maintain a median chrome budget of ${medPct}% (${Math.round(consensus.medianCanvasRatio * 100)}% stage), while this frame dedicates ${obsPct}% to chrome.`,
      consensusPct: Math.round(consensus.medianCanvasRatio * 100),
      championExamples: championNames,
      expected: `<= ${Math.round(maxAllowedChrome * 100)}% chrome`,
      observed: `${obsPct}% chrome`,
    });
    recommendations.push(
      `Trim or make side/bottom toolbars collapsible to bring chrome from ${obsPct}% down toward the ${medPct}% ${consensus.archetypeName} benchmark.`,
    );
  }

  // 3. Inspector Side Inversion Check
  const observedInspSide = inferObservedInspectorSide(
    input.declaredInspectorSide,
    match.detectedPanelRoles,
  );
  if (
    observedInspSide !== null &&
    consensus.dominantInspectorSide !== 'none' &&
    consensus.dominantInspectorSidePct >= 50
  ) {
    const invertedHorizontal =
      (consensus.dominantInspectorSide === 'right' && observedInspSide === 'left') ||
      (consensus.dominantInspectorSide === 'left' && observedInspSide === 'right');
    const missingExpectedInspector =
      observedInspSide === 'none' && consensus.dominantInspectorSidePct >= 75;

    if (invertedHorizontal || missingExpectedInspector) {
      findings.push({
        code: 'JAKOB_INSPECTOR_SIDE_INVERTED',
        severity: 'major',
        title: 'Contextual inspector violates archetype handedness',
        message: `In ${consensus.dominantInspectorSidePct}% of ${consensus.archetypeName} apps (${championSummary}), the contextual inspector docks on the "${consensus.dominantInspectorSide}" side (median ${consensus.medianInspectorWidthPx}px), but observed side is "${observedInspSide}".`,
        consensusPct: consensus.dominantInspectorSidePct,
        championExamples: championNames,
        expected: `${consensus.dominantInspectorSide} (${consensus.medianInspectorWidthPx}px)`,
        observed: observedInspSide,
      });
      recommendations.push(
        `Dock the contextual inspector on the "${consensus.dominantInspectorSide}" edge (~${consensus.medianInspectorWidthPx}px) with a single-key collapse toggle.`,
      );
    }
  }

  // 4. Windows DPI Drawer Starvation Check
  const dpiPct =
    input.windowsDpiScalePercent ?? input.spacingReport?.dpiScalePercent ?? 100;
  const inspectorWidth = input.declaredInspectorWidthPx ?? 0;
  const hasLaw4Crowding =
    input.spacingReport?.violations.some(
      (v) => v.code === 'LAW4_CROWDING_OVERLAP' || v.code === 'LAW1_CHROME_OVER_BUDGET',
    ) ?? false;

  if (
    (dpiPct >= 125 && (observedChrome > 0.40 || inspectorWidth > 340 || hasLaw4Crowding)) ||
    (dims.width <= 1280 && observedChrome > 0.42)
  ) {
    findings.push({
      code: 'JAKOB_WINDOWS_DPI_DRAWER_STARVATION',
      severity: dpiPct >= 150 ? 'critical' : 'major',
      title: 'Windows 125%/150% DPI drawer starvation on working stage',
      message: `At ${dpiPct}% scaling (${dims.width}x${dims.height}), fixed chrome (${Math.round(observedChrome * 100)}%) or inspector width (${inspectorWidth}px) starves the central canvas. ${consensus.windowsDpiConsensusNote}`,
      consensusPct: 100,
      championExamples: championNames,
      expected: 'Collapsible drawers preserving >=60% working stage at 125%/150% DPI',
      observed: `${Math.round(observedChrome * 100)}% chrome @ ${dpiPct}% DPI`,
    });
    recommendations.push(consensus.windowsDpiConsensusNote);
  }

  // 5. Quick Command Palette Missing Check
  if (input.hasQuickSearch === false && consensus.commandSearchAdoptionPct >= 65) {
    findings.push({
      code: 'JAKOB_QUICK_COMMAND_MISSING',
      severity: 'minor',
      title: 'Missing expected keyboard command / quick search palette',
      message: `${consensus.commandSearchAdoptionPct}% of ${consensus.archetypeName} leaders (${championSummary}) expose an instant command/search shortcut (${consensus.commonShortcuts.join(', ')}).`,
      consensusPct: consensus.commandSearchAdoptionPct,
      championExamples: championNames,
      expected: `Command/Search shortcut (${consensus.commonShortcuts[0] ?? 'Ctrl+K'})`,
      observed: 'No quick command palette detected',
    });
    recommendations.push(
      `Add a keyboard-invoked command/search palette (${consensus.commonShortcuts[0] ?? 'Ctrl+K'}) modeled after ${championNames[0] ?? consensus.archetypeName}.`,
    );
  }

  // 6. Anti-Pattern Warnings (explicitly reported or derived from Stage 3/4 signals)
  const antiPatternSignals: string[] = [...(input.detectedAntiPatterns ?? [])];
  if (input.buttonFindability?.flags.includes('SIBLING_HERD_CAMOUFLAGE')) {
    antiPatternSignals.push('Primary CTA camouflaged inside identical sibling button herd');
  }
  if (input.spacingReport?.violations.some((v) => v.code === 'LAW6_FLOATING_EDGE_CLIPPED')) {
    antiPatternSignals.push('Floating/clipped overlay pattern obscuring primary stage');
  }
  if (
    input.squintResult &&
    input.declaredCtaBox &&
    input.squintResult.peaks.length > 0 &&
    !input.squintResult.peaks.some((p) => {
      const b = input.declaredCtaBox!;
      return (
        p.x >= b.x - 24 &&
        p.x <= b.x + b.width + 24 &&
        p.y >= b.y - 24 &&
        p.y <= b.y + b.height + 24
      );
    })
  ) {
    antiPatternSignals.push('Primary CTA failed first-visit biological squint saliency check');
  }

  if (antiPatternSignals.length > 0) {
    const sampleAvoid = consensus.antiPatterns[0] ?? 'Undisciplined floating chrome';
    findings.push({
      code: 'JAKOB_ANTI_PATTERN_WARNING',
      severity: 'major',
      title: 'Archetype anti-pattern detected',
      message: `Detected ${antiPatternSignals.join('; ')}. ${consensus.archetypeName} champions (${championSummary}) explicitly avoid: "${sampleAvoid}".`,
      consensusPct: 90,
      championExamples: championNames,
      expected: `Avoid: ${sampleAvoid}`,
      observed: antiPatternSignals.join('; '),
    });
    recommendations.push(`Resolve anti-pattern: ${antiPatternSignals[0]}.`);
  }

  const penaltyBySeverity = { critical: 24, major: 15, minor: 8 } as const;
  const totalPenalty = findings.reduce((acc, f) => acc + penaltyBySeverity[f.severity], 0);
  const muscleMemoryScore = Math.max(0, Math.min(100, 100 - totalPenalty));
  const passed = findings.length === 0;

  const topChampions = bestArch.topChampions;
  const wireframesRoot = resolveWireframesRoot();
  const leadChampionId = topChampions[0]?.id ?? consensus.topChampions[0]?.id ?? 'linear';
  const championWireframeSvgPath = path.join(wireframesRoot, `${leadChampionId}.svg`);
  const archetypeWireframeSvgPath = path.join(
    wireframesRoot,
    'archetypes',
    `${consensus.archetypeId}.svg`,
  );

  if (recommendations.length === 0 && topChampions[0]) {
    recommendations.push(
      `Aligned with ${consensus.archetypeName} consensus (${championSummary}). Preserve ${topChampions[0].copyThis[0] ?? 'current chrome/canvas balance'}.`,
    );
  }

  const summary = passed
    ? `JAKOB PASS (${muscleMemoryScore}/100): Matches "${consensus.archetypeName}" consensus (${championSummary}) with 0 muscle-memory breaks.`
    : `JAKOB FAIL (${muscleMemoryScore}/100): ${findings.length} muscle-memory break(s) against "${consensus.archetypeName}" (${championSummary}) [${findings.map((f) => f.code).join(', ')}].`;

  return {
    matchedArchetype: bestArch,
    consensus,
    muscleMemoryScore,
    passed,
    topChampions,
    championWireframeSvgPath,
    archetypeWireframeSvgPath,
    brokenExpectations: findings,
    recommendations,
    summary,
  };
}
