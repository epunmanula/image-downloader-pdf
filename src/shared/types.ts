export type PlatformType =
  | 'moodle-hvp'
  | 'moodle-h5pactivity'
  | 'h5p-standalone'
  | 'generic-presentation'
  | 'unknown';

export type DetectionConfidence = 'high' | 'medium' | 'low' | 'manual';

export type StartPositionMode = 'from-slide-1' | 'from-current' | 'range' | 'resume';

export type ImageFormat = 'png' | 'jpeg' | 'webp';

export type PdfPageMode = 'original' | 'a4-landscape';

export type CaptureStatus =
  | 'idle'
  | 'preparing'
  | 'navigating-to-start'
  | 'capturing'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface ManualRegionSpec {
  /** Normalized or viewport-relative stage selector if user picked an element */
  selector?: string;
  /** CSS pixel coordinates relative to the target document viewport */
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  frameId: number;
}

export interface SelectorRegistry {
  presentationRoots: string[];
  slideStageContainers: string[];
  activeSlideElements: string[];
  nextButtons: string[];
  prevButtons: string[];
  progressIndicators: string[];
  currentSlideCounters: string[];
  totalSlideCounters: string[];
  exportActionLinks: string[];
  titleElements: string[];
}

export interface SelectorRegistryOverrides {
  presentationRoots?: string[];
  slideStageContainers?: string[];
  nextButtons?: string[];
  prevButtons?: string[];
  progressIndicators?: string[];
}

export interface DetectionDiagnostics {
  matchedRootSelector: string | null;
  matchedStageSelector: string | null;
  matchedNextSelector: string | null;
  matchedPrevSelector: string | null;
  matchedCounterText: string | null;
  h5pRuntimeFound: boolean;
  iframeCount: number;
  stageClipped: boolean;
  notes: string[];
}

export interface DetectionResult {
  detected: boolean;
  confidence: DetectionConfidence;
  platform: PlatformType;
  title: string;
  pageUrl: string;
  frameId: number;
  frameUrl: string;
  isIframe: boolean;
  isCrossOriginIframe: boolean;
  missingHostOrigin?: string;
  totalSlides: number;
  currentSlide: number;
  slideRect?: ViewportRect;
  hasPrevControl: boolean;
  hasNextControl: boolean;
  h5pExportAvailable: boolean;
  h5pExportUrl?: string;
  h5pContentId?: string;
  mediaSummary: {
    imageCount: number;
    loadedImages: number;
    brokenImages: number;
    fontStatus: string;
  };
  warnings: string[];
  diagnostics: DetectionDiagnostics;
}

export interface ExtensionSettings {
  imageFormat: ImageFormat;
  imageQuality: number;
  pdfPageMode: PdfPageMode;
  pdfMarginPt: number;
  includePdfInZip: boolean;
  navigationDelayMs: number;
  maxWaitPerSlideMs: number;
  maxRetriesPerSlide: number;
  restoreOriginalSlide: boolean;
  detectDuplicates: boolean;
  autoScrollIntoView: boolean;
  downloadIndividualFolder: boolean;
  customSelectors: SelectorRegistryOverrides;
}

export interface CaptureRequestOptions {
  mode: StartPositionMode;
  rangeStart?: number;
  rangeEnd?: number;
  manualRegion?: ManualRegionSpec;
  targetFrameId?: number;
}

export interface CaptureSessionMetadata {
  sessionId: string;
  tabId: number;
  frameId: number;
  pageUrl: string;
  frameUrl: string;
  title: string;
  platform: PlatformType;
  totalSlides: number;
  startSlide: number;
  endSlide: number;
  initialSlideOnStart: number;
  currentSlide: number;
  status: CaptureStatus;
  phaseMessage: string;
  pauseReason?: string;
  errorMessage?: string;
  capturedSlides: number[];
  failedSlides: Record<number, string>;
  duplicateSlides: Record<number, number>;
  manualRegion?: ManualRegionSpec;
  imageFormat: ImageFormat;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface StoredSlideImage {
  id: string; // `${sessionId}:${slideNumber}`
  sessionId: string;
  slideNumber: number;
  filename: string;
  format: ImageFormat;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  dhash: string;
  duplicateOfSlide?: number;
  capturedAt: number;
  attempts: number;
  removed?: boolean;
  blob: Blob;
  thumbnailDataUrl: string;
}

export interface SlideSummaryItem {
  id: string;
  sessionId: string;
  slideNumber: number;
  filename: string;
  format: ImageFormat;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  duplicateOfSlide?: number;
  capturedAt: number;
  attempts: number;
  removed?: boolean;
  thumbnailDataUrl: string;
}

export interface ZipManifest {
  generator: string;
  version: string;
  presentationTitle: string;
  originalUrl: string;
  captureDate: string;
  totalSlides: number;
  expectedRange: {
    start: number;
    end: number;
  };
  capturedCount: number;
  successfullyCapturedSlides: number[];
  missingSlides: number[];
  duplicateFlags: Array<{
    slideNumber: number;
    matchesSlide: number;
  }>;
  images: Array<{
    slideNumber: number;
    filename: string;
    format: ImageFormat;
    width: number;
    height: number;
    byteSize: number;
    sha256: string;
  }>;
}

export interface H5pParsedSlideResource {
  path: string;
  filename: string;
  mimeType: string;
  width?: number;
  height?: number;
  altText?: string;
  elementType: string;
  sizeBytes?: number;
  previewDataUrl?: string;
}

export interface H5pParsedSlide {
  slideNumber: number;
  title?: string;
  textSnippets: string[];
  resources: H5pParsedSlideResource[];
}

export interface H5pPackageInspection {
  title: string;
  mainLibrary: string;
  totalSlides: number;
  slides: H5pParsedSlide[];
  totalAssetFiles: number;
  warnings: string[];
}

export interface ExtractedPageImage {
  id: string;
  url: string;
  filename: string;
  frameId: number;
  sourceType: 'h5p-slide-img' | 'h5p-slide-bg' | 'img' | 'css-bg';
  width: number;
  height: number;
  alt?: string;
  slideNumber?: number;
  orderIndex: number;
}

export interface LogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  details?: string;
}
