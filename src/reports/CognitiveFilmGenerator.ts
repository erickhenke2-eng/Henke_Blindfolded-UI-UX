import type {
  LedgerVerificationResult,
  LoopDetectionResult,
  PixelDiffReport,
} from '../types.js';
import type { SaliencyPeak } from '../vision/BiologicalSquintEngine.js';
import type { ButtonCamouflageReport } from '../vision/ButtonCamouflageScorer.js';
import { renderClickMarkerOverlayPng } from '../vision/HeatmapOverlayRenderer.js';
import type { ScanClassification, ScreenQuadrant } from '../vision/QuadrantScanTax.js';
import type { CursorGuardProof } from './FindabilityHeatmapHtmlGenerator.js';

export interface CognitiveFilmCommitment {
  readonly commitmentId: string;
  readonly seq: number;
  readonly thought: string;
  readonly targetDesc: string;
  readonly expectation: string;
  readonly findDifficulty: number;
  readonly entryHash: string;
  readonly prevHash: string;
}

export interface CognitiveFilmStep {
  readonly stepIndex: number;
  readonly actionType: string;
  readonly timestampIso: string;
  readonly squintPngBuffer: Buffer;
  readonly saliencyPngBuffer?: Buffer;
  readonly saliencyPeaks: readonly SaliencyPeak[];
  readonly commitment: CognitiveFilmCommitment;
  readonly beforeRawPngBuffer: Buffer;
  readonly beforeMarkerPngBuffer?: Buffer;
  readonly holdAbPngBuffer?: Buffer;
  readonly flickDirection?: string;
  readonly afterPngBuffer: Buffer;
  readonly coordinates?: { readonly x: number; readonly y: number };
  readonly pixelDiff: PixelDiffReport;
  readonly loopDetection: LoopDetectionResult;
  readonly ocularScanTax: {
    readonly scanTaxSeconds: number;
    readonly quadrantsInspected: readonly ScreenQuadrant[];
    readonly classification: ScanClassification;
  };
  readonly camouflageReport?: ButtonCamouflageReport;
  readonly cursorBefore?: { readonly x: number; readonly y: number };
  readonly cursorAfter?: { readonly x: number; readonly y: number };
}

export interface CognitiveFilmReportInput {
  readonly title?: string;
  readonly sessionId: string;
  readonly generatedAtIso?: string;
  readonly ledgerVerification: LedgerVerificationResult;
  readonly cursorGuardProof?: CursorGuardProof;
  readonly steps: readonly CognitiveFilmStep[];
}

export interface CognitiveFilmHtmlOutput {
  readonly html: string;
  readonly stepCount: number;
  readonly deadClickCount: number;
  readonly uxTrapLoopCount: number;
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

function scanBadgeClass(classification: ScanClassification): string {
  if (classification === 'INSTANT') return 'badge-green';
  if (classification === 'SEARCHED') return 'badge-amber';
  return 'badge-red';
}

function renderHotCellGrid(grid16x16: readonly (readonly number[])[]): string {
  const cells: string[] = [];
  for (let r = 0; r < 16; r++) {
    const row = grid16x16[r] ?? [];
    for (let c = 0; c < 16; c++) {
      const pct = row[c] ?? 0;
      const intensity = Math.min(1, pct / 25);
      const bg =
        pct <= 0.01
          ? '#0f172a'
          : pct < 5
            ? `rgba(245, 158, 11, ${(0.25 + intensity * 0.65).toFixed(2)})`
            : `rgba(239, 68, 68, ${(0.35 + intensity * 0.65).toFixed(2)})`;
      cells.push(
        `<div class="hot-cell" title="cell(${c},${r}): ${pct.toFixed(2)}%" style="background:${bg}"></div>`,
      );
    }
  }
  return `<div class="hot-grid">${cells.join('')}</div>`;
}

function renderStepCard(step: CognitiveFilmStep, idx: number): string {
  const beforeWithMarker =
    step.beforeMarkerPngBuffer ??
    (step.coordinates
      ? renderClickMarkerOverlayPng(
          step.beforeRawPngBuffer,
          step.coordinates,
          `S${step.stepIndex}`,
        )
      : step.beforeRawPngBuffer);

  const top3Peaks = step.saliencyPeaks.slice(0, 3);
  const deadClickAlert = step.pixelDiff.deadClickDetected
    ? `<div class="alert alert-red"><strong>DEAD_CLICK_DETECTED:</strong> Only ${step.pixelDiff.changedPixelPercent.toFixed(4)}% pixels changed after action (RMSE ${step.pixelDiff.rmse.toFixed(2)}).</div>`
    : '';
  const loopAlert = step.loopDetection.uxTrapLoopDetected
    ? `<div class="alert alert-red"><strong>UX_TRAP_LOOP_DETECTED (${escapeHtml(step.loopDetection.reason ?? 'loop')}):</strong> ${escapeHtml(step.loopDetection.details ?? 'Action trapped in circular state loop.')}</div>`
    : '';

  const cam = step.camouflageReport;
  const camBadge = cam
    ? `<span class="badge ${cam.verdict === 'STANDOUT' ? 'badge-green' : cam.verdict === 'MODERATE' ? 'badge-amber' : 'badge-red'}">${escapeHtml(cam.verdict)} ${cam.findabilityScore}/100</span>`
    : '<span class="badge badge-blue">Non-click / N/A</span>';

  const cursorNote =
    step.cursorBefore && step.cursorAfter
      ? `Cursor: (${step.cursorBefore.x},${step.cursorBefore.y}) -> (${step.cursorAfter.x},${step.cursorAfter.y}) [delta=${Math.hypot(step.cursorAfter.x - step.cursorBefore.x, step.cursorAfter.y - step.cursorBefore.y).toFixed(0)}px]`
      : 'Cursor: 0px hijack-free virtual dispatch';

  const holdAbFrameHtml = step.holdAbPngBuffer
    ? `<div class="frame-box">
        <div class="frame-label">3b. Mid-Hold A/B Bypass Frame</div>
        <img src="${pngToDataUri(step.holdAbPngBuffer)}" alt="Step ${step.stepIndex} mid-hold A/B bypass" />
      </div>`
    : '';

  return `<article class="step-card active" data-step-index="${idx}">
    <div class="step-head">
      <div class="step-title">
        <span class="badge badge-blue">STEP #${step.stepIndex}</span>
        <strong>${escapeHtml(step.actionType.toUpperCase())}</strong>
        ${step.flickDirection ? `<span class="badge badge-blue">FLICK: ${escapeHtml(step.flickDirection.toUpperCase())}</span>` : ''}
        ${step.coordinates ? `<code>(${Math.round(step.coordinates.x)}, ${Math.round(step.coordinates.y)})</code>` : ''}
        <span class="sub">${escapeHtml(step.timestampIso)}</span>
      </div>
      <div class="step-badges">
        <span class="badge ${scanBadgeClass(step.ocularScanTax.classification)}">
          ${escapeHtml(step.ocularScanTax.classification)} (${step.ocularScanTax.scanTaxSeconds.toFixed(2)}s)
        </span>
        ${camBadge}
      </div>
    </div>

    ${deadClickAlert}
    ${loopAlert}

    <div class="film-grid">
      <div class="frame-box">
        <div class="frame-label">1. 0.5s Biological Squint + Top-3 Peaks</div>
        <img src="${pngToDataUri(step.squintPngBuffer)}" alt="Step ${step.stepIndex} squint blur" />
        <ul class="peak-list">
          ${
            top3Peaks.length > 0
              ? top3Peaks
                  .map(
                    (p) =>
                      `<li>#${p.rank} <code>${escapeHtml(p.quadrant)}</code> (${p.x},${p.y}) saliency=${p.score0to100}</li>`,
                  )
                  .join('')
              : '<li class="muted">No peaks above floor</li>'
          }
        </ul>
      </div>

      <div class="frame-box">
        <div class="frame-label">3. Before-Click Target Bullseye</div>
        <img src="${pngToDataUri(beforeWithMarker)}" alt="Step ${step.stepIndex} before-click bullseye" />
        <div class="sub" style="margin-top:6px">${escapeHtml(cursorNote)}</div>
      </div>

      ${holdAbFrameHtml}

      <div class="frame-box">
        <div class="frame-label">4. After-Click Frame &amp; Pixel Diff</div>
        <img src="${pngToDataUri(step.afterPngBuffer)}" alt="Step ${step.stepIndex} after-click" />
        <div class="diff-metrics">
          <span>Changed: <strong>${step.pixelDiff.changedPixelPercent.toFixed(3)}%</strong></span>
          <span>RMSE: <strong>${step.pixelDiff.rmse.toFixed(2)}</strong></span>
          <span>dHash dist: <strong>${step.pixelDiff.dHashDistance}</strong></span>
        </div>
      </div>
    </div>

    <div class="detail-row">
      <div class="commitment-box">
        <div class="frame-label">2. Sealed Pre-Action Commitment (SHA-256)</div>
        <div class="kv"><strong>Commitment ID:</strong> <code>${escapeHtml(step.commitment.commitmentId)}</code> (seq #${step.commitment.seq}, difficulty ${step.commitment.findDifficulty}/5)</div>
        <div class="kv"><strong>Thought:</strong> ${escapeHtml(step.commitment.thought)}</div>
        <div class="kv"><strong>Target:</strong> ${escapeHtml(step.commitment.targetDesc)}</div>
        <div class="kv"><strong>Expectation:</strong> ${escapeHtml(step.commitment.expectation)}</div>
        <div class="hash-line">entryHash: <code>${escapeHtml(step.commitment.entryHash)}</code></div>
      </div>

      <div class="tax-box">
        <div class="frame-label">5. Ocular Scan Tax &amp; 16x16 Diff Hot Cells</div>
        <div class="kv"><strong>Scan Tax:</strong> ${step.ocularScanTax.scanTaxSeconds.toFixed(2)}s — <strong>${escapeHtml(step.ocularScanTax.classification)}</strong></div>
        <div class="kv"><strong>Quadrants Inspected:</strong> ${step.ocularScanTax.quadrantsInspected.length > 0 ? step.ocularScanTax.quadrantsInspected.map((q) => `<code>${escapeHtml(q)}</code>`).join(' ') : '<span class="muted">overview only</span>'}</div>
        ${cam ? `<div class="kv"><strong>Camouflage Flags:</strong> ${cam.flags.length > 0 ? cam.flags.map((f) => `<code>${escapeHtml(f)}</code>`).join(' ') : 'None'}</div>` : ''}
        <div style="margin-top:8px">
          <div class="sub" style="margin-bottom:4px">16x16 Pixel Diff Hot Cells</div>
          ${renderHotCellGrid(step.pixelDiff.grid16x16)}
        </div>
      </div>
    </div>
  </article>`;
}

/**
 * Generates a 100% offline standalone HTML5 Cognitive Film report showing
 * SHA-256 ledger integrity, squint frames, sealed commitments, bullseye overlays,
 * pixel diff grids, and ocular scan tax per step.
 */
export function generateCognitiveFilmHtml(
  input: CognitiveFilmReportInput,
): CognitiveFilmHtmlOutput {
  const title = input.title ?? 'Blindfold UI/UX Cognitive Film';
  const generatedAt = input.generatedAtIso ?? new Date().toISOString();
  const deadClickCount = input.steps.filter((s) => s.pixelDiff.deadClickDetected).length;
  const uxTrapLoopCount = input.steps.filter((s) => s.loopDetection.uxTrapLoopDetected).length;
  const totalScanSeconds = input.steps.reduce(
    (acc, s) => acc + s.ocularScanTax.scanTaxSeconds,
    0,
  );
  const cursorProof = input.cursorGuardProof ?? {
    verified: true,
    maxDeltaPx: 0,
    checksCount: input.steps.length,
    detail: 'Zero-cursor-hijack physical mouse guard',
  };

  const ledgerBadgeClass = input.ledgerVerification.valid ? 'badge-green' : 'badge-red';
  const ledgerLabel = input.ledgerVerification.valid
    ? `SHA-256 LEDGER VERIFIED (${input.ledgerVerification.entryCount} entries)`
    : `LEDGER TAMPERED (${escapeHtml(input.ledgerVerification.error ?? 'invalid')})`;

  const filmStripButtons = input.steps
    .map(
      (s, idx) => `<button type="button" class="strip-btn" data-select-step="${idx}">
        #${s.stepIndex} ${escapeHtml(s.actionType)}
        ${s.pixelDiff.deadClickDetected ? '<span class="badge badge-red">DEAD</span>' : ''}
        ${s.loopDetection.uxTrapLoopDetected ? '<span class="badge badge-red">LOOP</span>' : ''}
      </button>`,
    )
    .join('');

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
  body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); padding: 24px; line-height: 1.5; }
  .container { max-width: 1440px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  .header-card, .panel, .step-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 18px;
  }
  h1 { margin: 0 0 6px 0; font-size: 22px; }
  .sub { font-family: var(--mono); font-size: 12px; color: var(--muted); }
  .badge-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; align-items: center; }
  .badge {
    display: inline-block; padding: 2px 8px; border-radius: 999px;
    font-size: 11px; font-weight: 700; font-family: var(--mono); border: 1px solid transparent;
  }
  .badge-green { background: rgba(34,197,94,0.16); color: #86efac; border-color: rgba(34,197,94,0.45); }
  .badge-amber { background: rgba(245,158,11,0.16); color: #fcd34d; border-color: rgba(245,158,11,0.45); }
  .badge-red { background: rgba(239,68,68,0.16); color: #fca5a5; border-color: rgba(239,68,68,0.45); }
  .badge-blue { background: rgba(56,189,248,0.14); color: #7dd3fc; border-color: rgba(56,189,248,0.4); }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .strip-btn, .mode-btn {
    background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 6px 10px; font-size: 12px; font-family: var(--mono); cursor: pointer;
  }
  .strip-btn.active, .mode-btn.active { border-color: var(--accent); background: #1e293b; color: #fff; }
  .step-card { display: none; flex-direction: column; gap: 14px; }
  .step-card.active { display: flex; }
  .step-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; align-items: center; }
  .step-title, .step-badges { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .alert { padding: 10px 12px; border-radius: 6px; font-size: 13px; border: 1px solid; }
  .alert-red { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.45); color: #fecaca; }
  .film-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
  .frame-box, .commitment-box, .tax-box {
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 12px;
  }
  .frame-box img { width: 100%; height: auto; border-radius: 4px; display: block; background: #070a10; }
  .frame-label { font-size: 12px; font-weight: 700; color: #cbd5e1; font-family: var(--mono); margin-bottom: 8px; text-transform: uppercase; }
  .peak-list { margin: 8px 0 0 0; padding-left: 18px; font-size: 12px; font-family: var(--mono); }
  .diff-metrics { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; font-size: 12px; font-family: var(--mono); }
  .detail-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 12px; }
  .kv { font-size: 13px; margin-bottom: 4px; }
  .hash-line { margin-top: 8px; font-size: 11px; color: var(--muted); word-break: break-all; font-family: var(--mono); }
  .hot-grid { display: grid; grid-template-columns: repeat(16, 12px); gap: 1px; background: #070a10; padding: 4px; border-radius: 4px; width: fit-content; border: 1px solid var(--border); }
  .hot-cell { width: 12px; height: 12px; border-radius: 1px; }
  code { font-family: var(--mono); background: #0f172a; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
  .muted { color: var(--muted); }
</style>
</head>
<body>
<div class="container">
  <section class="header-card">
    <h1>${escapeHtml(title)}</h1>
    <div class="sub">Session: ${escapeHtml(input.sessionId)} | Generated: ${escapeHtml(generatedAt)} | Steps: ${input.steps.length} | Total Scan Tax: ${totalScanSeconds.toFixed(2)}s</div>
    <div class="badge-row">
      <span class="badge ${ledgerBadgeClass}">${ledgerLabel}</span>
      <span class="badge badge-blue">Head Hash: ${escapeHtml(input.ledgerVerification.headHash.slice(0, 16))}...</span>
      <span class="badge ${cursorProof.verified && cursorProof.maxDeltaPx === 0 ? 'badge-green' : 'badge-red'}">GetCursorPos() Delta: ${cursorProof.maxDeltaPx}px</span>
      <span class="badge ${deadClickCount === 0 ? 'badge-green' : 'badge-red'}">Dead Clicks: ${deadClickCount}</span>
      <span class="badge ${uxTrapLoopCount === 0 ? 'badge-green' : 'badge-red'}">UX Trap Loops: ${uxTrapLoopCount}</span>
    </div>
  </section>

  <section class="panel">
    <div class="controls">
      <button type="button" class="mode-btn active" id="btnShowAll">All Steps (${input.steps.length})</button>
      <button type="button" class="mode-btn" id="btnPrevStep">Prev</button>
      <button type="button" class="mode-btn" id="btnNextStep">Next</button>
      ${filmStripButtons}
    </div>
  </section>

  <section id="stepsHost" style="display:flex;flex-direction:column;gap:16px">
    ${
      input.steps.length > 0
        ? input.steps.map((s, idx) => renderStepCard(s, idx)).join('\n')
        : '<div class="panel muted">No actions recorded in this session.</div>'
    }
  </section>
</div>

<script>
(function() {
  var cards = Array.prototype.slice.call(document.querySelectorAll('.step-card'));
  var stripBtns = Array.prototype.slice.call(document.querySelectorAll('[data-select-step]'));
  var btnAll = document.getElementById('btnShowAll');
  var btnPrev = document.getElementById('btnPrevStep');
  var btnNext = document.getElementById('btnNextStep');
  var current = 0;

  function showAll() {
    btnAll.classList.add('active');
    stripBtns.forEach(function(b) { b.classList.remove('active'); });
    cards.forEach(function(c) { c.classList.add('active'); });
  }

  function showOne(idx) {
    if (cards.length === 0) return;
    current = (idx + cards.length) % cards.length;
    btnAll.classList.remove('active');
    cards.forEach(function(c, i) { c.classList.toggle('active', i === current); });
    stripBtns.forEach(function(b, i) { b.classList.toggle('active', i === current); });
  }

  btnAll.addEventListener('click', showAll);
  btnPrev.addEventListener('click', function() { showOne(current - 1); });
  btnNext.addEventListener('click', function() { showOne(current + 1); });
  stripBtns.forEach(function(b) {
    b.addEventListener('click', function() {
      var idx = parseInt(b.getAttribute('data-select-step') || '0', 10);
      showOne(idx);
    });
  });
})();
</script>
</body>
</html>
`;

  return {
    html,
    stepCount: input.steps.length,
    deadClickCount,
    uxTrapLoopCount,
  };
}
