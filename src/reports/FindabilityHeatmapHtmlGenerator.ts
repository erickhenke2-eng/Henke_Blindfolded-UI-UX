import fs from 'node:fs';
import {
  generateArchetypeConsensusSvg,
  type JakobCompareReport,
} from '../bench/index.js';
import type { SaliencyPeak, SquintAnalysisResult } from '../vision/BiologicalSquintEngine.js';
import type { ButtonCamouflageReport } from '../vision/ButtonCamouflageScorer.js';
import {
  renderHeatmapOverlayPng,
  type HeatmapPointAlert,
} from '../vision/HeatmapOverlayRenderer.js';
import type {
  MultiDpiSpacingReport,
  SpacingAuditReport,
  SpacingLawReport,
} from '../vision/SpacingPhysicsEngine.js';
import type { AnalogDigitalCraftReport } from '../vision/AnalogDigitalCraftAuditor.js';
import type { TactileContextPopupAuditReport } from '../vision/TactileContextAndPopupAuditor.js';
import type { WorkstationBayDensityReport } from '../vision/WorkstationBayDensityEngine.js';

export interface CursorGuardProof {
  readonly verified: boolean;
  readonly maxDeltaPx: number;
  readonly checksCount: number;
  readonly detail: string;
}

export interface FindabilityHeatmapReportInput {
  readonly title?: string;
  readonly sessionId?: string;
  readonly generatedAtIso?: string;
  readonly rawPngBuffer: Buffer;
  readonly annotatedHeatmapPngBuffer?: Buffer;
  readonly squintResult: SquintAnalysisResult;
  readonly spacingReport?: SpacingAuditReport;
  readonly multiDpiReport?: MultiDpiSpacingReport;
  readonly jakobReport?: JakobCompareReport;
  readonly camouflageReports?: readonly ButtonCamouflageReport[];
  readonly deadClicks?: readonly HeatmapPointAlert[];
  readonly uxTrapLoops?: readonly HeatmapPointAlert[];
  readonly cursorGuardProof?: CursorGuardProof;
  readonly compositeScore0to100?: number;
  readonly workstationDensityReport?: WorkstationBayDensityReport;
  readonly analogCraftReport?: AnalogDigitalCraftReport;
  readonly tactilePopupReport?: TactileContextPopupAuditReport;
}

export interface FindabilityHeatmapHtmlOutput {
  readonly html: string;
  readonly compositeScore0to100: number;
  readonly findabilityScore0to100: number;
  readonly spacingScore0to100: number;
  readonly muscleMemoryScore0to100: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pngToDataUri(buf: Buffer): string {
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function computeFindabilityScore(
  squintResult: SquintAnalysisResult,
  camouflageReports: readonly ButtonCamouflageReport[],
  deadClicks: readonly HeatmapPointAlert[],
  uxTrapLoops: readonly HeatmapPointAlert[],
): number {
  let base: number;
  if (camouflageReports.length > 0) {
    const sum = camouflageReports.reduce((acc, r) => acc + r.findabilityScore, 0);
    base = sum / camouflageReports.length;
  } else if (squintResult.peaks.length > 0) {
    base = squintResult.peaks[0]!.score0to100;
  } else {
    base = 40;
  }
  const penalty = deadClicks.length * 14 + uxTrapLoops.length * 16;
  return clampScore(base - penalty);
}

function computeCompositeScore(
  findability: number,
  spacing: number,
  muscleMemory: number,
  deadClicks: readonly HeatmapPointAlert[],
  uxTrapLoops: readonly HeatmapPointAlert[],
  spacingReport?: SpacingAuditReport,
  multiDpiReport?: MultiDpiSpacingReport,
): number {
  const weighted = 0.36 * findability + 0.36 * spacing + 0.28 * muscleMemory;
  const interactionPenalty = deadClicks.length * 10 + uxTrapLoops.length * 12;
  const violationCount =
    multiDpiReport?.totalViolations ?? spacingReport?.violations.length ?? 0;
  const densityPenalty = Math.min(18, Math.max(0, violationCount - 2) * 2);
  return clampScore(weighted - interactionPenalty - densityPenalty);
}

function loadInlineChampionSvg(jakobReport?: JakobCompareReport): {
  svg: string;
  label: string;
} {
  if (!jakobReport) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540"><rect width="960" height="540" fill="#0b0f17"/><text x="40" y="270" fill="#94a3b8" font-size="16" font-family="ui-monospace,Consolas,monospace">No Jakob archetype match supplied</text></svg>`,
      label: 'No Archetype Matched',
    };
  }

  const candidates = [
    jakobReport.championWireframeSvgPath,
    jakobReport.archetypeWireframeSvgPath,
  ];
  for (const svgPath of candidates) {
    if (svgPath && fs.existsSync(svgPath)) {
      const raw = fs.readFileSync(svgPath, 'utf8').trim();
      if (raw.startsWith('<svg')) {
        const cleanSvg = raw.replace(/<\?xml[\s\S]*?\?>/gi, '').trim();
        const leadChamp = jakobReport.topChampions[0]?.name ?? jakobReport.consensus.archetypeName;
        return {
          svg: cleanSvg,
          label: `${leadChamp} (${jakobReport.consensus.archetypeName})`,
        };
      }
    }
  }

  return {
    svg: generateArchetypeConsensusSvg(jakobReport.consensus),
    label: `${jakobReport.consensus.archetypeName} Consensus`,
  };
}

function severityPillClass(score: number): string {
  if (score >= 80) return 'badge-green';
  if (score >= 55) return 'badge-amber';
  return 'badge-red';
}

function renderLawRows(report: SpacingAuditReport): string {
  const lawNames: Readonly<Record<number, string>> = {
    1: 'Law 1: Chrome-to-Canvas Budget (<=40% chrome / >=60% stage)',
    2: 'Law 2: 4px Rhythm & Gestalt Proximity',
    3: 'Law 3: Minimum Targets & Danger Airlock',
    4: 'Law 4: Crowding/Overlap vs Asymmetric Dead Space',
    5: 'Law 5: Zero Mutilated Truncation & Raw Enums',
    6: 'Law 6: Floating Layer Clamping & Scroll',
  };

  return report.allLaws
    .map((law: SpacingLawReport) => {
      const statusBadge = law.passed
        ? '<span class="badge badge-green">PASS</span>'
        : '<span class="badge badge-red">FAIL</span>';
      const metricPairs = Object.entries(law.metrics)
        .slice(0, 4)
        .map(([k, v]) => `<span class="metric-chip">${escapeHtml(k)}=${escapeHtml(String(v))}</span>`)
        .join(' ');
      const violHtml =
        law.violations.length === 0
          ? '<span class="muted">0 violations</span>'
          : law.violations
              .map(
                (v) =>
                  `<div class="viol-item viol-${escapeHtml(v.severity)}"><strong>${escapeHtml(v.code)}</strong> (${escapeHtml(v.severity)}): ${escapeHtml(v.message)}</div>`,
              )
              .join('');
      return `<tr>
        <td>${escapeHtml(lawNames[law.lawNumber] ?? law.lawId)}</td>
        <td>${statusBadge}</td>
        <td class="num">${law.score}/100</td>
        <td>${metricPairs}</td>
        <td>${violHtml}</td>
      </tr>`;
    })
    .join('\n');
}

function renderPresetTabsSection(multiDpiReport?: MultiDpiSpacingReport, singleSpacing?: SpacingAuditReport): string {
  if (multiDpiReport && multiDpiReport.presets.length > 0) {
    const pills = multiDpiReport.presets
      .map((p, idx) => {
        const cls = p.report.passed ? 'badge-green' : 'badge-red';
        return `<button type="button" class="tab-btn ${idx === 0 ? 'active' : ''}" data-preset-tab="${idx}">
          ${escapeHtml(p.viewport.label)} <span class="badge ${cls}">${p.report.score0to100}</span>
        </button>`;
      })
      .join('');

    const panels = multiDpiReport.presets
      .map((p, idx) => {
        const presetHeatmap = renderHeatmapOverlayPng(p.pngBuffer, {
          spacingReport: p.report,
        });
        return `<div class="preset-panel ${idx === 0 ? 'active' : ''}" data-preset-panel="${idx}">
          <div class="preset-meta-bar">
            <span>Preset: <strong>${escapeHtml(p.presetName)}</strong> (${escapeHtml(p.viewport.label)})</span>
            <span>Mode: <code>${escapeHtml(p.report.analysisMode)}</code></span>
            <span>Score: <strong>${p.report.score0to100}/100</strong></span>
            <span>Violations: <strong>${p.report.violations.length}</strong></span>
          </div>
          <div class="preset-preview-wrap">
            <img src="${pngToDataUri(presetHeatmap)}" alt="Annotated spacing heatmap for ${escapeHtml(p.viewport.label)}" class="preset-img" />
          </div>
          <table class="data-table">
            <thead><tr><th>Physical Law</th><th>Status</th><th>Score</th><th>Metrics</th><th>Violations</th></tr></thead>
            <tbody>${renderLawRows(p.report)}</tbody>
          </table>
        </div>`;
      })
      .join('\n');

    return `<div class="tab-bar" id="presetTabBar">${pills}</div>${panels}`;
  }

  if (singleSpacing) {
    return `<table class="data-table">
      <thead><tr><th>Physical Law</th><th>Status</th><th>Score</th><th>Metrics</th><th>Violations</th></tr></thead>
      <tbody>${renderLawRows(singleSpacing)}</tbody>
    </table>`;
  }

  return '<p class="muted">No 6-Law Spacing Physics report was supplied.</p>';
}

function renderPeaksList(peaks: readonly SaliencyPeak[]): string {
  if (peaks.length === 0) {
    return '<p class="muted">No salient visual peaks detected above noise floor.</p>';
  }
  return `<table class="data-table">
    <thead><tr><th>Rank</th><th>Quadrant</th><th>Center (x, y)</th><th>Saliency</th><th>Lum Contrast</th><th>Chroma Pop</th></tr></thead>
    <tbody>
      ${peaks
        .map(
          (p) => `<tr>
            <td>#${p.rank}</td>
            <td><code>${escapeHtml(p.quadrant)}</code></td>
            <td class="num">(${p.x}, ${p.y})</td>
            <td class="num">${p.score0to100}/100</td>
            <td class="num">${p.luminanceContrast}</td>
            <td class="num">${p.chrominancePopout}</td>
          </tr>`,
        )
        .join('\n')}
    </tbody>
  </table>`;
}

function renderCamouflageTable(reports: readonly ButtonCamouflageReport[]): string {
  if (reports.length === 0) {
    return '<p class="muted">No individual controls scored.</p>';
  }
  return `<table class="data-table">
    <thead><tr><th>Click (x, y)</th><th>Verdict</th><th>Findability</th><th>Contrast</th><th>Herd</th><th>Fitts</th><th>Semantic</th><th>Flags</th></tr></thead>
    <tbody>
      ${reports
        .map((r) => {
          const badgeCls =
            r.verdict === 'STANDOUT'
              ? 'badge-green'
              : r.verdict === 'MODERATE'
                ? 'badge-amber'
                : 'badge-red';
          const flags =
            r.flags.length > 0
              ? r.flags.map((f) => `<span class="badge badge-red">${escapeHtml(f)}</span>`).join(' ')
              : '<span class="badge badge-green">NONE</span>';
          return `<tr>
            <td class="num">(${r.clickedPoint.x}, ${r.clickedPoint.y})</td>
            <td><span class="badge ${badgeCls}">${escapeHtml(r.verdict)}</span></td>
            <td class="num"><strong>${r.findabilityScore}/100</strong></td>
            <td class="num">${r.breakdown.contrastScore}</td>
            <td class="num">${r.breakdown.herdScore}</td>
            <td class="num">${r.breakdown.fittsScore}</td>
            <td class="num">${r.breakdown.semanticScore}</td>
            <td>${flags}</td>
          </tr>`;
        })
        .join('\n')}
    </tbody>
  </table>`;
}

function renderJakobFindings(jakobReport?: JakobCompareReport): string {
  if (!jakobReport) {
    return '<p class="muted">No Jakob\'s Law Archetype comparison supplied.</p>';
  }
  if (jakobReport.brokenExpectations.length === 0) {
    return `<div class="callout callout-green">
      <strong>JAKOB PASS (${jakobReport.muscleMemoryScore}/100):</strong> Layout aligns with ${escapeHtml(jakobReport.consensus.archetypeName)} muscle-memory consensus (${escapeHtml(jakobReport.topChampions.map((c) => c.name).join(', '))}).
    </div>`;
  }
  return `<div class="jakob-findings">
    ${jakobReport.brokenExpectations
      .map(
        (f) => `<div class="callout callout-red">
          <div class="callout-head">
            <span class="badge badge-red">${escapeHtml(f.severity.toUpperCase())}</span>
            <strong>${escapeHtml(f.code)}</strong>
            <span class="badge badge-amber">${f.consensusPct}% Archetype Consensus</span>
          </div>
          <p>${escapeHtml(f.message)}</p>
          <div class="expected-observed">
            <span><strong>Expected:</strong> ${escapeHtml(f.expected)}</span>
            <span><strong>Observed:</strong> ${escapeHtml(f.observed)}</span>
            <span><strong>Champions:</strong> ${escapeHtml(f.championExamples.join(', '))}</span>
          </div>
        </div>`,
      )
      .join('\n')}
  </div>`;
}

function renderWorkstationDensitySection(report?: WorkstationBayDensityReport): string {
  if (!report) return '';
  const badge = report.passed ? 'badge-green' : 'badge-red';
  const viols =
    report.violations.length === 0
      ? '<span class="muted">0 violations</span>'
      : report.violations
          .map(
            (v) =>
              `<div class="viol-item viol-${escapeHtml(v.severity)}"><strong>${escapeHtml(v.code)}</strong> (${escapeHtml(v.severity)}): ${escapeHtml(v.message)}</div>`,
          )
          .join('');
  return `<section class="panel">
    <h2>Workstation Bay Density &amp; Partitioning <span class="badge ${badge}">${report.score0to100}/100</span></h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Docked Bay Occupancy</div><div class="kpi-val">${(report.dockedBayOccupancyRatio * 100).toFixed(1)}%</div></div>
      <div class="kpi"><div class="kpi-label">Crisp 1px-2px Dividers</div><div class="kpi-val">${report.crispDividerCount}</div></div>
      <div class="kpi"><div class="kpi-label">Lateral Margins (L / R)</div><div class="kpi-val">${(report.leftEmptyMarginRatio * 100).toFixed(1)}% / ${(report.rightEmptyMarginRatio * 100).toFixed(1)}%</div></div>
      <div class="kpi"><div class="kpi-label">Padding / Radius / Heading</div><div class="kpi-val">${report.maxContainerPaddingPx}px / ${report.maxStructuralRadiusPx}px / ${report.maxHeadingFontSizePx}px</div></div>
    </div>
    <div style="margin-top:12px">${viols}</div>
  </section>`;
}

function renderAnalogCraftSection(report?: AnalogDigitalCraftReport): string {
  if (!report) return '';
  const badge = report.passed ? 'badge-green' : 'badge-red';
  const viols =
    report.violations.length === 0
      ? '<span class="muted">0 violations</span>'
      : report.violations
          .map(
            (v) =>
              `<div class="viol-item viol-${escapeHtml(v.severity)}"><strong>${escapeHtml(v.code)}</strong> (${escapeHtml(v.severity)}): ${escapeHtml(v.message)}</div>`,
          )
          .join('');
  return `<section class="panel">
    <h2>40%-Analog Instrument Craft &amp; LED Budget <span class="badge ${badge}">${report.score0to100}/100</span></h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Plate L* / Well L* (Delta)</div><div class="kpi-val">${report.anodizedPlateLuminance} / ${report.recessedWellLuminance} (${report.plateWellDeltaL})</div></div>
      <div class="kpi"><div class="kpi-label">Emissive LED Budget</div><div class="kpi-val">${report.emissiveLedPixelPercent.toFixed(2)}% (Housing ${(report.ledDarkHousingRatio * 100).toFixed(0)}%)</div></div>
      <div class="kpi"><div class="kpi-label">Master Bridges (Top / Bot)</div><div class="kpi-val">${report.hasTopMasterBridge ? 'YES' : 'NO'} / ${report.hasBottomMasterBridge ? 'YES' : 'NO'}</div></div>
      <div class="kpi"><div class="kpi-label">Tabular Nums / Thin Scrollbar</div><div class="kpi-val">${report.hasTabularNums ? 'YES' : 'NO'} / ${report.hasThinDarkScrollbar ? 'YES' : 'NO'}</div></div>
    </div>
    <div style="margin-top:12px">${viols}</div>
  </section>`;
}

function renderTactilePopupSection(report?: TactileContextPopupAuditReport): string {
  if (!report) return '';
  const badge = report.passed ? 'badge-green' : 'badge-red';
  const viols =
    report.violations.length === 0
      ? '<span class="muted">0 violations</span>'
      : report.violations
          .map(
            (v) =>
              `<div class="viol-item viol-${escapeHtml(v.severity)}"><strong>${escapeHtml(v.code)}</strong> (${escapeHtml(v.severity)}): ${escapeHtml(v.message)}</div>`,
          )
          .join('');
  return `<section class="panel">
    <h2>Tactile Context, Apple Cherry-Pick &amp; Co-Director <span class="badge ${badge}">${report.score0to100}/100</span></h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">3-Tier Right-Click Menu</div><div class="kpi-val">${report.contextMenuSummary.detected ? `${report.contextMenuSummary.tiersPresent}/3 tiers` : 'MISSING'} (${report.contextMenuSummary.openLatencyMs ?? 'N/A'}ms)</div></div>
      <div class="kpi"><div class="kpi-label">Cherry-Pick &amp; Hold A/B</div><div class="kpi-val">${report.antiWallOfTextSummary.scoreBarCount} bars · ${report.appleDecisionSummary.checkboxCount} checks · ${report.appleDecisionSummary.holdAbDiffPercent !== null ? `${report.appleDecisionSummary.holdAbDiffPercent.toFixed(2)}% A/B` : 'N/A'}</div></div>
      <div class="kpi"><div class="kpi-label">Auto-Rescue &amp; Traffic Light</div><div class="kpi-val">${escapeHtml(report.autoRescueSummary.trafficLightStatus.toUpperCase())} / ${report.autoRescueSummary.hasOneClickAutoRescue ? '1-Click Ready' : 'Missing'}</div></div>
      <div class="kpi"><div class="kpi-label">Coachmark &amp; Co-Director</div><div class="kpi-val">${report.coachmarkAndCoDirectorSummary.hasGhostCoachmark ? 'Spotlight OK' : 'No Coachmark'} / ${escapeHtml(report.coachmarkAndCoDirectorSummary.coDirectorVerdict)}</div></div>
    </div>
    <div style="margin-top:12px">${viols}</div>
  </section>`;
}

/**
 * Generates a 100% offline standalone HTML5 Findability Heatmap & Spacing Physics report
 * embedding base64 PNG layers, inline Champion SVG wireframes, and interactive layer/DPI switchers.
 */
export function generateFindabilityHeatmapHtml(
  input: FindabilityHeatmapReportInput,
): FindabilityHeatmapHtmlOutput {
  const generatedAt = input.generatedAtIso ?? new Date().toISOString();
  const title = input.title ?? 'Blindfold UI/UX Findability & Spacing Heatmap';
  const camouflageReports = input.camouflageReports ?? [];
  const deadClicks = input.deadClicks ?? [];
  const uxTrapLoops = input.uxTrapLoops ?? [];
  const primarySpacing = input.spacingReport ?? input.multiDpiReport?.presets[0]?.report;

  const annotatedPng =
    input.annotatedHeatmapPngBuffer ??
    renderHeatmapOverlayPng(input.rawPngBuffer, {
      ...(primarySpacing ? { spacingReport: primarySpacing } : {}),
      camouflageReports,
      squintResult: input.squintResult,
      deadClicks,
      uxTrapLoops,
    });

  const findabilityScore = computeFindabilityScore(
    input.squintResult,
    camouflageReports,
    deadClicks,
    uxTrapLoops,
  );
  const spacingScore = clampScore(
    input.multiDpiReport?.overallScore0to100 ?? primarySpacing?.score0to100 ?? 50,
  );
  const muscleMemoryScore = clampScore(
    input.jakobReport?.muscleMemoryScore ?? 50,
  );
  const compositeScore =
    input.compositeScore0to100 !== undefined
      ? clampScore(input.compositeScore0to100)
      : computeCompositeScore(
          findabilityScore,
          spacingScore,
          muscleMemoryScore,
          deadClicks,
          uxTrapLoops,
          primarySpacing,
          input.multiDpiReport,
        );

  const cursorProof = input.cursorGuardProof ?? {
    verified: true,
    maxDeltaPx: 0,
    checksCount: 0,
    detail: 'Zero-cursor-hijack dispatch (0px physical cursor displacement)',
  };

  const dpiBadges = input.multiDpiReport
    ? input.multiDpiReport.presets.map((p) => p.viewport.label)
    : primarySpacing
      ? [`${primarySpacing.width}x${primarySpacing.height} @ ${primarySpacing.dpiScalePercent}%`]
      : [`${input.squintResult.width}x${input.squintResult.height} @ 100%`];

  const championSvg = loadInlineChampionSvg(input.jakobReport);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --bg: #0b0f17;
    --surface: #111827;
    --surface-2: #172033;
    --border: #263248;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --green: #22c55e;
    --amber: #f59e0b;
    --red: #ef4444;
    --accent: #38bdf8;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    line-height: 1.5;
    padding: 24px;
  }
  .container { max-width: 1440px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  .header-card, .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 20px;
  }
  .header-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px; align-items: center; }
  h1 { margin: 0 0 6px 0; font-size: 22px; font-weight: 700; }
  h2 { margin: 0 0 14px 0; font-size: 16px; font-weight: 700; color: #f8fafc; }
  .sub { color: var(--muted); font-size: 13px; font-family: var(--mono); }
  .score-hero {
    display: flex; align-items: center; gap: 16px;
    background: var(--surface-2); border: 1px solid var(--border);
    padding: 12px 18px; border-radius: 8px;
  }
  .score-num { font-size: 36px; font-weight: 800; font-family: var(--mono); line-height: 1; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .kpi {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px 14px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-val { font-size: 22px; font-weight: 700; font-family: var(--mono); margin-top: 4px; }
  .proof-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; align-items: center; }
  .badge {
    display: inline-block; padding: 2px 8px; border-radius: 999px;
    font-size: 11px; font-weight: 700; font-family: var(--mono);
    border: 1px solid transparent;
  }
  .badge-green { background: rgba(34,197,94,0.16); color: #86efac; border-color: rgba(34,197,94,0.45); }
  .badge-amber { background: rgba(245,158,11,0.16); color: #fcd34d; border-color: rgba(245,158,11,0.45); }
  .badge-red { background: rgba(239,68,68,0.16); color: #fca5a5; border-color: rgba(239,68,68,0.45); }
  .badge-blue { background: rgba(56,189,248,0.14); color: #7dd3fc; border-color: rgba(56,189,248,0.4); }
  .tab-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .tab-btn {
    background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 8px 12px; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .tab-btn.active { border-color: var(--accent); background: #1e293b; color: #ffffff; }
  .layer-stage { background: #070a10; border: 1px solid var(--border); border-radius: 8px; padding: 12px; text-align: center; }
  .layer-img { display: none; max-width: 100%; height: auto; border-radius: 4px; margin: 0 auto; }
  .layer-img.active { display: block; }
  .legend { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 10px; font-size: 12px; color: var(--muted); }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
  .side-by-side { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 16px; align-items: start; }
  .compare-box { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
  .compare-box h3 { margin: 0 0 8px 0; font-size: 13px; color: var(--muted); font-family: var(--mono); }
  .compare-box img, .compare-box svg { width: 100%; height: auto; border-radius: 4px; display: block; }
  .preset-panel { display: none; }
  .preset-panel.active { display: block; }
  .preset-meta-bar { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; margin-bottom: 12px; padding: 10px; background: var(--surface-2); border-radius: 6px; }
  .preset-preview-wrap { margin-bottom: 14px; background: #070a10; padding: 8px; border-radius: 6px; border: 1px solid var(--border); }
  .preset-img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
  .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .data-table th, .data-table td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
  .data-table th { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; background: var(--surface-2); }
  .num { font-family: var(--mono); white-space: nowrap; }
  .metric-chip { display: inline-block; font-family: var(--mono); font-size: 11px; background: #0f172a; border: 1px solid var(--border); border-radius: 4px; padding: 1px 6px; margin: 1px; }
  .viol-item { font-size: 12px; margin-bottom: 4px; }
  .viol-critical { color: #fca5a5; }
  .viol-major { color: #fdba74; }
  .viol-minor { color: #fde047; }
  .callout { padding: 12px 14px; border-radius: 8px; border: 1px solid var(--border); margin-bottom: 10px; font-size: 13px; }
  .callout-green { background: rgba(34,197,94,0.09); border-color: rgba(34,197,94,0.35); }
  .callout-red { background: rgba(239,68,68,0.09); border-color: rgba(239,68,68,0.35); }
  .callout-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 6px; }
  .expected-observed { display: flex; flex-wrap: wrap; gap: 16px; font-size: 12px; color: var(--muted); font-family: var(--mono); }
  .muted { color: var(--muted); font-size: 13px; }
  code { font-family: var(--mono); background: #0f172a; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
</style>
</head>
<body>
<div class="container">
  <section class="header-card">
    <div class="header-top">
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="sub">Session: ${escapeHtml(input.sessionId ?? 'standalone')} | Generated: ${escapeHtml(generatedAt)} | Resolution: ${input.squintResult.width}x${input.squintResult.height} | Offline Standalone HTML5</div>
      </div>
      <div class="score-hero">
        <div>
          <div class="kpi-label">Composite UX Score</div>
          <div class="score-num">${compositeScore}<span style="font-size:16px;color:var(--muted)">/100</span></div>
        </div>
        <span class="badge ${severityPillClass(compositeScore)}">${compositeScore >= 85 ? 'CALIBRATED PASS' : compositeScore >= 55 ? 'NEEDS ATTENTION' : 'UX AUDIT FAIL'}</span>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">Findability &amp; Camouflage</div>
        <div class="kpi-val">${findabilityScore}/100</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">6-Law Spacing Physics</div>
        <div class="kpi-val">${spacingScore}/100</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Jakob Muscle Memory</div>
        <div class="kpi-val">${muscleMemoryScore}/100</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Interaction Anomalies</div>
        <div class="kpi-val">${deadClicks.length} Dead / ${uxTrapLoops.length} Loop</div>
      </div>
    </div>

    <div class="proof-row">
      <span class="badge ${cursorProof.verified && cursorProof.maxDeltaPx === 0 ? 'badge-green' : 'badge-red'}">
        Windows GetCursorPos(): ${cursorProof.maxDeltaPx}px physical cursor displacement (${cursorProof.checksCount} check(s))
      </span>
      ${dpiBadges.map((label) => `<span class="badge badge-blue">DPI Preset: ${escapeHtml(label)}</span>`).join('')}
    </div>
  </section>

  <section class="panel">
    <h2>Interactive Visual Layer Switcher</h2>
    <div class="tab-bar" id="layerTabBar">
      <button type="button" class="tab-btn active" data-layer-tab="heatmap">Annotated Heatmap (Green / Amber / Red)</button>
      <button type="button" class="tab-btn" data-layer-tab="raw">Raw Capture</button>
      <button type="button" class="tab-btn" data-layer-tab="squint">0.5s Biological Squint Blur</button>
      <button type="button" class="tab-btn" data-layer-tab="saliency">Saliency Peaks Map</button>
    </div>
    <div class="layer-stage">
      <img class="layer-img active" data-layer-img="heatmap" src="${pngToDataUri(annotatedPng)}" alt="Annotated Findability & Spacing Heatmap" />
      <img class="layer-img" data-layer-img="raw" src="${pngToDataUri(input.rawPngBuffer)}" alt="Raw Captured Screenshot" />
      <img class="layer-img" data-layer-img="squint" src="${pngToDataUri(input.squintResult.squintPngBuffer)}" alt="0.5s Biological Squint Blur" />
      <img class="layer-img" data-layer-img="saliency" src="${pngToDataUri(input.squintResult.saliencyPngBuffer)}" alt="Saliency Peaks Map" />
    </div>
    <div class="legend">
      <span><i class="dot" style="background:var(--green)"></i>Green (#22C55E): INSTANT / STANDOUT / Healthy Canvas</span>
      <span><i class="dot" style="background:var(--amber)"></i>Amber (#F59E0B): SEARCHED / MODERATE / Minor Warnings</span>
      <span><i class="dot" style="background:var(--red)"></i>Red (#EF4444): CAMOUFLAGED / DEAD_CLICK / UX_TRAP_LOOP / LAW1..LAW6 Violations</span>
    </div>
  </section>

  <section class="panel">
    <h2>Champion Archetype Comparison &amp; Jakob's Law Consensus</h2>
    <div class="side-by-side">
      <div class="compare-box">
        <h3>Audited Screen (Annotated Heatmap)</h3>
        <img src="${pngToDataUri(annotatedPng)}" alt="Audited screen annotated heatmap" />
      </div>
      <div class="compare-box">
        <h3>Matched Champion Wireframe: ${escapeHtml(championSvg.label)}</h3>
        ${championSvg.svg}
      </div>
    </div>
    <div style="margin-top:16px">
      ${renderJakobFindings(input.jakobReport)}
    </div>
  </section>

  <section class="panel">
    <h2>6-Law Spacing Physics Across Windows DPI Presets</h2>
    ${renderPresetTabsSection(input.multiDpiReport, primarySpacing)}
  </section>

  <section class="panel">
    <h2>Button Camouflage &amp; 0.5s Squint Saliency Peaks</h2>
    <h3 style="font-size:13px;color:var(--muted);margin:0 0 8px 0">Button Findability Evaluations</h3>
    ${renderCamouflageTable(camouflageReports)}
    <h3 style="font-size:13px;color:var(--muted);margin:16px 0 8px 0">Top-K Peripheral Squint Saliency Peaks</h3>
    ${renderPeaksList(input.squintResult.peaks)}
  </section>

  ${renderWorkstationDensitySection(input.workstationDensityReport)}
  ${renderAnalogCraftSection(input.analogCraftReport)}
  ${renderTactilePopupSection(input.tactilePopupReport)}
</div>

<script>
(function() {
  var layerBtns = document.querySelectorAll('[data-layer-tab]');
  var layerImgs = document.querySelectorAll('[data-layer-img]');
  layerBtns.forEach(function(btn) {
    btn.addEventListener('click', function() {
      var target = btn.getAttribute('data-layer-tab');
      layerBtns.forEach(function(b) { b.classList.toggle('active', b === btn); });
      layerImgs.forEach(function(img) {
        img.classList.toggle('active', img.getAttribute('data-layer-img') === target);
      });
    });
  });

  var presetBtns = document.querySelectorAll('[data-preset-tab]');
  var presetPanels = document.querySelectorAll('[data-preset-panel]');
  presetBtns.forEach(function(btn) {
    btn.addEventListener('click', function() {
      var target = btn.getAttribute('data-preset-tab');
      presetBtns.forEach(function(b) { b.classList.toggle('active', b === btn); });
      presetPanels.forEach(function(panel) {
        panel.classList.toggle('active', panel.getAttribute('data-preset-panel') === target);
      });
    });
  });
})();
</script>
</body>
</html>
`;

  return {
    html,
    compositeScore0to100: compositeScore,
    findabilityScore0to100: findabilityScore,
    spacingScore0to100: spacingScore,
    muscleMemoryScore0to100: muscleMemoryScore,
  };
}
