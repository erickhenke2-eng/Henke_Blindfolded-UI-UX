export {
  ALL_CATALOG_BLUEPRINTS,
  APPLE_TACTILE_ARCHETYPES,
  APPLE_TACTILE_BLUEPRINTS,
  DAW_ANALOG_ARCHETYPES,
  DAW_ANALOG_BLUEPRINTS,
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
  HardwareDawArchetypeId,
  InspectorSide,
  InspectorSpec,
  JakobAuditProfile,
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
  TactileContextArchetypeId,
  WindowsDpiAdaptations,
  WorkbenchArchetypeId,
  CommandSearchSpec,
} from './types.js';
