#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_CATALOG_BLUEPRINTS,
  APPLE_TACTILE_ARCHETYPES,
  DAW_ANALOG_ARCHETYPES,
  WORKBENCH_ARCHETYPES,
  computeArchetypeConsensus,
  generateArchetypeConsensusSvg,
  generateBlueprintWireframeSvg,
  validateBlueprint,
} from '../dist/bench/index.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const blueprintsRoot = path.join(repoRoot, 'src', 'bench', 'blueprints');
const modeDirs = {
  workbench: path.join(blueprintsRoot, 'workbench'),
  showcase: path.join(blueprintsRoot, 'showcase'),
  'daw-and-analog-hardware': path.join(blueprintsRoot, 'daw-and-analog-hardware'),
  'apple-tactile-popups-and-context': path.join(
    blueprintsRoot,
    'apple-tactile-popups-and-context',
  ),
};
const wireframesDir = path.join(repoRoot, 'src', 'bench', 'wireframes');
const archetypesWireframesDir = path.join(wireframesDir, 'archetypes');

for (const dir of [...Object.values(modeDirs), wireframesDir, archetypesWireframesDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

let totalBytes = 0;
let maxSvgBytes = 0;
const countsByMode = {
  workbench: 0,
  showcase: 0,
  'daw-and-analog-hardware': 0,
  'apple-tactile-popups-and-context': 0,
};

for (const bp of ALL_CATALOG_BLUEPRINTS) {
  validateBlueprint(bp);
  const targetDir = modeDirs[bp.mode];
  if (!targetDir) {
    throw new Error(`Unsupported blueprint mode: ${bp.mode}`);
  }
  const jsonPath = path.join(targetDir, `${bp.id}.json`);
  const jsonText = `${JSON.stringify(bp, null, 2)}\n`;
  fs.writeFileSync(jsonPath, jsonText, 'utf8');
  totalBytes += Buffer.byteLength(jsonText, 'utf8');

  const svgText = generateBlueprintWireframeSvg(bp);
  const svgBytes = Buffer.byteLength(svgText, 'utf8');
  if (svgBytes >= 3584) {
    throw new Error(`SVG for ${bp.id} exceeded 3.5 KB (${svgBytes} bytes)`);
  }
  maxSvgBytes = Math.max(maxSvgBytes, svgBytes);
  fs.writeFileSync(path.join(wireframesDir, `${bp.id}.svg`), svgText, 'utf8');
  totalBytes += svgBytes;

  countsByMode[bp.mode] = (countsByMode[bp.mode] ?? 0) + 1;
}

let archetypeSvgCount = 0;
const consensusArchetypeIds = [
  ...Object.keys(WORKBENCH_ARCHETYPES),
  ...Object.keys(DAW_ANALOG_ARCHETYPES),
  ...Object.keys(APPLE_TACTILE_ARCHETYPES),
];
for (const archetypeId of consensusArchetypeIds) {
  const consensus = computeArchetypeConsensus(archetypeId, ALL_CATALOG_BLUEPRINTS);
  const svgText = generateArchetypeConsensusSvg(consensus);
  const svgBytes = Buffer.byteLength(svgText, 'utf8');
  if (svgBytes >= 3584) {
    throw new Error(`Consensus SVG for ${archetypeId} exceeded 3.5 KB (${svgBytes} bytes)`);
  }
  maxSvgBytes = Math.max(maxSvgBytes, svgBytes);
  fs.writeFileSync(path.join(archetypesWireframesDir, `${archetypeId}.svg`), svgText, 'utf8');
  totalBytes += svgBytes;
  archetypeSvgCount++;
}

if (totalBytes >= 5 * 1024 * 1024) {
  throw new Error(`Total atlas asset size exceeded 5 MB (${totalBytes} bytes)`);
}

const totalApps = Object.values(countsByMode).reduce((a, b) => a + b, 0);
process.stdout.write(
  `Generated atlas assets: workbench=${countsByMode.workbench}, showcase=${countsByMode.showcase}, dawAnalog=${countsByMode['daw-and-analog-hardware']}, appleTactile=${countsByMode['apple-tactile-popups-and-context']}, appSvgs=${totalApps}, archetypeSvgs=${archetypeSvgCount}, maxSvgBytes=${maxSvgBytes}, totalKB=${(totalBytes / 1024).toFixed(1)}\n`,
);
