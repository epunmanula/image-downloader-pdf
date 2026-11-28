import { parseSlideCounterText } from '@/shared/utils';
import type {
  DetectionDiagnostics,
  DetectionResult,
  ManualRegionSpec,
  PlatformType,
  SelectorRegistryOverrides,
  ViewportRect,
} from '@/shared/types';
import {
  buildSelectorRegistry,
  queryFirstElement,
} from './selectorRegistry';

export interface ResolvedPresentationDom {
  targetDoc: Document;
  hostIframe: HTMLIFrameElement | null;
  root: HTMLElement | null;
  stage: HTMLElement | null;
  activeSlide: HTMLElement | null;
  nextButton: HTMLElement | null;
  prevButton: HTMLElement | null;
  diagnostics: DetectionDiagnostics;
}

export function detectPlatform(url: string, doc: Document): PlatformType {
  if (/\/mod\/hvp\/(view|embed)\.php/i.test(url)) return 'moodle-hvp';
  if (/\/mod\/h5pactivity\//i.test(url) || /\/h5p\/embed\.php/i.test(url)) {
    return 'moodle-h5pactivity';
  }
  if (doc.querySelector('.h5p-course-presentation')) return 'h5p-standalone';
  if (doc.querySelector('[role="region"][aria-roledescription="carousel"], .reveal .slides')) {
    return 'generic-presentation';
  }
  return 'unknown';
}

/**
 * Computes top-level browser tab viewport coordinates for an element even if
 * it lives inside one or more same-origin iframes (either via frameElement walk
 * or an explicit hostIframe when inspected from top window).
 */
export function computeTopViewportRect(
  el: HTMLElement,
  hostIframe: HTMLIFrameElement | null = null
): {
  rect: ViewportRect;
  clipped: boolean;
} {
  const box = el.getBoundingClientRect();
  let offsetX = box.left;
  let offsetY = box.top;

  if (hostIframe) {
    const frameRect = hostIframe.getBoundingClientRect();
    const style = window.getComputedStyle(hostIframe);
    offsetX +=
      frameRect.left +
      (parseFloat(style.borderLeftWidth) || 0) +
      (parseFloat(style.paddingLeft) || 0);
    offsetY +=
      frameRect.top +
      (parseFloat(style.borderTopWidth) || 0) +
      (parseFloat(style.paddingTop) || 0);
  }

  let currentWin: Window = hostIframe?.contentWindow ?? el.ownerDocument.defaultView ?? window;
  let topWin: Window = window;

  try {
    while (currentWin !== currentWin.parent) {
      const frameEl = currentWin.frameElement as HTMLElement | null;
      if (!frameEl) break;
      // Avoid double-adding hostIframe if we already added it above
      if (frameEl !== hostIframe) {
        const frameRect = frameEl.getBoundingClientRect();
        const style = currentWin.parent.getComputedStyle(frameEl);
        const borderLeft = parseFloat(style.borderLeftWidth) || 0;
        const borderTop = parseFloat(style.borderTopWidth) || 0;
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const padTop = parseFloat(style.paddingTop) || 0;

        offsetX += frameRect.left + borderLeft + padLeft;
        offsetY += frameRect.top + borderTop + padTop;
      }
      currentWin = currentWin.parent;
      topWin = currentWin;
    }
  } catch {
    // Cross-origin ancestor reached; background frame geometry handles remaining offset if needed.
  }

  const vw = topWin.innerWidth || window.innerWidth;
  const vh = topWin.innerHeight || window.innerHeight;
  const dpr = topWin.devicePixelRatio || window.devicePixelRatio || 1;

  const clipped =
    offsetX < -1 ||
    offsetY < -1 ||
    offsetX + box.width > vw + 1 ||
    offsetY + box.height > vh + 1;

  return {
    rect: {
      x: Math.max(0, offsetX),
      y: Math.max(0, offsetY),
      width: Math.max(1, Math.min(box.width, vw - Math.max(0, offsetX))),
      height: Math.max(1, Math.min(box.height, vh - Math.max(0, offsetY))),
      devicePixelRatio: dpr,
      viewportWidth: vw,
      viewportHeight: vh,
    },
    clipped,
  };
}

function isElementVisibleInDoc(el: Element | null, ownerDoc: Document): el is HTMLElement {
  if (!el) return false;
  const view = ownerDoc.defaultView ?? window;
  // Check tag/nodeType rather than instanceof HTMLElement so elements inside same-origin iframe Documents match!
  if (el.nodeType !== Node.ELEMENT_NODE || !('getBoundingClientRect' in el)) return false;
  const htmlEl = el as HTMLElement;
  const style = view.getComputedStyle(htmlEl);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = htmlEl.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1;
}

function queryFirstVisibleInDoc(
  root: ParentNode,
  selectors: string[],
  ownerDoc: Document,
  minWidth = 2,
  minHeight = 2
): { element: HTMLElement | null; selector: string | null } {
  for (const selector of selectors) {
    try {
      const matches = root.querySelectorAll(selector);
      for (const candidate of matches) {
        if (isElementVisibleInDoc(candidate, ownerDoc)) {
          const r = candidate.getBoundingClientRect();
          if (r.width >= minWidth && r.height >= minHeight) {
            return { element: candidate, selector };
          }
        }
      }
    } catch {
      // Ignore invalid user-supplied CSS selectors gracefully.
    }
  }
  return { element: null, selector: null };
}

function findButtonByAriaOrTitle(
  root: ParentNode,
  keywords: string[],
  ownerDoc: Document
): HTMLElement | null {
  const candidates = root.querySelectorAll(
    'button, [role="button"], a[role="button"], .h5p-joubelui-button'
  );
  for (const el of candidates) {
    if (!isElementVisibleInDoc(el, ownerDoc)) continue;
    const label = [
      el.getAttribute('aria-label') ?? '',
      el.getAttribute('title') ?? '',
      el.textContent ?? '',
    ]
      .join(' ')
      .toLowerCase();
    if (keywords.some((kw) => label.includes(kw))) {
      return el;
    }
  }
  return null;
}

function resolveInSingleDocument(
  doc: Document,
  hostIframe: HTMLIFrameElement | null,
  overrides?: SelectorRegistryOverrides,
  manualRegion?: ManualRegionSpec
): ResolvedPresentationDom {
  const registry = buildSelectorRegistry(overrides);
  const notes: string[] = [];

  const rootMatch = queryFirstVisibleInDoc(doc, registry.presentationRoots, doc);
  const root = rootMatch.element;
  const scope: ParentNode = root ?? doc;

  let stage: HTMLElement | null = null;
  let matchedStageSelector: string | null = null;

  if (manualRegion?.selector) {
    try {
      const manualEl = doc.querySelector(manualRegion.selector);
      if (isElementVisibleInDoc(manualEl, doc)) {
        stage = manualEl;
        matchedStageSelector = manualRegion.selector;
        notes.push('Using manual selector region');
      }
    } catch {
      notes.push('Manual selector invalid; falling back to automatic stage detection');
    }
  }

  if (!stage) {
    const stageMatch = queryFirstVisibleInDoc(scope, registry.slideStageContainers, doc, 80, 60);
    stage = stageMatch.element;
    matchedStageSelector = stageMatch.selector;
  }

  if (!stage && root) {
    stage = root;
    matchedStageSelector = rootMatch.selector;
    notes.push('Using presentation root as fallback stage container');
  }

  const activeMatch = queryFirstVisibleInDoc(stage ?? scope, registry.activeSlideElements, doc);
  const activeSlide = activeMatch.element;

  let nextMatch = queryFirstVisibleInDoc(scope, registry.nextButtons, doc);
  if (!nextMatch.element) {
    const fallbackNext = findButtonByAriaOrTitle(scope, ['next slide', 'next'], doc);
    if (fallbackNext) {
      nextMatch = { element: fallbackNext, selector: 'aria/title:next' };
    }
  }

  let prevMatch = queryFirstVisibleInDoc(scope, registry.prevButtons, doc);
  if (!prevMatch.element) {
    const fallbackPrev = findButtonByAriaOrTitle(
      scope,
      ['previous slide', 'prev slide', 'previous'],
      doc
    );
    if (fallbackPrev) {
      prevMatch = { element: fallbackPrev, selector: 'aria/title:previous' };
    }
  }

  const iframes = doc.querySelectorAll('iframe');

  return {
    targetDoc: doc,
    hostIframe,
    root,
    stage,
    activeSlide,
    nextButton: nextMatch.element,
    prevButton: prevMatch.element,
    diagnostics: {
      matchedRootSelector: rootMatch.selector,
      matchedStageSelector,
      matchedNextSelector: nextMatch.selector,
      matchedPrevSelector: prevMatch.selector,
      matchedCounterText: null,
      h5pRuntimeFound: false,
      iframeCount: iframes.length,
      stageClipped: false,
      notes,
    },
  };
}

export function resolvePresentationDom(
  doc: Document,
  overrides?: SelectorRegistryOverrides,
  manualRegion?: ManualRegionSpec
): ResolvedPresentationDom {
  const direct = resolveInSingleDocument(doc, null, overrides, manualRegion);
  if (direct.stage || direct.root) {
    return direct;
  }

  // Fallback: inspect accessible same-origin iframes (e.g. Moodle /mod/hvp/embed.php)
  const iframes = Array.from(doc.querySelectorAll('iframe'));
  for (const iframe of iframes) {
    try {
      const childDoc = iframe.contentDocument;
      if (!childDoc) continue;
      const nested = resolveInSingleDocument(childDoc, iframe, overrides, manualRegion);
      if (nested.stage || nested.root) {
        nested.diagnostics.notes.push('Resolved via same-origin iframe traversal');
        return nested;
      }
    } catch {
      // Cross-origin iframe; handled via host permission prompt if needed.
    }
  }

  return direct;
}

export function readSlideProgress(
  doc: Document,
  resolved: ResolvedPresentationDom,
  overrides?: SelectorRegistryOverrides
): { currentSlide: number; totalSlides: number; counterText: string | null } {
  const registry = buildSelectorRegistry(overrides);
  const effectiveDoc = resolved.targetDoc ?? doc;
  const scope: ParentNode = resolved.root ?? effectiveDoc;

  // 1. Explicit H5P split counter spans (.h5p-footer-slide-count-current / -max)
  const curEl = queryFirstElement(scope, registry.currentSlideCounters).element;
  const maxEl = queryFirstElement(scope, registry.totalSlideCounters).element;
  if (curEl && maxEl) {
    const cur = parseInt((curEl.textContent ?? '').trim(), 10);
    const max = parseInt((maxEl.textContent ?? '').trim(), 10);
    if (Number.isFinite(cur) && Number.isFinite(max) && max > 0 && cur >= 1) {
      return { currentSlide: cur, totalSlides: max, counterText: `${cur} / ${max}` };
    }
  }

  // 2. Progress indicator text ("1 / 58", "Slide 1 of 58") or ARIA progressbar attributes
  for (const selector of registry.progressIndicators) {
    try {
      const els = scope.querySelectorAll(selector);
      for (const el of els) {
        const text = (el.textContent ?? '').trim();
        const parsed = parseSlideCounterText(text);
        if (parsed) {
          return {
            currentSlide: parsed.current,
            totalSlides: parsed.total,
            counterText: text,
          };
        }
        const ariaNow = el.getAttribute('aria-valuenow');
        const ariaMax = el.getAttribute('aria-valuemax');
        if (ariaNow && ariaMax) {
          const cur = parseInt(ariaNow, 10);
          const max = parseInt(ariaMax, 10);
          if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) {
            return {
              currentSlide: Math.max(1, cur),
              totalSlides: max,
              counterText: `aria ${cur}/${max}`,
            };
          }
        }
      }
    } catch {
      // Ignore invalid selector.
    }
  }

  // 3. Direct DOM slide count inside .h5p-slides-wrapper
  const slideNodes = Array.from((resolved.stage ?? scope).querySelectorAll('.h5p-slide'));
  if (slideNodes.length > 0) {
    const idx = slideNodes.findIndex(
      (node) => node.classList.contains('h5p-current') || node.getAttribute('aria-hidden') === 'false'
    );
    return {
      currentSlide: idx >= 0 ? idx + 1 : 1,
      totalSlides: slideNodes.length,
      counterText: `dom-slides ${idx >= 0 ? idx + 1 : 1}/${slideNodes.length}`,
    };
  }

  // 4. Progressbar segments (.h5p-progressbar-part)
  const parts = scope.querySelectorAll('.h5p-progressbar-part');
  if (parts.length > 0) {
    const idx = Array.from(parts).findIndex((p) =>
      p.classList.contains('h5p-progressbar-part-selected')
    );
    return {
      currentSlide: idx >= 0 ? idx + 1 : 1,
      totalSlides: parts.length,
      counterText: `progressbar ${idx >= 0 ? idx + 1 : 1}/${parts.length}`,
    };
  }

  return { currentSlide: 0, totalSlides: 0, counterText: null };
}

function isGenericTitle(txt: string): boolean {
  return /^(h5p|embed|course presentation|untitled presentation)$/i.test(txt.trim());
}

function extractTitle(doc: Document, overrides?: SelectorRegistryOverrides): string {
  const registry = buildSelectorRegistry(overrides);
  for (const selector of registry.titleElements) {
    try {
      const el = doc.querySelector(selector);
      const txt = el?.textContent?.replace(/\s+/g, ' ').trim();
      if (txt && txt.length > 1 && !isGenericTitle(txt)) {
        return txt;
      }
    } catch {
      // Ignore invalid selector.
    }
  }
  const fallback = doc.title?.trim();
  if (fallback && !isGenericTitle(fallback)) {
    return fallback;
  }
  return 'Untitled Presentation';
}

function detectH5pExport(
  doc: Document,
  overrides?: SelectorRegistryOverrides
): { available: boolean; url?: string } {
  const registry = buildSelectorRegistry(overrides);
  for (const selector of registry.exportActionLinks) {
    try {
      const el = doc.querySelector(selector);
      if (el && el.tagName === 'A' && (el as HTMLAnchorElement).href && isElementVisibleInDoc(el, doc)) {
        return { available: true, url: (el as HTMLAnchorElement).href };
      }
      if (el && isElementVisibleInDoc(el, doc)) {
        const href = el.getAttribute('data-href') ?? el.getAttribute('href') ?? undefined;
        return { available: true, url: href };
      }
    } catch {
      // Ignore.
    }
  }
  return { available: false };
}

export function inspectMediaInActiveSlide(container: HTMLElement | null): {
  imageCount: number;
  loadedImages: number;
  brokenImages: number;
  fontStatus: string;
} {
  const target = container ?? document.body;
  const ownerDoc = target?.ownerDocument ?? document;
  const imgs = target ? Array.from(target.querySelectorAll('img')) : [];
  let loadedImages = 0;
  let brokenImages = 0;
  for (const img of imgs) {
    if (img.complete) {
      if (img.naturalWidth > 0) {
        loadedImages += 1;
      } else {
        brokenImages += 1;
      }
    }
  }
  return {
    imageCount: imgs.length,
    loadedImages,
    brokenImages,
    fontStatus: ownerDoc.fonts?.status ?? 'unknown',
  };
}

export function runDetectionInDocument(
  doc: Document,
  frameId: number,
  overrides?: SelectorRegistryOverrides,
  manualRegion?: ManualRegionSpec
): DetectionResult {
  const url = window.location.href;
  const resolved = resolvePresentationDom(doc, overrides, manualRegion);
  const targetDoc = resolved.targetDoc;
  const platform =
    detectPlatform(url, doc) !== 'unknown'
      ? detectPlatform(url, doc)
      : detectPlatform(targetDoc.location?.href ?? url, targetDoc);

  const progress = readSlideProgress(targetDoc, resolved, overrides);
  resolved.diagnostics.matchedCounterText = progress.counterText;

  const warnings: string[] = [];
  let slideRect: ViewportRect | undefined;
  let clipped = false;

  if (
    manualRegion &&
    !manualRegion.selector &&
    manualRegion.rect.width > 10 &&
    manualRegion.rect.height > 10
  ) {
    slideRect = {
      x: manualRegion.rect.x,
      y: manualRegion.rect.y,
      width: manualRegion.rect.width,
      height: manualRegion.rect.height,
      devicePixelRatio: window.devicePixelRatio || 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  } else if (resolved.stage) {
    const computed = computeTopViewportRect(resolved.stage, resolved.hostIframe);
    slideRect = computed.rect;
    clipped = computed.clipped;
    resolved.diagnostics.stageClipped = clipped;
    if (clipped) {
      warnings.push(
        'Slide container extends outside the visible viewport; auto-scroll will center it.'
      );
    }
  }

  // Check for cross-origin H5P iframes when running in top frame
  let isCrossOriginIframe = false;
  let missingHostOrigin: string | undefined;
  if (!resolved.stage && window === window.top) {
    const iframes = Array.from(doc.querySelectorAll('iframe'));
    const h5pIframe = iframes.find((f) => {
      const src = f.getAttribute('src') ?? '';
      const cls = f.className ?? '';
      return /h5p|hvp/i.test(src) || /h5p/i.test(cls);
    });
    if (h5pIframe) {
      try {
        const childDoc = h5pIframe.contentDocument;
        if (!childDoc) {
          isCrossOriginIframe = true;
        }
      } catch {
        isCrossOriginIframe = true;
      }
      const src = h5pIframe.getAttribute('src');
      if (isCrossOriginIframe && src) {
        try {
          const parsed = new URL(src, window.location.href);
          missingHostOrigin = `${parsed.origin}/*`;
          warnings.push(
            `Embedded H5P content is hosted on ${parsed.origin}. Grant permission for this origin to scan inside the frame.`
          );
        } catch {
          // Ignore malformed src.
        }
      }
    }
  }

  const h5pExport = detectH5pExport(targetDoc, overrides);
  const mediaSummary = inspectMediaInActiveSlide(resolved.activeSlide ?? resolved.stage);

  const detected = Boolean(
    (resolved.stage && progress.totalSlides > 0) ||
      (manualRegion && slideRect) ||
      resolved.root
  );

  let confidence: DetectionResult['confidence'] = 'low';
  if (manualRegion && slideRect) {
    confidence = 'manual';
  } else if (resolved.root && resolved.stage && progress.totalSlides > 0 && resolved.nextButton) {
    confidence = 'high';
  } else if (resolved.stage && (progress.totalSlides > 0 || resolved.nextButton)) {
    confidence = 'medium';
  }

  if (detected && !resolved.nextButton && progress.totalSlides > 1) {
    warnings.push(
      'Next slide button could not be matched automatically; check custom selectors in Settings.'
    );
  }

  const contentIdEl = targetDoc.querySelector('[data-content-id]');
  const h5pContentId = contentIdEl?.getAttribute('data-content-id') ?? undefined;
  const title =
    extractTitle(doc, overrides) !== 'Untitled Presentation'
      ? extractTitle(doc, overrides)
      : extractTitle(targetDoc, overrides);

  return {
    detected,
    confidence,
    platform,
    title,
    pageUrl: url,
    frameId,
    frameUrl: targetDoc.location?.href ?? url,
    isIframe: window !== window.top || Boolean(resolved.hostIframe),
    isCrossOriginIframe,
    missingHostOrigin,
    totalSlides: progress.totalSlides || (manualRegion ? 1 : 0),
    currentSlide: progress.currentSlide || (manualRegion ? 1 : 0),
    slideRect,
    hasPrevControl: Boolean(resolved.prevButton),
    hasNextControl: Boolean(resolved.nextButton),
    h5pExportAvailable: h5pExport.available,
    h5pExportUrl: h5pExport.url,
    h5pContentId,
    mediaSummary,
    warnings,
    diagnostics: resolved.diagnostics,
  };
}
