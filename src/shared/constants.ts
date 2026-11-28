import { ExtensionSettings, SelectorRegistry } from './types';

export const EXTENSION_BUILD_ID = '1.0.2';

export const DEFAULT_SELECTOR_REGISTRY: SelectorRegistry = {
  presentationRoots: [
    '.h5p-course-presentation',
    '.h5p-container.h5p-course-presentation',
    '.h5p-content .h5p-course-presentation',
    '[data-content-id] .h5p-course-presentation',
    '.h5p-iframe-wrapper',
  ],
  slideStageContainers: [
    '.h5p-slide.h5p-current',
    '.h5p-slides-wrapper > .h5p-slide[aria-hidden="false"]',
    '.h5p-slides-wrapper',
    '.h5p-box-wrapper .h5p-slides-wrapper',
    '.h5p-presentation-wrapper > .h5p-slides-wrapper',
    '.h5p-presentation-wrapper',
    '.h5p-box-wrapper',
  ],
  activeSlideElements: [
    '.h5p-slide.h5p-current',
    '.h5p-slides-wrapper > .h5p-slide[aria-hidden="false"]',
    '.h5p-slides-wrapper > .h5p-slide.active',
  ],
  nextButtons: [
    '.h5p-footer .h5p-footer-next-slide',
    '.h5p-footer-next-slide',
    'button.h5p-footer-next-slide',
    '[role="button"].h5p-footer-next-slide',
    '.h5p-next-button',
    'button[aria-label*="Next slide" i]',
    '[role="button"][aria-label*="Next slide" i]',
    'button[title*="Next slide" i]',
    '[title*="Next slide" i]',
    'button[aria-label*="Next" i]',
    'button[title*="Next" i]',
  ],
  prevButtons: [
    '.h5p-footer .h5p-footer-previous-slide',
    '.h5p-footer-previous-slide',
    'button.h5p-footer-previous-slide',
    '[role="button"].h5p-footer-previous-slide',
    '.h5p-previous-button',
    'button[aria-label*="Previous slide" i]',
    '[role="button"][aria-label*="Previous slide" i]',
    'button[title*="Previous slide" i]',
    '[title*="Previous slide" i]',
    'button[aria-label*="Previous" i]',
    'button[title*="Previous" i]',
  ],
  progressIndicators: [
    '.h5p-footer-slide-count',
    '.h5p-footer .h5p-footer-slide-count',
    '.h5p-progressbar',
    '[role="progressbar"]',
    '.slide-counter',
  ],
  currentSlideCounters: [
    '.h5p-footer-slide-count-current',
    '.h5p-footer-slide-count .h5p-footer-slide-count-current',
  ],
  totalSlideCounters: [
    '.h5p-footer-slide-count-max',
    '.h5p-footer-slide-count .h5p-footer-slide-count-max',
  ],
  exportActionLinks: [
    '.h5p-actions .h5p-export a',
    '.h5p-actions li.h5p-export a',
    'a.h5p-export',
    '.h5p-actions button.h5p-export',
    'a[href$=".h5p"]',
    'a[download$=".h5p"]',
  ],
  titleElements: [
    '.page-header-headings h1',
    '#page-header h1',
    '#region-main h2',
    '.h5p-title',
    'h1',
    'title',
  ],
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  imageFormat: 'png',
  imageQuality: 0.95,
  pdfPageMode: 'original',
  pdfMarginPt: 0,
  includePdfInZip: false,
  navigationDelayMs: 300,
  maxWaitPerSlideMs: 12000,
  maxRetriesPerSlide: 3,
  restoreOriginalSlide: true,
  detectDuplicates: true,
  autoScrollIntoView: true,
  downloadIndividualFolder: false,
  customSelectors: {},
};

export const STORAGE_KEYS = {
  SETTINGS: 'lms_slide_saver_settings',
  ACTIVE_SESSION: 'lms_slide_saver_active_session',
  LOGS: 'lms_slide_saver_logs',
} as const;

export const INDEXEDDB_CONFIG = {
  NAME: 'lms_slide_saver_db',
  VERSION: 1,
  STORE_SLIDES: 'slides',
} as const;

export const MAX_LOG_ENTRIES = 250;
