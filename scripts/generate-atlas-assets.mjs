#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_CATALOG_BLUEPRINTS,
  WORKBENCH_ARCHETYPES,
  computeArchetypeConsensus,
  generateArchetypeConsensusSvg,
  generateBlueprintWireframeSvg,
  validateBlueprint,
} from '../dist/bench/index.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const blueprintsRoot = path.join(repoRoot, 'src', 'bench', 'blueprints');
const workbenchDir = path.join(blueprintsRoot, 'workbench');
const showcaseDir = path.join(blueprintsRoot, 'showcase');
const wireframesDir = path.join(repoRoot, 'src', 'bench', 'wireframes');
const archetypesWireframesDir = path.join(wireframesDir, 'archetypes');

for (const dir of [workbenchDir, showcaseDir, wireframesDir, archetypesWireframesDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

let totalBytes = 0;
let maxSvgBytes = 0;
let workbenchCount = 0;
let showcaseCount = 0;

for (const bp of ALL_CATALOG_BLUEPRINTS) {
  validateBlueprint(bp);
  const targetDir = bp.mode === 'workbench' ? workbenchDir : showcaseDir;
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

  if (bp.mode === 'workbench') workbenchCount++;
  else showcaseCount++;
}

let archetypeSvgCount = 0;
for (const archetypeId of Object.keys(WORKBENCH_ARCHETYPES)) {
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

process.stdout.write(
  `Generated atlas assets: workbench=${workbenchCount}, showcase=${showcaseCount}, appSvgs=${workbenchCount + showcaseCount}, archetypeSvgs=${archetypeSvgCount}, maxSvgBytes=${maxSvgBytes}, totalKB=${(totalBytes / 1024).toFixed(1)}\n`,
);
