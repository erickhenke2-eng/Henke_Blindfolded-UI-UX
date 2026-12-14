import type {
  AnatomicalZone,
  AppAnatomicalBlueprint,
  ArchetypeConsensus,
  CtaAccentRole,
  NormalizedRect,
} from './types.js';

const VIEW_W = 960;
const VIEW_H = 540;
const STAGE_TOP = 34;
const FOOTER_H = 26;
const STAGE_H = VIEW_H - STAGE_TOP - FOOTER_H;

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function trunc(value: string, maxLen: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function toStageCoords(rect: NormalizedRect): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const x = Math.round(rect.x * VIEW_W);
  const y = Math.round(STAGE_TOP + rect.y * STAGE_H);
  const w = Math.max(8, Math.round(rect.w * VIEW_W));
  const h = Math.max(8, Math.round(rect.h * STAGE_H));
  return { x, y, w, h };
}

function zoneColors(role: AnatomicalZone['role']): {
  fill: string;
  stroke: string;
  text: string;
  dash: string;
} {
  switch (role) {
    case 'primary-stage':
    case 'hero-stage':
    case 'reading-corridor':
      return {
        fill: '#0f1726',
        stroke: '#38bdf8',
        text: '#7dd3fc',
        dash: ' stroke-dasharray="4 3"',
      };
    case 'right-inspector':
    case 'left-rail':
      return { fill: '#151d2e', stroke: '#3b4c6b', text: '#cbd5e1', dash: '' };
    case 'top-bar':
    case 'bottom-dock':
      return { fill: '#182235', stroke: '#475569', text: '#e2e8f0', dash: '' };
    case 'floating-palette':
      return {
        fill: '#1e293b',
        stroke: '#a78bfa',
        text: '#ddd6fe',
        dash: ' stroke-dasharray="3 2"',
      };
    default:
      return { fill: '#131b2b', stroke: '#334155', text: '#94a3b8', dash: '' };
  }
}

function ctaColor(role: CtaAccentRole): { fill: string; stroke: string; text: string } {
  switch (role) {
    case 'record-danger':
      return { fill: '#7f1d1d', stroke: '#ef4444', text: '#fecaca' };
    case 'high-contrast-neutral':
      return { fill: '#f8fafc', stroke: '#e2e8f0', text: '#0f172a' };
    case 'status-action':
      return { fill: '#064e3b', stroke: '#10b981', text: '#a7f3d0' };
    default:
      return { fill: '#1e3a8a', stroke: '#60a5fa', text: '#dbeafe' };
  }
}

function renderZoneElement(zone: AnatomicalZone): string {
  const { x, y, w, h } = toStageCoords(zone.rect);
  const c = zoneColors(zone.role);
  const label = esc(trunc(zone.label, Math.max(8, Math.floor(w / 7))));
  const showSize = w >= 92 && h >= 28;
  const dim = `${zone.typicalPx.width}x${zone.typicalPx.height}`;
  const dpiTag = zone.collapsibleAtWindowsDpi ? ' [DPI-collapse]' : '';
  return [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.2"${c.dash}/>`,
    `<text x="${x + 6}" y="${y + 15}" font-size="10" font-weight="600" fill="${c.text}">${label}</text>`,
    showSize
      ? `<text x="${x + 6}" y="${y + 27}" font-size="9" fill="#64748b">${esc(dim + dpiTag)}</text>`
      : '',
  ].join('');
}

/**
 * Generates a compact (< 3.5 KB), dark-mode architectural SVG wireframe (viewBox 0 0 960 540)
 * from any AppAnatomicalBlueprint.
 */
export function generateBlueprintWireframeSvg(bp: AppAnatomicalBlueprint): string {
  const chromePct = Math.round(bp.chromeBudgetRatio * 100);
  const canvasPct = Math.round(bp.canvasRatio * 100);
  const ctaBox = toStageCoords(bp.primaryCta.rect);
  const ctaCol = ctaColor(bp.primaryCta.accentRole);

  const inspBadge = bp.inspector.present
    ? `INSP:${bp.inspector.side.toUpperCase()} ${bp.inspector.widthPx}px`
    : 'INSP:NONE';
  const cmdBadge = bp.commandSearch.present
    ? `CMD:${trunc(bp.commandSearch.shortcut, 14)}`
    : 'CMD:NONE';
  const headerTitle = `${bp.name} (${bp.archetypeId})`;
  const dpiFooter = `125%: ${trunc(bp.windowsDpiAdaptations.scale125Note, 58)} | 150%: ${trunc(bp.windowsDpiAdaptations.scale150Note, 52)}`;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" width="${VIEW_W}" height="${VIEW_H}">`,
    `<rect width="${VIEW_W}" height="${VIEW_H}" fill="#0b0f17"/>`,
    `<g font-family="ui-monospace,SFMono-Regular,Consolas,monospace">`,
    `<rect x="0" y="0" width="${VIEW_W}" height="${STAGE_TOP}" fill="#0f1624" stroke="#1e293b"/>`,
    `<text x="12" y="21" font-size="12" font-weight="700" fill="#f1f5f9">${esc(trunc(headerTitle, 44))}</text>`,
    `<rect x="442" y="7" width="164" height="20" rx="3" fill="#172554" stroke="#3b82f6"/>`,
    `<text x="450" y="21" font-size="10" fill="#bfdbfe">CHROME ${chromePct}% | STAGE ${canvasPct}%</text>`,
    `<rect x="614" y="7" width="166" height="20" rx="3" fill="#1e293b" stroke="#475569"/>`,
    `<text x="622" y="21" font-size="10" fill="#cbd5e1">${esc(inspBadge)}</text>`,
    `<rect x="788" y="7" width="160" height="20" rx="3" fill="#2e1065" stroke="#8b5cf6"/>`,
    `<text x="796" y="21" font-size="10" fill="#ddd6fe">${esc(cmdBadge)}</text>`,
    ...bp.zones.map(renderZoneElement),
    `<rect x="${ctaBox.x}" y="${ctaBox.y}" width="${ctaBox.w}" height="${ctaBox.h}" rx="4" fill="${ctaCol.fill}" stroke="${ctaCol.stroke}" stroke-width="1.8"/>`,
    `<text x="${ctaBox.x + 5}" y="${ctaBox.y + Math.min(ctaBox.h - 4, 15)}" font-size="10" font-weight="700" fill="${ctaCol.text}">CTA: ${esc(trunc(bp.primaryCta.label, 14))}</text>`,
    `<rect x="0" y="${VIEW_H - FOOTER_H}" width="${VIEW_W}" height="${FOOTER_H}" fill="#0f1624" stroke="#1e293b"/>`,
    `<text x="12" y="${VIEW_H - 9}" font-size="10" fill="#94a3b8">${esc(dpiFooter)}</text>`,
    `</g></svg>`,
  ];

  return parts.join('\n');
}

/**
 * Generates an archetype consensus architectural SVG wireframe (< 3.5 KB).
 */
export function generateArchetypeConsensusSvg(consensus: ArchetypeConsensus): string {
  const chromePct = Math.round(consensus.medianChromeBudgetRatio * 100);
  const canvasPct = Math.round(consensus.medianCanvasRatio * 100);
  const ctaCol = ctaColor('primary-accent');
  const champions = consensus.topChampions
    .slice(0, 3)
    .map((c) => c.name)
    .join(', ');

  // Place consensus CTA marker inside the dominant quadrant
  const ctaRectByQuadrant: Record<string, NormalizedRect> = {
    'top-bar': { x: 0.84, y: 0.015, w: 0.145, h: 0.05 },
    'left-rail': { x: 0.015, y: 0.12, w: 0.14, h: 0.055 },
    'center-stage': { x: 0.41, y: 0.44, w: 0.18, h: 0.07 },
    'right-inspector': { x: 0.81, y: 0.12, w: 0.17, h: 0.055 },
    'bottom-dock': { x: 0.82, y: 0.89, w: 0.16, h: 0.055 },
  };
  const ctaBox = toStageCoords(
    ctaRectByQuadrant[consensus.dominantCtaQuadrant] ?? {
      x: 0.84,
      y: 0.015,
      w: 0.145,
      h: 0.05,
    },
  );

  const inspBadge = `INSP:${consensus.dominantInspectorSide.toUpperCase()} (${consensus.dominantInspectorSidePct}%)`;
  const ctaBadge = `CTA:${consensus.dominantCtaQuadrant} (${consensus.dominantCtaQuadrantPct}%)`;
  const headerTitle = `ARCHETYPE: ${consensus.archetypeName} (n=${consensus.appCount})`;
  const footer = `Champions: ${trunc(champions, 46)} | DPI: ${trunc(consensus.windowsDpiConsensusNote, 62)}`;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" width="${VIEW_W}" height="${VIEW_H}">`,
    `<rect width="${VIEW_W}" height="${VIEW_H}" fill="#0b0f17"/>`,
    `<g font-family="ui-monospace,SFMono-Regular,Consolas,monospace">`,
    `<rect x="0" y="0" width="${VIEW_W}" height="${STAGE_TOP}" fill="#0f1624" stroke="#1e293b"/>`,
    `<text x="12" y="21" font-size="12" font-weight="700" fill="#f8fafc">${esc(trunc(headerTitle, 44))}</text>`,
    `<rect x="430" y="7" width="166" height="20" rx="3" fill="#172554" stroke="#3b82f6"/>`,
    `<text x="438" y="21" font-size="10" fill="#bfdbfe">CHROME ${chromePct}% | STAGE ${canvasPct}%</text>`,
    `<rect x="604" y="7" width="168" height="20" rx="3" fill="#1e293b" stroke="#475569"/>`,
    `<text x="612" y="21" font-size="10" fill="#cbd5e1">${esc(inspBadge)}</text>`,
    `<rect x="780" y="7" width="168" height="20" rx="3" fill="#2e1065" stroke="#8b5cf6"/>`,
    `<text x="788" y="21" font-size="10" fill="#ddd6fe">${esc(ctaBadge)}</text>`,
    ...consensus.consensusZones.map(renderZoneElement),
    `<rect x="${ctaBox.x}" y="${ctaBox.y}" width="${ctaBox.w}" height="${ctaBox.h}" rx="4" fill="${ctaCol.fill}" stroke="${ctaCol.stroke}" stroke-width="1.8"/>`,
    `<text x="${ctaBox.x + 6}" y="${ctaBox.y + 15}" font-size="10" font-weight="700" fill="${ctaCol.text}">CONSENSUS CTA</text>`,
    `<rect x="0" y="${VIEW_H - FOOTER_H}" width="${VIEW_W}" height="${FOOTER_H}" fill="#0f1624" stroke="#1e293b"/>`,
    `<text x="12" y="${VIEW_H - 9}" font-size="10" fill="#94a3b8">${esc(footer)}</text>`,
    `</g></svg>`,
  ];

  return parts.join('\n');
}
