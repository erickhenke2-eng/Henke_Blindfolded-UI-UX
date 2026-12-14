export {
  clamp,
  createGaussianKernel1D,
  deltaE76,
  gaussianBlur2D,
  labChroma,
  relativeLuminance,
  rgbaToLabChannels,
  srgbChannelToLinear,
  srgbToLab,
  srgbToXyzD65,
  wcagContrastRatio,
  xyzD65ToLab,
  type LabChannels,
  type LabColor,
  type RgbColor,
  type XyzColor,
} from './colorMath.js';

export {
  CANONICAL_QUADRANTS,
  OVERVIEW_BASE_FIXATION_SECONDS,
  QUADRANT_REPEAT_PENALTY_SECONDS,
  QUADRANT_SCAN_COSTS_SECONDS,
  QuadrantScanTracker,
  classifyPointQuadrant,
  classifyScanTime,
  focusQuadrantHd,
  generateOverviewPng,
  getAllQuadrantBounds,
  getQuadrantBounds,
  type ActiveScanState,
  type CompletedScanRecord,
  type FocusQuadrantOptions,
  type FocusedQuadrantResult,
  type OverviewPngResult,
  type QuadrantBounds,
  type QuadrantScanTrackerState,
  type ScanClassification,
  type ScreenQuadrant,
} from './QuadrantScanTax.js';

export {
  SQUINT_DHASH_HAMMING_THRESHOLD,
  SquintGate,
  analyzeBiologicalSquint,
  evaluatePrimaryCtaInSquint,
  type BoundingBox,
  type PrimaryCtaSquintEvaluation,
  type SaliencyPeak,
  type SquintAnalysisOptions,
  type SquintAnalysisResult,
  type SquintFlag,
  type SquintGateState,
} from './BiologicalSquintEngine.js';

export {
  scoreButtonCamouflage,
  type ButtonCamouflageBreakdown,
  type ButtonCamouflageMetrics,
  type ButtonCamouflageOptions,
  type ButtonCamouflageReport,
  type CamouflageFlag,
  type FindabilityVerdict,
} from './ButtonCamouflageScorer.js';

export {
  DEFAULT_WINDOWS_SPACING_PRESETS,
  auditSpacingAcrossWindowsPresets,
  auditSpacingFrame,
  computeRectUnionArea,
  extractCvZoneTelemetry,
  type CvDetectedZonePanel,
  type CvNormalizedRect,
  type CvZoneTelemetry,
  type DensityMode,
  type MultiDpiSpacingReport,
  type PostSessionGeometryDriver,
  type PresetSpacingAuditEntry,
  type SpacingAuditInput,
  type SpacingAuditReport,
  type SpacingLawId,
  type SpacingLawReport,
  type SpacingViolation,
  type SpacingViolationCode,
  type SpacingViolationSeverity,
} from './SpacingPhysicsEngine.js';

export {
  HEATMAP_COLORS,
  renderClickMarkerOverlayPng,
  renderHeatmapOverlayPng,
  type HeatmapOverlayOptions,
  type HeatmapOverlayRegion,
  type HeatmapPointAlert,
  type HeatmapZoneSeverity,
} from './HeatmapOverlayRenderer.js';

export {
  auditWorkstationBayDensity,
  auditWorkstationBayDensityAcrossPresets,
  type MultiDpiWorkstationDensityReport,
  type PresetWorkstationDensityEntry,
  type WorkstationBayDensityInput,
  type WorkstationBayDensityReport,
  type WorkstationBayDensityViolation,
  type WorkstationBayViolationCode,
  type WorkstationBayViolationSeverity,
} from './WorkstationBayDensityEngine.js';

export {
  auditAnalogDigitalCraft,
  type AnalogDigitalCraftInput,
  type AnalogDigitalCraftReport,
  type AnalogDigitalCraftViolation,
  type AnalogDigitalCraftViolationCode,
  type AnalogDigitalCraftViolationSeverity,
} from './AnalogDigitalCraftAuditor.js';
