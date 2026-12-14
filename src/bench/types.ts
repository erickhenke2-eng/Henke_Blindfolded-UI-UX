import type { BoundingBox, SquintAnalysisResult } from '../vision/BiologicalSquintEngine.js';
import type { ButtonCamouflageReport } from '../vision/ButtonCamouflageScorer.js';
import type { ScreenQuadrant } from '../vision/QuadrantScanTax.js';
import type { SpacingAuditReport } from '../vision/SpacingPhysicsEngine.js';

export type AppMode =
  | 'workbench'
  | 'showcase'
  | 'daw-and-analog-hardware'
  | 'apple-tactile-popups-and-context';
export type AppDensityMode = 'dense' | 'standard' | 'editorial';
export type InspectorSide = 'left' | 'right' | 'bottom' | 'none';
export type CtaAccentRole =
  | 'primary-accent'
  | 'high-contrast-neutral'
  | 'record-danger'
  | 'status-action';

export type WorkbenchArchetypeId =
  | 'daw-audio'
  | 'video-nle-vfx'
  | 'ide-ai-dev'
  | 'design-3d-visual'
  | 'productivity-apple-hig'
  | 'communication-community'
  | 'browsers-research'
  | 'stores-launchers-streaming'
  | 'monitoring-finance-dashboards'
  | 'creative-utilities-nocode';

export type ShowcaseArchetypeId =
  | 'showcase-kinetic-hero'
  | 'showcase-editorial-dark'
  | 'showcase-product-bento'
  | 'showcase-developer-docs';

export type HardwareDawArchetypeId = 'daw-and-analog-hardware';
export type TactileContextArchetypeId = 'apple-tactile-popups-and-context';

export type ArchetypeId =
  | WorkbenchArchetypeId
  | ShowcaseArchetypeId
  | HardwareDawArchetypeId
  | TactileContextArchetypeId;

export type JakobAuditProfile =
  | 'default'
  | 'workstation-daw'
  | 'capcut-apple-daw-hybrid';

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type AnatomicalZoneRole =
  | 'top-bar'
  | 'left-rail'
  | 'right-inspector'
  | 'bottom-dock'
  | 'primary-stage'
  | 'secondary-panel'
  | 'floating-palette'
  | 'hero-stage'
  | 'reading-corridor'
  | 'bento-grid'
  | 'footer-cta';

export interface AnatomicalZone {
  readonly id: string;
  readonly role: AnatomicalZoneRole;
  readonly label: string;
  readonly rect: NormalizedRect;
  readonly typicalPx: {
    readonly width: number;
    readonly height: number;
  };
  readonly collapsibleAtWindowsDpi: boolean;
}

export interface PrimaryCtaSpec {
  readonly label: string;
  readonly quadrant: ScreenQuadrant;
  readonly rect: NormalizedRect;
  readonly accentRole: CtaAccentRole;
}

export interface InspectorSpec {
  readonly present: boolean;
  readonly side: InspectorSide;
  readonly widthPx: number;
}

export interface CommandSearchSpec {
  readonly present: boolean;
  readonly shortcut: string;
  readonly quadrant: ScreenQuadrant;
}

export interface WindowsDpiAdaptations {
  readonly scale125Note: string;
  readonly scale150Note: string;
}

export interface AppAnatomicalBlueprint {
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  readonly mode: AppMode;
  readonly archetypeId: ArchetypeId;
  readonly archetypeName: string;
  readonly referenceUrl: string;
  readonly canonicalResolution: {
    readonly width: number;
    readonly height: number;
  };
  readonly chromeBudgetRatio: number;
  readonly canvasRatio: number;
  readonly densityMode: AppDensityMode;
  readonly zones: readonly AnatomicalZone[];
  readonly primaryCta: PrimaryCtaSpec;
  readonly inspector: InspectorSpec;
  readonly commandSearch: CommandSearchSpec;
  readonly windowsDpiAdaptations: WindowsDpiAdaptations;
  readonly copyThis: readonly string[];
  readonly avoidThis: readonly string[];
}

export interface ArchetypeConsensus {
  readonly archetypeId: ArchetypeId;
  readonly archetypeName: string;
  readonly mode: AppMode;
  readonly appCount: number;
  readonly dominantCtaQuadrant: ScreenQuadrant;
  readonly dominantCtaQuadrantPct: number;
  readonly ctaQuadrantDistribution: Readonly<Record<ScreenQuadrant, number>>;
  readonly dominantInspectorSide: InspectorSide;
  readonly dominantInspectorSidePct: number;
  readonly inspectorSideDistribution: Readonly<Record<InspectorSide, number>>;
  readonly medianInspectorWidthPx: number;
  readonly medianChromeBudgetRatio: number;
  readonly medianCanvasRatio: number;
  readonly commandSearchAdoptionPct: number;
  readonly commonShortcuts: readonly string[];
  readonly topChampions: readonly AppAnatomicalBlueprint[];
  readonly consensusZones: readonly AnatomicalZone[];
  readonly antiPatterns: readonly string[];
  readonly windowsDpiConsensusNote: string;
}

export interface ArchetypeMatchCandidate {
  readonly archetypeId: ArchetypeId;
  readonly archetypeName: string;
  readonly mode: AppMode;
  readonly similarityScore: number;
  readonly structuralScore: number;
  readonly keywordBoost: number;
  readonly matchedReasons: readonly string[];
  readonly topChampions: readonly AppAnatomicalBlueprint[];
}

export interface ScreenMatchResult {
  readonly extractedChromeRatio: number;
  readonly extractedCanvasRatio: number;
  readonly detectedPanelRoles: readonly ('top' | 'bottom' | 'left' | 'right')[];
  readonly bestArchetype: ArchetypeMatchCandidate;
  readonly rankedArchetypes: readonly ArchetypeMatchCandidate[];
  readonly topChampionBlueprints: readonly AppAnatomicalBlueprint[];
}

export type JakobViolationCode =
  | 'JAKOB_CTA_QUADRANT_MISMATCH'
  | 'JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE'
  | 'JAKOB_INSPECTOR_SIDE_INVERTED'
  | 'JAKOB_WINDOWS_DPI_DRAWER_STARVATION'
  | 'JAKOB_QUICK_COMMAND_MISSING'
  | 'JAKOB_ANTI_PATTERN_WARNING'
  | 'JAKOB_WORKSTATION_PROFILE_MISMATCH';

export type JakobViolationSeverity = 'critical' | 'major' | 'minor';

export interface JakobLawFinding {
  readonly code: JakobViolationCode;
  readonly severity: JakobViolationSeverity;
  readonly title: string;
  readonly message: string;
  readonly consensusPct: number;
  readonly championExamples: readonly string[];
  readonly expected: string;
  readonly observed: string;
}

export interface JakobCompareInput {
  readonly pngBuffer: Buffer;
  readonly mode?: AppMode;
  readonly profile?: JakobAuditProfile;
  readonly hintArchetypeId?: ArchetypeId;
  readonly keywords?: readonly string[];
  readonly spacingReport?: SpacingAuditReport;
  readonly squintResult?: SquintAnalysisResult;
  readonly buttonFindability?: ButtonCamouflageReport;
  readonly declaredCtaBox?: BoundingBox;
  readonly declaredInspectorSide?: InspectorSide;
  readonly declaredInspectorWidthPx?: number;
  readonly hasQuickSearch?: boolean;
  readonly detectedAntiPatterns?: readonly string[];
  readonly windowsDpiScalePercent?: number;
}

export interface JakobCompareReport {
  readonly appliedProfile: JakobAuditProfile;
  readonly matchedArchetype: ArchetypeMatchCandidate;
  readonly consensus: ArchetypeConsensus;
  readonly muscleMemoryScore: number;
  readonly passed: boolean;
  readonly topChampions: readonly AppAnatomicalBlueprint[];
  readonly championWireframeSvgPath: string;
  readonly archetypeWireframeSvgPath: string;
  readonly brokenExpectations: readonly JakobLawFinding[];
  readonly recommendations: readonly string[];
  readonly summary: string;
}

export interface CollectedShotRecord {
  readonly fileName: string;
  readonly relativePath: string;
  readonly scrollStage: 'hero' | 'mid' | 'lower';
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

export interface CollectedTargetManifest {
  readonly id: string;
  readonly name: string;
  readonly mode: AppMode;
  readonly archetypeId: ArchetypeId;
  readonly url: string;
  readonly finalUrl: string;
  readonly status: 'ok' | 'fallback' | 'failed';
  readonly usedFallbackUrl: boolean;
  readonly error?: string;
  readonly capturedAtIso: string;
  readonly shots: readonly CollectedShotRecord[];
  readonly compiledBlueprintPath?: string;
}

export interface ReferenceCollectionManifest {
  readonly version: 1;
  readonly collectedAtIso: string;
  readonly outputDir: string;
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  };
  readonly browserKind: string;
  readonly targetsAttempted: number;
  readonly targetsSucceeded: number;
  readonly totalShots: number;
  readonly targets: readonly CollectedTargetManifest[];
}
