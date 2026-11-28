import type {
  CaptureRequestOptions,
  CaptureSessionMetadata,
  DetectionResult,
  ExtensionSettings,
  ExtractedPageImage,
  ImageFormat,
  ManualRegionSpec,
  PdfPageMode,
  SelectorRegistryOverrides,
  ViewportRect,
} from './types';

export type ContentScriptRequest =
  | { type: 'CONTENT_DETECT'; customSelectors?: SelectorRegistryOverrides; manualRegion?: ManualRegionSpec }
  | { type: 'CONTENT_PREPARE_SLIDE'; customSelectors?: SelectorRegistryOverrides; manualRegion?: ManualRegionSpec; autoScroll: boolean }
  | { type: 'CONTENT_NAVIGATE_STEP'; direction: 'next' | 'prev'; customSelectors?: SelectorRegistryOverrides; maxWaitMs: number; settleDelayMs: number }
  | { type: 'CONTENT_WAIT_READY'; customSelectors?: SelectorRegistryOverrides; maxWaitMs: number; settleDelayMs: number }
  | { type: 'CONTENT_EXTRACT_IMAGES' }
  | { type: 'CONTENT_FETCH_IMAGE_DATA_URL'; url: string }
  | { type: 'CONTENT_START_MANUAL_PICKER' }
  | { type: 'CONTENT_CANCEL_MANUAL_PICKER' }
  | { type: 'CONTENT_HIDE_TRANSIENT_UI'; hide: boolean };

export type ContentScriptResponse =
  | { ok: true; detection: DetectionResult }
  | { ok: true; slideRect: ViewportRect; currentSlide: number; totalSlides: number; domFingerprint: string; warnings: string[] }
  | { ok: true; manualRegion: ManualRegionSpec }
  | { ok: true; navigated: boolean; currentSlide: number; totalSlides: number; changed: boolean; reason?: string }
  | { ok: true; images: ExtractedPageImage[] }
  | { ok: true; dataUrl: string; mimeType: string; width: number; height: number }
  | { ok: false; error: string };

export type RuntimeMessage =
  | { type: 'BG_SCAN_ACTIVE_TAB'; manualRegion?: ManualRegionSpec }
  | { type: 'BG_EXTRACT_PAGE_IMAGES' }
  | { type: 'BG_IMPORT_EXTRACTED_IMAGES'; images: ExtractedPageImage[]; title: string; pageUrl: string }
  | { type: 'BG_AUTO_EXTRACT_SLIDE_IMAGES'; minWidth: number; minHeight: number }
  | { type: 'BG_REQUEST_FRAME_PERMISSION'; originPattern: string }
  | { type: 'BG_START_CAPTURE'; options: CaptureRequestOptions }
  | { type: 'BG_PAUSE_CAPTURE'; reason?: string }
  | { type: 'BG_RESUME_CAPTURE' }
  | { type: 'BG_CANCEL_CAPTURE' }
  | { type: 'BG_RETRY_FAILED_SLIDE'; slideNumber: number }
  | { type: 'BG_CLEAR_SESSION'; sessionId?: string }
  | { type: 'BG_GET_STATUS' }
  | { type: 'BG_START_MANUAL_PICKER'; frameId?: number }
  | { type: 'BG_EXPORT_PDF'; sessionId: string; session?: CaptureSessionMetadata; pageMode: PdfPageMode; marginPt: number }
  | { type: 'BG_EXPORT_ZIP'; sessionId: string; session?: CaptureSessionMetadata; includePdf: boolean; pageMode: PdfPageMode; marginPt: number }
  | { type: 'BG_EXPORT_BOTH'; sessionId: string; session?: CaptureSessionMetadata; includePdfInZip: boolean; pageMode: PdfPageMode; marginPt: number }
  | { type: 'BG_EXPORT_INDIVIDUAL_FILES'; sessionId: string }
  | { type: 'BG_INSPECT_H5P_URL'; url: string; tabId: number; frameId: number }
  | { type: 'CONTENT_MANUAL_REGION_SELECTED'; manualRegion: ManualRegionSpec }
  | { type: 'CONTENT_MANUAL_PICKER_CANCELLED' }
  | { type: 'OFFSCREEN_CROP_IMAGE'; dataUrl: string; rect: ViewportRect; format: ImageFormat; quality: number }
  | { type: 'OFFSCREEN_BUILD_EXPORT'; kind: 'pdf' | 'zip' | 'both'; session: CaptureSessionMetadata; pageMode: PdfPageMode; marginPt: number; includePdfInZip: boolean }
  | { type: 'OFFSCREEN_REVOKE_URL'; url: string }
  | { type: 'UI_SESSION_UPDATED'; session: CaptureSessionMetadata | null };

export type SettingsUpdatePayload = Partial<ExtensionSettings>;
