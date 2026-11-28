import { sleep } from '@/shared/utils';
import type { ManualRegionSpec, SelectorRegistryOverrides, ViewportRect } from '@/shared/types';
import {
  computeTopViewportRect,
  inspectMediaInActiveSlide,
  readSlideProgress,
  resolvePresentationDom,
} from './detector';

export function isControlDisabled(el: HTMLElement | null): boolean {
  if (!el) return true;
  const view = el.ownerDocument.defaultView ?? window;
  if ('disabled' in el && (el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  if (el.classList.contains('disabled') || el.classList.contains('h5p-disabled')) return true;
  const style = view.getComputedStyle(el);
  if (style.pointerEvents === 'none' || style.display === 'none' || style.visibility === 'hidden') {
    return true;
  }
  return false;
}

export function clickNavigationButton(btn: HTMLElement): void {
  btn.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
  btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  btn.click();
  // Remove focus ring / tooltip hover artifacts immediately
  if (typeof btn.blur === 'function') {
    btn.blur();
  }
  btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true }));
}

export function computeSlideDomFingerprint(container: HTMLElement | null): string {
  if (!container) return 'empty';
  const active =
    container.querySelector<HTMLElement>('.h5p-slide.h5p-current') ??
    container.querySelector<HTMLElement>('[aria-hidden="false"]') ??
    container;
  const text = (active.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const imgs = Array.from(active.querySelectorAll('img'))
    .map((img) => img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '')
    .join('|');
  const childCount = active.querySelectorAll('*').length;
  return `${childCount}::${imgs}::${text}`;
}

export function scrollStageIntoView(
  stage: HTMLElement,
  hostIframe: HTMLIFrameElement | null = null
): void {
  try {
    stage.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: 'instant' as ScrollBehavior,
    });
    if (hostIframe) {
      hostIframe.scrollIntoView({
        block: 'center',
        inline: 'center',
        behavior: 'instant' as ScrollBehavior,
      });
    }
    // Also attempt to scroll same-origin ancestor iframe element into view in parent document
    let win: Window = hostIframe?.contentWindow ?? stage.ownerDocument.defaultView ?? window;
    while (win !== win.parent) {
      const frameEl = win.frameElement as HTMLElement | null;
      if (!frameEl) break;
      frameEl.scrollIntoView({
        block: 'center',
        inline: 'center',
        behavior: 'instant' as ScrollBehavior,
      });
      win = win.parent;
    }

    // Ensure fixed top navbars (e.g. Moodle Boost .fixed-top) do not overlap top of slide
    const topDoc = window.top?.document ?? document;
    const topView = topDoc.defaultView ?? window;
    const fixedBars = Array.from(
      topDoc.querySelectorAll<HTMLElement>('nav.fixed-top, header.fixed-top, .navbar.fixed-top, #page-wrapper > nav')
    );
    let maxBarBottom = 0;
    for (const bar of fixedBars) {
      const st = topView.getComputedStyle(bar);
      if (st.display !== 'none' && st.visibility !== 'hidden' && (st.position === 'fixed' || st.position === 'sticky')) {
        const br = bar.getBoundingClientRect();
        if (br.top <= 5 && br.bottom > maxBarBottom && br.height < 160) {
          maxBarBottom = br.bottom;
        }
      }
    }
    if (maxBarBottom > 0) {
      // Must measure stage in top-window viewport coordinates (even when running inside an iframe!)
      const topRect = computeTopViewportRect(stage, hostIframe).rect;
      if (topRect.y < maxBarBottom + 8) {
        const delta = topRect.y - (maxBarBottom + 10);
        // Find actual scrollable ancestor in top document (e.g. Moodle #page.drawers)
        let scrolled = false;
        if (hostIframe || window !== window.top) {
          let el: HTMLElement | null =
            hostIframe ?? (window.frameElement as HTMLElement | null);
          while (el && el !== topDoc.body) {
            const st = topView.getComputedStyle(el);
            if (
              (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
              el.scrollHeight > el.clientHeight + 2
            ) {
              el.scrollTop += delta;
              scrolled = true;
              break;
            }
            el = el.parentElement;
          }
        }
        if (!scrolled) {
          const scrollRoot =
            topDoc.querySelector<HTMLElement>('#page') ?? topDoc.scrollingElement;
          if (scrollRoot && scrollRoot.scrollHeight > scrollRoot.clientHeight + 2) {
            scrollRoot.scrollTop += delta;
          } else {
            topView.scrollBy(0, delta);
          }
        }
      }
    }
  } catch {
    // Ignore cross-origin parent access errors.
  }
}

export async function waitForFontsAndImages(
  container: HTMLElement,
  maxWaitMs: number
): Promise<{ warnings: string[] }> {
  const warnings: string[] = [];
  const deadline = Date.now() + maxWaitMs;

  // Trigger eager decoding for lazy-loaded images inside the active slide
  const imgs = Array.from(container.querySelectorAll('img'));
  for (const img of imgs) {
    if (img.loading === 'lazy') {
      img.loading = 'eager';
    }
    const dataSrc = img.getAttribute('data-src');
    if (dataSrc && !img.getAttribute('src')) {
      img.setAttribute('src', dataSrc);
    }
  }

  const ownerDoc = container.ownerDocument ?? document;
  // Wait for document fonts (capped so stalled third-party fonts don't hang indefinitely)
  if (ownerDoc.fonts && ownerDoc.fonts.ready) {
    await Promise.race([ownerDoc.fonts.ready, sleep(Math.min(2500, maxWaitMs))]);
  }

  // Wait for all images inside active container to complete + decode
  await Promise.all(
    imgs.map(async (img) => {
      if (img.complete && img.naturalWidth > 0) {
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => undefined);
        }
        return;
      }

      const remaining = Math.max(200, deadline - Date.now());
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          img.removeEventListener('load', onLoad);
          img.removeEventListener('error', onError);
          resolve();
        };
        const onLoad = () => {
          if (typeof img.decode === 'function') {
            img.decode().catch(() => undefined).finally(finish);
          } else {
            finish();
          }
        };
        const onError = () => {
          warnings.push(`Image failed to load: ${img.currentSrc || img.getAttribute('src') || 'unknown'}`);
          finish();
        };
        img.addEventListener('load', onLoad, { once: true });
        img.addEventListener('error', onError, { once: true });
        setTimeout(finish, remaining);
      });
    })
  );

  const summary = inspectMediaInActiveSlide(container);
  if (summary.brokenImages > 0) {
    warnings.push(`${summary.brokenImages} image(s) in this slide failed to load or decode.`);
  }

  return { warnings };
}

export async function waitForDomStabilization(
  target: HTMLElement,
  settleDelayMs: number,
  maxWaitMs: number
): Promise<void> {
  const start = Date.now();
  await new Promise<void>((resolve) => {
    let lastMutationAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      lastMutationAt = Date.now();
    });

    observer.observe(target, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true,
    });

    const check = () => {
      const now = Date.now();
      const quietFor = now - lastMutationAt;
      const elapsed = now - start;
      if (quietFor >= settleDelayMs || elapsed >= maxWaitMs) {
        observer.disconnect();
        if (timer) clearTimeout(timer);
        resolve();
        return;
      }
      timer = setTimeout(check, 60);
    };

    timer = setTimeout(check, Math.max(60, settleDelayMs));
  });

  // Wait two animation frames so layout and CSS transitions settle cleanly
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

export async function prepareSlideForCapture(
  doc: Document,
  overrides: SelectorRegistryOverrides | undefined,
  manualRegion: ManualRegionSpec | undefined,
  autoScroll: boolean,
  maxWaitMs = 10000
): Promise<{
  slideRect: ViewportRect;
  currentSlide: number;
  totalSlides: number;
  domFingerprint: string;
  warnings: string[];
}> {
  const resolved = resolvePresentationDom(doc, overrides, manualRegion);
  const effectiveDoc = resolved.targetDoc ?? doc;
  const target = resolved.activeSlide ?? resolved.stage ?? resolved.root ?? effectiveDoc.body;

  if (autoScroll && resolved.stage) {
    scrollStageIntoView(resolved.stage, resolved.hostIframe);
    await sleep(80);
  }

  const mediaResult = await waitForFontsAndImages(target, maxWaitMs);
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

  const progress = readSlideProgress(effectiveDoc, resolved, overrides);
  let slideRect: ViewportRect;
  if (manualRegion && !manualRegion.selector) {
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
  } else {
    throw new Error('Slide stage container is no longer visible in DOM.');
  }

  if (slideRect.width < 20 || slideRect.height < 20) {
    throw new Error(`Invalid slide dimensions detected (${slideRect.width}x${slideRect.height}).`);
  }

  return {
    slideRect,
    currentSlide: progress.currentSlide || 1,
    totalSlides: progress.totalSlides || 1,
    domFingerprint: computeSlideDomFingerprint(resolved.stage ?? target),
    warnings: mediaResult.warnings,
  };
}

export async function navigateSlideStep(
  doc: Document,
  direction: 'next' | 'prev',
  overrides: SelectorRegistryOverrides | undefined,
  maxWaitMs: number,
  settleDelayMs: number
): Promise<{
  navigated: boolean;
  currentSlide: number;
  totalSlides: number;
  changed: boolean;
  reason?: string;
}> {
  const resolved = resolvePresentationDom(doc, overrides);
  const effectiveDoc = resolved.targetDoc ?? doc;
  const beforeProgress = readSlideProgress(effectiveDoc, resolved, overrides);
  const observeTarget = resolved.root ?? resolved.stage ?? effectiveDoc.body;
  const beforeFingerprint = computeSlideDomFingerprint(observeTarget);

  const button = direction === 'next' ? resolved.nextButton : resolved.prevButton;
  if (!button) {
    return {
      navigated: false,
      currentSlide: beforeProgress.currentSlide,
      totalSlides: beforeProgress.totalSlides,
      changed: false,
      reason: `No ${direction} navigation button found.`,
    };
  }

  if (isControlDisabled(button)) {
    return {
      navigated: false,
      currentSlide: beforeProgress.currentSlide,
      totalSlides: beforeProgress.totalSlides,
      changed: false,
      reason: `${direction} button is disabled.`,
    };
  }

  // Trigger navigation and observe DOM mutation
  const mutationPromise = new Promise<boolean>((resolve) => {
    let changed = false;
    const observer = new MutationObserver(() => {
      changed = true;
    });
    observer.observe(resolved.root ?? effectiveDoc.body, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true,
    });

    const deadline = Date.now() + Math.min(maxWaitMs, 4000);
    const poll = () => {
      const nowProgress = readSlideProgress(effectiveDoc, resolved, overrides);
      const nowFp = computeSlideDomFingerprint(observeTarget);
      if (
        (nowProgress.currentSlide > 0 && nowProgress.currentSlide !== beforeProgress.currentSlide) ||
        nowFp !== beforeFingerprint
      ) {
        observer.disconnect();
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        observer.disconnect();
        resolve(changed);
        return;
      }
      setTimeout(poll, 50);
    };
    setTimeout(poll, 50);
  });

  clickNavigationButton(button);
  await mutationPromise;
  await waitForDomStabilization(observeTarget, settleDelayMs, maxWaitMs);

  const afterResolved = resolvePresentationDom(doc, overrides);
  const afterDoc = afterResolved.targetDoc ?? effectiveDoc;
  const afterProgress = readSlideProgress(afterDoc, afterResolved, overrides);
  const afterFingerprint = computeSlideDomFingerprint(afterResolved.stage ?? observeTarget);

  const slideIndexChanged =
    afterProgress.currentSlide > 0 &&
    beforeProgress.currentSlide > 0 &&
    afterProgress.currentSlide !== beforeProgress.currentSlide;
  const contentChanged = afterFingerprint !== beforeFingerprint;

  return {
    navigated: slideIndexChanged || contentChanged,
    currentSlide: afterProgress.currentSlide || beforeProgress.currentSlide,
    totalSlides: afterProgress.totalSlides || beforeProgress.totalSlides,
    changed: slideIndexChanged || contentChanged,
    reason:
      slideIndexChanged || contentChanged
        ? undefined
        : 'Slide index and DOM content did not change after clicking navigation control.',
  };
}

export function toggleTransientUiVisibility(doc: Document, hide: boolean): void {
  const docs: Document[] = [doc];
  for (const iframe of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      if (iframe.contentDocument) docs.push(iframe.contentDocument);
    } catch {
      // Ignore cross-origin iframes.
    }
  }
  const transientSelectors = [
    '.h5p-tooltip',
    '[role="tooltip"]',
    '.tooltip',
    '.h5p-footer-button[aria-describedby]',
  ];
  for (const targetDoc of docs) {
    for (const sel of transientSelectors) {
      try {
        const els = targetDoc.querySelectorAll<HTMLElement>(sel);
        for (const el of els) {
          if (sel.includes('tooltip') || sel.includes('role="tooltip"')) {
            if (hide) {
              el.dataset.lmsSaverPrevVis = el.style.visibility;
              el.style.visibility = 'hidden';
            } else if ('lmsSaverPrevVis' in el.dataset) {
              el.style.visibility = el.dataset.lmsSaverPrevVis ?? '';
              delete el.dataset.lmsSaverPrevVis;
            }
          }
        }
      } catch {
        // Ignore.
      }
    }
  }
}
