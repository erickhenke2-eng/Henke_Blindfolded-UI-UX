export {
  ALL_CATALOG_BLUEPRINTS,
  SHOWCASE_ARCHETYPES,
  SHOWCASE_BLUEPRINTS,
  WORKBENCH_ARCHETYPES,
  WORKBENCH_BLUEPRINTS,
  type ArchetypeMeta,
} from './catalogData.js';

export {
  generateArchetypeConsensusSvg,
  generateBlueprintWireframeSvg,
} from './WireframeSvgGenerator.js';

export {
  computeArchetypeConsensus,
  getAllArchetypeIds,
  getArchetypeConsensus,
  getBlueprintById,
  listBlueprints,
  loadAllBlueprints,
  matchArchetypeFromScreen,
  resolveBenchPackageRoot,
  resolveBlueprintsRoot,
  resolveWireframesRoot,
  validateBlueprint,
} from './ArchetypeMatcher.js';

export { compareAgainstArchetype } from './JakobLawComparator.js';

export {
  collectReferences,
  compileImageToAnatomicalBlueprint,
  type CollectReferencesOptions,
  type CompileBlueprintMeta,
} from './ReferenceCollector.js';

export type {
  AnatomicalZone,
  AnatomicalZoneRole,
  AppAnatomicalBlueprint,
  AppDensityMode,
  AppMode,
  ArchetypeConsensus,
  ArchetypeId,
  ArchetypeMatchCandidate,
  CollectedShotRecord,
  CollectedTargetManifest,
  CtaAccentRole,
  InspectorSide,
  InspectorSpec,
  JakobCompareInput,
  JakobCompareReport,
  JakobLawFinding,
  JakobViolationCode,
  JakobViolationSeverity,
  NormalizedRect,
  PrimaryCtaSpec,
  ReferenceCollectionManifest,
  ScreenMatchResult,
  ShowcaseArchetypeId,
  WindowsDpiAdaptations,
  WorkbenchArchetypeId,
  CommandSearchSpec,
} from './types.js';
