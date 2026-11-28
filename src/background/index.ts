import { EXTENSION_BUILD_ID } from '@/shared/constants';
import { appendLog } from '@/shared/logger';
import type { ContentScriptRequest, ContentScriptResponse, RuntimeMessage } from '@/shared/messages';
import type {
  CaptureRequestOptions,
  CaptureSessionMetadata,
  DetectionResult,
  ExtensionSettings,
  ExtractedPageImage,
  ImageFormat,
  ManualRegionSpec,
  PdfPageMode,
  StoredSlideImage,
  ViewportRect,
} from '@/shared/types';
import {
  computeMissingSlides,
  formatSlideFilename,
  sanitizeFolderName,
  sha256Hex,
  sleep,
} from '@/shared/utils';
import {
  deleteSessionSlides,
  getSlidesBySession,
  makeSlideRecordId,
  saveSlideImage,
} from '@/storage/indexedDb';
import { getActiveSession, getSettings, saveActiveSession } from '@/storage/settings';
import { findIframeOffsetInTopFrame, probeH5pRuntimeInMainWorld } from './h5pMainWorld';

let captureAbortController: { cancelled: boolean; paused: boolean; pauseReason?: string } | null =
  null;
let lastCaptureVisibleTabAt = 0;
const pendingDownloadUrlRevokes = new Map<number, string>();

// Ensure interrupted sessions from service worker suspension recover cleanly into paused state
void (async () => {
  const existing = await getActiveSession();
  if (
    existing &&
    (existing.status === 'capturing' ||
      existing.status === 'navigating-to-start' ||
      existing.status === 'preparing')
  ) {
    existing.status = 'paused';
    existing.pauseReason =
      'Background worker restarted. Click Resume to continue from the last saved slide.';
    existing.updatedAt = Date.now();
    await saveActiveSession(existing);
  }
})();

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.DOM_SCRAPING, chrome.offscreen.Reason.BLOBS],
    justification: 'Crop captured slide PNGs via OffscreenCanvas and assemble PDF/ZIP exports.',
  });
}

function broadcastSession(session: CaptureSessionMetadata | null): void {
  const msg: RuntimeMessage = { type: 'UI_SESSION_UPDATED', session };
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || typeof tab.id !== 'number') {
    throw new Error('No active browser tab found.');
  }
  return tab;
}

async function injectContentScripts(tabId: number): Promise<number[]> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content.js'],
    });
    return results.map((r) => r.frameId);
  } catch {
    // If a cross-origin iframe rejects allFrames injection, inject into top frame only
    const results = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ['content.js'],
    });
    return results.map((r) => r.frameId);
  }
}

async function sendToFrame(
  tabId: number,
  frameId: number,
  payload: ContentScriptRequest
): Promise<ContentScriptResponse> {
  try {
    return (await chrome.tabs.sendMessage(tabId, payload, { frameId })) as ContentScriptResponse;
  } catch {
    // Re-inject once if frame reloaded or script wasn't active yet
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: ['content.js'],
    });
    return (await chrome.tabs.sendMessage(tabId, payload, { frameId })) as ContentScriptResponse;
  }
}

async function adjustRectForCrossOriginIframe(
  tabId: number,
  frameId: number,
  frameUrl: string,
  rect: ViewportRect
): Promise<ViewportRect> {
  if (frameId === 0) return rect;
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: findIframeOffsetInTopFrame,
      args: [frameUrl],
    });
    const info = res[0]?.result;
    // Only apply top-frame offset if content script couldn't walk up window.frameElement
    // Note: when same-origin, computeTopViewportRect already walked up, so rect.viewportWidth === info.vw
    // When cross-origin, rect.viewportWidth was the iframe width, so we check!
    if (info?.found && Math.abs(rect.viewportWidth - info.vw) > 2) {
      return {
        ...rect,
        x: Math.max(0, info.left + rect.x),
        y: Math.max(0, info.top + rect.y),
        viewportWidth: info.vw,
        viewportHeight: info.vh,
        devicePixelRatio: info.dpr,
      };
    }
  } catch {
    // Ignore.
  }
  return rect;
}

async function scanActiveTab(manualRegion?: ManualRegionSpec): Promise<DetectionResult> {
  const tab = await getActiveTab();
  const tabId = tab.id!;
  const settings = await getSettings();
  const frameIds = await injectContentScripts(tabId);

  const candidates: DetectionResult[] = [];
  for (const frameId of frameIds) {
    try {
      const resp = await sendToFrame(tabId, frameId, {
        type: 'CONTENT_DETECT',
        customSelectors: settings.customSelectors,
        manualRegion: manualRegion?.frameId === frameId ? manualRegion : undefined,
      });

      if (resp.ok && 'detection' in resp) {
        const det = { ...resp.detection, frameId };

        // Enrich with MAIN-world H5P runtime inspection when available
        try {
          const mainRes = await chrome.scripting.executeScript({
            target: { tabId, frameIds: [frameId] },
            world: 'MAIN',
            func: probeH5pRuntimeInMainWorld,
          });
          const runtime = mainRes[0]?.result;
          if (runtime?.found) {
            det.diagnostics.h5pRuntimeFound = true;
            if (runtime.totalSlides && (!det.totalSlides || det.totalSlides === 0)) {
              det.totalSlides = runtime.totalSlides;
            }
            if (runtime.currentSlide && (!det.currentSlide || det.currentSlide === 0)) {
              det.currentSlide = runtime.currentSlide;
            }
            if (runtime.title && (det.title === 'Untitled Presentation' || det.isIframe)) {
              det.title = runtime.title;
            }
            if (runtime.contentId) {
              det.h5pContentId = runtime.contentId;
            }
            if (runtime.exportEnabled && runtime.exportUrl) {
              det.h5pExportAvailable = true;
              det.h5pExportUrl = runtime.exportUrl;
            }
          }
        } catch {
          // MAIN world read optional.
        }

        if (det.slideRect && frameId !== 0) {
          det.slideRect = await adjustRectForCrossOriginIframe(
            tabId,
            frameId,
            det.frameUrl,
            det.slideRect
          );
        }

        candidates.push(det);
      }
    } catch {
      // Ignore unreachable frames.
    }
  }

  // Prefer detected frames with highest slide count and confidence
  const confidenceScore = { manual: 4, high: 3, medium: 2, low: 1 };
  candidates.sort((a, b) => {
    if (a.detected !== b.detected) return a.detected ? -1 : 1;
    if (confidenceScore[a.confidence] !== confidenceScore[b.confidence]) {
      return confidenceScore[b.confidence] - confidenceScore[a.confidence];
    }
    if (a.totalSlides !== b.totalSlides) {
      return b.totalSlides - a.totalSlides;
    }
    return (b.frameId > 0 ? 1 : 0) - (a.frameId > 0 ? 1 : 0);
  });

  const best = candidates[0];
  if (!best) {
    return {
      detected: false,
      confidence: 'low',
      platform: 'unknown',
      title: tab.title || 'Unknown Page',
      pageUrl: tab.url || '',
      frameId: 0,
      frameUrl: tab.url || '',
      isIframe: false,
      isCrossOriginIframe: false,
      totalSlides: 0,
      currentSlide: 0,
      hasPrevControl: false,
      hasNextControl: false,
      h5pExportAvailable: false,
      mediaSummary: { imageCount: 0, loadedImages: 0, brokenImages: 0, fontStatus: 'unknown' },
      warnings: ['No presentation detected in the active tab. Use Manual Region Picker if slides are visible.'],
      diagnostics: {
        matchedRootSelector: null,
        matchedStageSelector: null,
        matchedNextSelector: null,
        matchedPrevSelector: null,
        matchedCounterText: null,
        h5pRuntimeFound: false,
        iframeCount: 0,
        stageClipped: false,
        notes: [],
      },
    };
  }

  // If best is top frame (not detected) and has cross-origin iframe, return its warning cleanly
  // Prefer top-level Moodle tab title when iframe title is generic or empty
  const cleanTabTitle = (tab.title || '').replace(/\s*\|\s*[^|]+$/, '').trim();
  if (
    cleanTabTitle &&
    (!best.title ||
      best.title === 'Untitled Presentation' ||
      /^(h5p|embed|course presentation)$/i.test(best.title.trim()))
  ) {
    best.title = cleanTabTitle;
  }
  best.pageUrl = tab.url || best.pageUrl;

  return best;
}

async function captureVisibleTabRateLimited(windowId: number): Promise<string> {
  const now = Date.now();
  const minIntervalMs = 560; // Respect Chrome's MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (~2/sec)
  const wait = minIntervalMs - (now - lastCaptureVisibleTabAt);
  if (wait > 0) {
    await sleep(wait);
  }
  lastCaptureVisibleTabAt = Date.now();
  return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const resp = await fetch(dataUrl);
  return resp.blob();
}

async function navigateToTargetSlide(params: {
  tabId: number;
  frameId: number;
  currentSlide: number;
  targetSlide: number;
  settings: ExtensionSettings;
  session: CaptureSessionMetadata;
  controller: { cancelled: boolean; paused: boolean };
}): Promise<number> {
  const { tabId, frameId, targetSlide, settings, session, controller } = params;
  let current = params.currentSlide;

  if (current === targetSlide) return current;

  session.status = 'navigating-to-start';
  session.phaseMessage = `Navigating from slide ${current} to slide ${targetSlide}...`;
  session.updatedAt = Date.now();
  await saveActiveSession(session);
  broadcastSession(session);

  const maxHops = Math.abs(targetSlide - current) + 6;
  let hops = 0;

  while (current !== targetSlide && hops < maxHops) {
    if (controller.cancelled || controller.paused) {
      return current;
    }
    const direction = current > targetSlide ? 'prev' : 'next';
    const navResp = await sendToFrame(tabId, frameId, {
      type: 'CONTENT_NAVIGATE_STEP',
      direction,
      customSelectors: settings.customSelectors,
      maxWaitMs: settings.maxWaitPerSlideMs,
      settleDelayMs: settings.navigationDelayMs,
    });

    if (!navResp.ok || !('navigated' in navResp) || !navResp.navigated) {
      throw new Error(
        `Could not navigate ${direction} from slide ${current} toward slide ${targetSlide}: ${'reason' in navResp && navResp.reason ? navResp.reason : 'Navigation did not advance.'
        }`
      );
    }

    current = navResp.currentSlide;
    session.currentSlide = current;
    session.phaseMessage = `Navigating to start slide (${current} / ${targetSlide})...`;
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
    hops += 1;
  }

  if (current !== targetSlide) {
    throw new Error(`Expected to arrive at slide ${targetSlide}, but stopped at slide ${current}.`);
  }

  return current;
}

async function captureSingleSlide(params: {
  session: CaptureSessionMetadata;
  slideNumber: number;
  settings: ExtensionSettings;
  windowId: number;
  existingShaMap: Map<string, number>;
}): Promise<StoredSlideImage> {
  const { session, slideNumber, settings, windowId, existingShaMap } = params;
  const { tabId, frameId, manualRegion } = session;

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= settings.maxRetriesPerSlide; attempt += 1) {
    try {
      const prep = await sendToFrame(tabId, frameId, {
        type: 'CONTENT_PREPARE_SLIDE',
        customSelectors: settings.customSelectors,
        manualRegion,
        autoScroll: settings.autoScrollIntoView,
      });

      if (!prep.ok || !('slideRect' in prep)) {
        throw new Error(!prep.ok ? prep.error : 'Slide preparation failed.');
      }

      if (prep.currentSlide > 0 && prep.currentSlide !== slideNumber && session.totalSlides > 1) {
        throw new Error(
          `Slide mismatch before capture: expected slide ${slideNumber}, DOM reports slide ${prep.currentSlide}.`
        );
      }

      const adjustedRect = await adjustRectForCrossOriginIframe(
        tabId,
        frameId,
        session.frameUrl,
        prep.slideRect
      );

      const screenshotDataUrl = await captureVisibleTabRateLimited(windowId);

      await ensureOffscreenDocument();
      const cropResult = (await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_CROP_IMAGE',
        dataUrl: screenshotDataUrl,
        rect: adjustedRect,
        format: settings.imageFormat,
        quality: settings.imageQuality,
      } satisfies RuntimeMessage)) as
        | {
          ok: true;
          width: number;
          height: number;
          byteSize: number;
          sha256: string;
          dhash: string;
          thumbnailDataUrl: string;
          dataUrl: string;
        }
        | { ok: false; error: string };

      if (!cropResult?.ok) {
        throw new Error(cropResult?.error || 'Offscreen image cropping failed.');
      }

      const blob = await dataUrlToBlob(cropResult.dataUrl);
      const duplicateOfSlide = settings.detectDuplicates
        ? existingShaMap.get(cropResult.sha256)
        : undefined;

      if (!existingShaMap.has(cropResult.sha256)) {
        existingShaMap.set(cropResult.sha256, slideNumber);
      }

      const record: StoredSlideImage = {
        id: makeSlideRecordId(session.sessionId, slideNumber),
        sessionId: session.sessionId,
        slideNumber,
        filename: formatSlideFilename(slideNumber, settings.imageFormat),
        format: settings.imageFormat,
        width: cropResult.width,
        height: cropResult.height,
        byteSize: cropResult.byteSize,
        sha256: cropResult.sha256,
        dhash: cropResult.dhash,
        duplicateOfSlide,
        capturedAt: Date.now(),
        attempts: attempt,
        blob,
        thumbnailDataUrl: cropResult.thumbnailDataUrl,
      };

      await saveSlideImage(record);
      return record;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await appendLog(
        'warn',
        'capture',
        `Slide ${slideNumber} attempt ${attempt}/${settings.maxRetriesPerSlide} failed`,
        lastError.message
      );
      await sleep(350);
    }
  }

  throw lastError ?? new Error(`Failed to capture slide ${slideNumber}`);
}

async function runCaptureLoop(session: CaptureSessionMetadata): Promise<void> {
  const settings = await getSettings();
  const controller = { cancelled: false, paused: false, pauseReason: undefined as string | undefined };
  captureAbortController = controller;

  try {
    const tab = await chrome.tabs.get(session.tabId);
    if (!tab.active || typeof tab.windowId !== 'number') {
      throw new Error('Target presentation tab must be active and visible to capture slides.');
    }

    await injectContentScripts(session.tabId);
    await sendToFrame(session.tabId, session.frameId, {
      type: 'CONTENT_HIDE_TRANSIENT_UI',
      hide: true,
    });

    // Build SHA map from any already-captured slides (supports Resume!)
    const existingSlides = await getSlidesBySession(session.sessionId, false);
    const existingShaMap = new Map<string, number>();
    for (const item of existingSlides) {
      if (!existingShaMap.has(item.sha256)) {
        existingShaMap.set(item.sha256, item.slideNumber);
      }
    }

    // Determine next slide to capture
    const missingSlides = computeMissingSlides(
      session.startSlide,
      session.endSlide,
      session.capturedSlides
    );

    if (missingSlides.length === 0) {
      session.status = 'completed';
      session.completedAt = Date.now();
      session.phaseMessage = 'All slides already captured.';
      await saveActiveSession(session);
      broadcastSession(session);
      return;
    }

    const firstNeededSlide = missingSlides[0];

    // Check current slide in DOM
    const probe = await sendToFrame(session.tabId, session.frameId, {
      type: 'CONTENT_DETECT',
      customSelectors: settings.customSelectors,
      manualRegion: session.manualRegion,
    });
    const domSlide =
      probe.ok && 'detection' in probe && probe.detection.currentSlide > 0
        ? probe.detection.currentSlide
        : session.currentSlide;

    let currentDomSlide = domSlide;
    if (currentDomSlide !== firstNeededSlide && session.totalSlides > 1) {
      currentDomSlide = await navigateToTargetSlide({
        tabId: session.tabId,
        frameId: session.frameId,
        currentSlide: currentDomSlide,
        targetSlide: firstNeededSlide,
        settings,
        session,
        controller,
      });
    }

    if (controller.cancelled || controller.paused) {
      await finalizePausedOrCancelled(session, controller);
      return;
    }

    session.status = 'capturing';
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);

    for (let slideNum = firstNeededSlide; slideNum <= session.endSlide; slideNum += 1) {
      if (controller.cancelled || controller.paused) {
        await finalizePausedOrCancelled(session, controller);
        return;
      }

      if (session.capturedSlides.includes(slideNum)) {
        if (slideNum < session.endSlide) {
          currentDomSlide = await advanceOneSlideWithRetry(
            session,
            slideNum,
            settings,
            controller
          );
        }
        continue;
      }

      // Ensure tab is still active and visible
      const activeCheck = await chrome.tabs.get(session.tabId);
      if (!activeCheck.active) {
        controller.paused = true;
        controller.pauseReason =
          'Presentation tab became inactive. Focus the tab and click Resume.';
        await finalizePausedOrCancelled(session, controller);
        return;
      }

      session.currentSlide = slideNum;
      session.phaseMessage = `Capturing slide ${slideNum} of ${session.endSlide}...`;
      session.updatedAt = Date.now();
      await saveActiveSession(session);
      broadcastSession(session);

      try {
        const saved = await captureSingleSlide({
          session,
          slideNumber: slideNum,
          settings,
          windowId: activeCheck.windowId,
          existingShaMap,
        });

        delete session.failedSlides[slideNum];
        if (!session.capturedSlides.includes(slideNum)) {
          session.capturedSlides = [...session.capturedSlides, slideNum].sort((a, b) => a - b);
        }
        if (typeof saved.duplicateOfSlide === 'number') {
          session.duplicateSlides[slideNum] = saved.duplicateOfSlide;
        }
        session.updatedAt = Date.now();
        await saveActiveSession(session);
        broadcastSession(session);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        session.failedSlides[slideNum] = msg;
        session.status = 'paused';
        session.pauseReason = `Capture paused on slide ${slideNum}: ${msg}`;
        session.updatedAt = Date.now();
        await saveActiveSession(session);
        broadcastSession(session);
        await appendLog('error', 'capture', `Capture failed on slide ${slideNum}`, msg);
        return;
      }

      if (slideNum < session.endSlide) {
        if (controller.cancelled || controller.paused) {
          await finalizePausedOrCancelled(session, controller);
          return;
        }
        try {
          currentDomSlide = await advanceOneSlideWithRetry(
            session,
            slideNum,
            settings,
            controller
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          session.failedSlides[slideNum + 1] = msg;
          session.status = 'paused';
          session.pauseReason = `Navigation to slide ${slideNum + 1} failed: ${msg}`;
          session.updatedAt = Date.now();
          await saveActiveSession(session);
          broadcastSession(session);
          await appendLog('error', 'navigation', `Navigation failed after slide ${slideNum}`, msg);
          return;
        }
      }
    }

    // Restore original slide if requested and started from slide 1
    if (
      settings.restoreOriginalSlide &&
      session.initialSlideOnStart > 1 &&
      session.initialSlideOnStart !== session.endSlide &&
      session.totalSlides > 1
    ) {
      try {
        session.phaseMessage = `Restoring original slide ${session.initialSlideOnStart}...`;
        await saveActiveSession(session);
        broadcastSession(session);
        await navigateToTargetSlide({
          tabId: session.tabId,
          frameId: session.frameId,
          currentSlide: currentDomSlide,
          targetSlide: session.initialSlideOnStart,
          settings,
          session,
          controller,
        });
      } catch {
        // Non-fatal if restoration fails after all slides are safely saved.
      }
    }

    await sendToFrame(session.tabId, session.frameId, {
      type: 'CONTENT_HIDE_TRANSIENT_UI',
      hide: false,
    }).catch(() => undefined);

    session.status = 'completed';
    session.completedAt = Date.now();
    session.phaseMessage = `Completed: ${session.capturedSlides.length} slide(s) captured.`;
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
    await appendLog(
      'info',
      'capture',
      `Session completed (${session.capturedSlides.length} slides)`,
      session.title
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    session.status = 'error';
    session.errorMessage = msg;
    session.phaseMessage = `Error: ${msg}`;
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
    await appendLog('error', 'capture', 'Capture session terminated with error', msg);
  } finally {
    if (captureAbortController === controller) {
      captureAbortController = null;
    }
  }
}

async function advanceOneSlideWithRetry(
  session: CaptureSessionMetadata,
  fromSlide: number,
  settings: ExtensionSettings,
  controller: { cancelled: boolean; paused: boolean }
): Promise<number> {
  const expectedNext = fromSlide + 1;
  for (let attempt = 1; attempt <= settings.maxRetriesPerSlide; attempt += 1) {
    if (controller.cancelled || controller.paused) return fromSlide;
    const navResp = await sendToFrame(session.tabId, session.frameId, {
      type: 'CONTENT_NAVIGATE_STEP',
      direction: 'next',
      customSelectors: settings.customSelectors,
      maxWaitMs: settings.maxWaitPerSlideMs,
      settleDelayMs: settings.navigationDelayMs,
    });

    if (navResp.ok && 'navigated' in navResp && navResp.navigated) {
      if (navResp.currentSlide === expectedNext || navResp.changed) {
        return navResp.currentSlide || expectedNext;
      }
    }
    await sleep(300);
  }
  throw new Error(`Could not advance from slide ${fromSlide} to slide ${expectedNext}.`);
}

async function finalizePausedOrCancelled(
  session: CaptureSessionMetadata,
  controller: { cancelled: boolean; paused: boolean; pauseReason?: string }
): Promise<void> {
  await sendToFrame(session.tabId, session.frameId, {
    type: 'CONTENT_HIDE_TRANSIENT_UI',
    hide: false,
  }).catch(() => undefined);

  if (controller.cancelled) {
    session.status = 'cancelled';
    session.phaseMessage = 'Capture cancelled by user.';
  } else {
    session.status = 'paused';
    session.pauseReason = controller.pauseReason || 'Capture paused.';
    session.phaseMessage = session.pauseReason;
  }
  session.updatedAt = Date.now();
  await saveActiveSession(session);
  broadcastSession(session);
}

async function startCapture(options: CaptureRequestOptions): Promise<CaptureSessionMetadata> {
  if (captureAbortController) {
    throw new Error('A capture session is already running.');
  }

  if (options.mode === 'resume') {
    const existing = await getActiveSession();
    if (!existing) {
      throw new Error('No previous session found to resume.');
    }
    const activeTab = await getActiveTab();
    existing.tabId = activeTab.id!;
    existing.status = 'preparing';
    existing.pauseReason = undefined;
    existing.errorMessage = undefined;
    existing.updatedAt = Date.now();
    await saveActiveSession(existing);
    broadcastSession(existing);
    void runCaptureLoop(existing);
    return existing;
  }

  const tab = await getActiveTab();
  const detection = await scanActiveTab(options.manualRegion);
  if (!detection.detected && !options.manualRegion) {
    throw new Error('No H5P or slide presentation detected on this page.');
  }

  const settings = await getSettings();
  const totalSlides = Math.max(1, detection.totalSlides || 1);
  const currentSlide = Math.max(1, Math.min(totalSlides, detection.currentSlide || 1));

  let startSlide = 1;
  let endSlide = totalSlides;

  if (options.mode === 'from-current') {
    startSlide = currentSlide;
    endSlide = totalSlides;
  } else if (options.mode === 'range') {
    startSlide = Math.max(1, Math.min(totalSlides, options.rangeStart ?? 1));
    endSlide = Math.max(startSlide, Math.min(totalSlides, options.rangeEnd ?? totalSlides));
  }

  const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const session: CaptureSessionMetadata = {
    sessionId,
    tabId: tab.id!,
    frameId: options.targetFrameId ?? detection.frameId,
    pageUrl: detection.pageUrl,
    frameUrl: detection.frameUrl,
    title: detection.title,
    platform: detection.platform,
    totalSlides,
    startSlide,
    endSlide,
    initialSlideOnStart: currentSlide,
    currentSlide,
    status: 'preparing',
    phaseMessage: `Starting capture (${startSlide}–${endSlide})...`,
    capturedSlides: [],
    failedSlides: {},
    duplicateSlides: {},
    manualRegion: options.manualRegion,
    imageFormat: settings.imageFormat,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };

  await saveActiveSession(session);
  broadcastSession(session);
  await appendLog('info', 'capture', `Started session ${sessionId}`, `${session.title} (${startSlide}-${endSlide})`);
  void runCaptureLoop(session);
  return session;
}

async function triggerExportDownload(params: {
  kind: 'pdf' | 'zip' | 'both';
  sessionId: string;
  fallbackSession?: CaptureSessionMetadata;
  pageMode: PdfPageMode;
  marginPt: number;
  includePdfInZip: boolean;
}): Promise<{ files: string[]; slideCount: number; pdfPageCount: number }> {
  const stored = await getActiveSession();
  const session =
    stored && stored.sessionId === params.sessionId
      ? stored
      : params.fallbackSession && params.fallbackSession.sessionId === params.sessionId
        ? params.fallbackSession
        : stored;

  if (!session) {
    throw new Error('Active capture session not found for export.');
  }

  await ensureOffscreenDocument();
  const res = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_BUILD_EXPORT',
    kind: params.kind,
    session,
    pageMode: params.pageMode,
    marginPt: params.marginPt,
    includePdfInZip: params.includePdfInZip,
  } satisfies RuntimeMessage)) as
    | {
      ok: true;
      exports: Array<{ url: string; filename: string; pageCount?: number }>;
      slideCount: number;
      pdfPageCount: number;
    }
    | { ok: false; error: string };

  if (!res?.ok) {
    throw new Error(res?.error || 'Export build failed.');
  }

  const downloadedNames: string[] = [];
  for (const item of res.exports) {
    try {
      const downloadId = await chrome.downloads.download({
        url: item.url,
        filename: item.filename,
        conflictAction: 'uniquify',
        saveAs: false,
      });
      if (typeof downloadId === 'number') {
        pendingDownloadUrlRevokes.set(downloadId, item.url);
      }
    } catch {
      // Fallback: convert blob URL to data URL via fetch in offscreen/SW if blob download is blocked
      const blobResp = await fetch(item.url);
      const blob = await blobResp.blob();
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const chunkSize = 0x8000;
      let binary = '';
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const dataUrl = `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
      await chrome.downloads.download({
        url: dataUrl,
        filename: item.filename,
        conflictAction: 'uniquify',
        saveAs: false,
      });
      chrome.runtime.sendMessage({ type: 'OFFSCREEN_REVOKE_URL', url: item.url }).catch(() => undefined);
    }
    downloadedNames.push(item.filename);
  }

  return {
    files: downloadedNames,
    slideCount: res.slideCount,
    pdfPageCount: res.pdfPageCount,
  };
}

async function exportIndividualFiles(sessionId: string): Promise<number> {
  const session = await getActiveSession();
  if (!session || session.sessionId !== sessionId) {
    throw new Error('Session not found.');
  }
  const slides = await getSlidesBySession(sessionId, false);
  const folder = sanitizeFolderName(session.title, 'Presentation');
  let count = 0;

  for (const slide of slides) {
    const buf = await slide.blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const dataUrl = `data:${slide.blob.type || 'image/png'};base64,${btoa(binary)}`;
    await chrome.downloads.download({
      url: dataUrl,
      filename: `${folder}/${slide.filename}`,
      conflictAction: 'uniquify',
      saveAs: false,
    });
    count += 1;
  }
  return count;
}

// Pause cleanly if the user switches tabs, closes the tab, or changes window focus during capture
chrome.tabs.onActivated.addListener((activeInfo) => {
  void (async () => {
    const session = await getActiveSession();
    if (
      session &&
      captureAbortController &&
      activeInfo.tabId !== session.tabId &&
      (session.status === 'capturing' || session.status === 'navigating-to-start')
    ) {
      captureAbortController.paused = true;
      captureAbortController.pauseReason =
        'Paused because you switched to another tab. Return to the presentation tab and click Resume.';
    }
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  void (async () => {
    const session = await getActiveSession();
    if (
      session &&
      captureAbortController &&
      tabId === session.tabId &&
      changeInfo.status === 'loading' &&
      (session.status === 'capturing' || session.status === 'navigating-to-start')
    ) {
      captureAbortController.paused = true;
      captureAbortController.pauseReason =
        'Paused because the presentation page reloaded or navigated.';
    }
  })();
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
    const url = pendingDownloadUrlRevokes.get(delta.id);
    if (url) {
      pendingDownloadUrlRevokes.delete(delta.id);
      chrome.runtime.sendMessage({ type: 'OFFSCREEN_REVOKE_URL', url }).catch(() => undefined);
    }
  }
});

async function buildThumbnailInWorker(blob: Blob): Promise<string> {
  try {
    const bmp = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, 320 / Math.max(1, bmp.width));
      const tw = Math.max(1, Math.round(bmp.width * scale));
      const th = Math.max(1, Math.round(bmp.height * scale));
      const canvas = new OffscreenCanvas(tw, th);
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(bmp, 0, 0, tw, th);
      const thumbBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
      const buf = await thumbBlob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const chunkSize = 0x8000;
      let binary = '';
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      return `data:image/jpeg;base64,${btoa(binary)}`;
    } finally {
      bmp.close();
    }
  } catch {
    return '';
  }
}

function inferImageFormat(mimeType: string): ImageFormat {
  const m = mimeType.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpeg';
  if (m.includes('webp')) return 'webp';
  return 'png';
}

async function extractAllPageImages(): Promise<{
  images: ExtractedPageImage[];
  title: string;
  pageUrl: string;
}> {
  const tab = await getActiveTab();
  const tabId = tab.id!;
  const frameIds = await injectContentScripts(tabId);
  const byUrl = new Map<string, ExtractedPageImage>();

  for (const frameId of frameIds) {
    try {
      const resp = await sendToFrame(tabId, frameId, { type: 'CONTENT_EXTRACT_IMAGES' });
      if (resp.ok && 'images' in resp) {
        for (const img of resp.images) {
          const item = { ...img, frameId };
          const prev = byUrl.get(item.url);
          if (!prev) {
            byUrl.set(item.url, item);
          } else {
            if (
              typeof item.slideNumber === 'number' &&
              (typeof prev.slideNumber !== 'number' || item.slideNumber < prev.slideNumber)
            ) {
              prev.slideNumber = item.slideNumber;
            }
            if (item.width > prev.width) prev.width = item.width;
            if (item.height > prev.height) prev.height = item.height;
          }
        }
      }
    } catch {
      // Ignore unreachable frame.
    }
  }

  const images = Array.from(byUrl.values()).sort((a, b) => {
    const sa = typeof a.slideNumber === 'number' ? a.slideNumber : Number.MAX_SAFE_INTEGER;
    const sb = typeof b.slideNumber === 'number' ? b.slideNumber : Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.orderIndex - b.orderIndex;
  });

  const cleanTitle = (tab.title || 'Presentation').replace(/\s*\|\s*[^|]+$/, '').trim();
  return {
    images,
    title: cleanTitle || 'Presentation',
    pageUrl: tab.url || '',
  };
}

async function saveRawFetchedImageAsSlide(params: {
  sessionId: string;
  tabId: number;
  frameId: number;
  imageUrl: string;
  slideNumber: number;
  existingShaMap: Map<string, number>;
}): Promise<StoredSlideImage> {
  const { sessionId, tabId, frameId, imageUrl, slideNumber, existingShaMap } = params;
  const fetched = await sendToFrame(tabId, frameId, {
    type: 'CONTENT_FETCH_IMAGE_DATA_URL',
    url: imageUrl,
  });

  if (!fetched.ok || !('dataUrl' in fetched)) {
    throw new Error(!fetched.ok ? fetched.error : 'Failed to fetch image from page.');
  }

  const blob = await dataUrlToBlob(fetched.dataUrl);
  const buf = await blob.arrayBuffer();
  const sha256 = await sha256Hex(buf);
  const format = inferImageFormat(fetched.mimeType);
  const thumbnailDataUrl = await buildThumbnailInWorker(blob);

  const duplicateOfSlide = existingShaMap.get(sha256);
  if (!existingShaMap.has(sha256)) {
    existingShaMap.set(sha256, slideNumber);
  }

  const record: StoredSlideImage = {
    id: makeSlideRecordId(sessionId, slideNumber),
    sessionId,
    slideNumber,
    filename: formatSlideFilename(slideNumber, format),
    format,
    width: fetched.width,
    height: fetched.height,
    byteSize: blob.size,
    sha256,
    dhash: '0000000000000000',
    duplicateOfSlide,
    capturedAt: Date.now(),
    attempts: 1,
    blob,
    thumbnailDataUrl,
  };

  await saveSlideImage(record);
  return record;
}

async function importExtractedImagesSession(params: {
  images: ExtractedPageImage[];
  title: string;
  pageUrl: string;
}): Promise<CaptureSessionMetadata> {
  const tab = await getActiveTab();
  const tabId = tab.id!;
  await injectContentScripts(tabId);

  const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const total = params.images.length;
  const session: CaptureSessionMetadata = {
    sessionId,
    tabId,
    frameId: params.images[0]?.frameId ?? 0,
    pageUrl: params.pageUrl || tab.url || '',
    frameUrl: params.pageUrl || tab.url || '',
    title: params.title || 'Extracted_Images',
    platform: 'generic-presentation',
    totalSlides: total,
    startSlide: 1,
    endSlide: total,
    initialSlideOnStart: 1,
    currentSlide: 1,
    status: 'capturing',
    phaseMessage: `Extracting ${total} raw image(s)...`,
    capturedSlides: [],
    failedSlides: {},
    duplicateSlides: {},
    imageFormat: 'png',
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };

  await saveActiveSession(session);
  broadcastSession(session);

  const shaMap = new Map<string, number>();
  for (let i = 0; i < total; i += 1) {
    const slideNum = i + 1;
    const item = params.images[i];
    session.currentSlide = slideNum;
    session.phaseMessage = `Downloading raw image ${slideNum} of ${total}...`;
    try {
      const saved = await saveRawFetchedImageAsSlide({
        sessionId,
        tabId,
        frameId: item.frameId,
        imageUrl: item.url,
        slideNumber: slideNum,
        existingShaMap: shaMap,
      });
      session.capturedSlides.push(slideNum);
      if (typeof saved.duplicateOfSlide === 'number') {
        session.duplicateSlides[slideNum] = saved.duplicateOfSlide;
      }
    } catch (err) {
      session.failedSlides[slideNum] = err instanceof Error ? err.message : String(err);
    }
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
  }

  session.status = 'completed';
  session.completedAt = Date.now();
  session.phaseMessage = `Extracted ${session.capturedSlides.length} raw image(s).`;
  session.updatedAt = Date.now();
  await saveActiveSession(session);
  broadcastSession(session);
  return session;
}

async function runAutoExtractSlidesLoop(
  session: CaptureSessionMetadata,
  minWidth: number,
  minHeight: number
): Promise<void> {
  const settings = await getSettings();
  const controller = { cancelled: false, paused: false, pauseReason: undefined as string | undefined };
  captureAbortController = controller;

  try {
    await injectContentScripts(session.tabId);
    const existingShaMap = new Map<string, number>();

    if (session.currentSlide !== 1 && session.totalSlides > 1) {
      await navigateToTargetSlide({
        tabId: session.tabId,
        frameId: session.frameId,
        currentSlide: session.currentSlide,
        targetSlide: 1,
        settings,
        session,
        controller,
      });
    }

    if (controller.cancelled || controller.paused) {
      await finalizePausedOrCancelled(session, controller);
      return;
    }

    session.status = 'capturing';
    await saveActiveSession(session);
    broadcastSession(session);

    for (let slideNum = 1; slideNum <= session.endSlide; slideNum += 1) {
      if (controller.cancelled || controller.paused) {
        await finalizePausedOrCancelled(session, controller);
        return;
      }

      session.currentSlide = slideNum;
      session.phaseMessage = `Extracting slide ${slideNum} of ${session.endSlide} (raw image)...`;
      session.updatedAt = Date.now();
      await saveActiveSession(session);
      broadcastSession(session);

      await sendToFrame(session.tabId, session.frameId, {
        type: 'CONTENT_WAIT_READY',
        customSelectors: settings.customSelectors,
        maxWaitMs: settings.maxWaitPerSlideMs,
        settleDelayMs: settings.navigationDelayMs,
      });

      const extractResp = await sendToFrame(session.tabId, session.frameId, {
        type: 'CONTENT_EXTRACT_IMAGES',
      });

      let saved: StoredSlideImage | null = null;
      if (extractResp.ok && 'images' in extractResp) {
        const candidates = extractResp.images
          .filter(
            (img) =>
              img.slideNumber === slideNum &&
              img.width >= minWidth &&
              img.height >= minHeight
          )
          .sort((a, b) => b.width * b.height - a.width * a.height);

        const bestImg = candidates[0];
        if (bestImg) {
          saved = await saveRawFetchedImageAsSlide({
            sessionId: session.sessionId,
            tabId: session.tabId,
            frameId: session.frameId,
            imageUrl: bestImg.url,
            slideNumber: slideNum,
            existingShaMap,
          });
        }
      }

      // Fallback to clean cropped visual capture if this specific slide has no single raw image
      if (!saved) {
        const tab = await chrome.tabs.get(session.tabId);
        if (tab.active) {
          saved = await captureSingleSlide({
            session,
            slideNumber: slideNum,
            settings,
            windowId: tab.windowId,
            existingShaMap,
          });
        } else {
          session.failedSlides[slideNum] =
            'Slide had no raw image and tab was inactive for visual fallback.';
        }
      }

      if (saved) {
        delete session.failedSlides[slideNum];
        if (!session.capturedSlides.includes(slideNum)) {
          session.capturedSlides = [...session.capturedSlides, slideNum].sort((a, b) => a - b);
        }
        if (typeof saved.duplicateOfSlide === 'number') {
          session.duplicateSlides[slideNum] = saved.duplicateOfSlide;
        }
      }

      session.updatedAt = Date.now();
      await saveActiveSession(session);
      broadcastSession(session);

      if (slideNum < session.endSlide) {
        await advanceOneSlideWithRetry(session, slideNum, settings, controller);
      }
    }

    session.status = 'completed';
    session.completedAt = Date.now();
    session.phaseMessage = `Completed: ${session.capturedSlides.length} clean slide(s) ready for PDF/ZIP.`;
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
  } catch (err) {
    session.status = 'error';
    session.errorMessage = err instanceof Error ? err.message : String(err);
    session.phaseMessage = `Error: ${session.errorMessage}`;
    session.updatedAt = Date.now();
    await saveActiveSession(session);
    broadcastSession(session);
  } finally {
    if (captureAbortController === controller) {
      captureAbortController = null;
    }
  }
}

async function startAutoExtractSlideImages(
  minWidth: number,
  minHeight: number
): Promise<CaptureSessionMetadata> {
  if (captureAbortController) {
    throw new Error('A capture session is already running.');
  }
  const tab = await getActiveTab();
  const detection = await scanActiveTab();
  if (!detection.detected) {
    throw new Error('No presentation detected on this page.');
  }
  const totalSlides = Math.max(1, detection.totalSlides || 1);
  const currentSlide = Math.max(1, Math.min(totalSlides, detection.currentSlide || 1));
  const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const session: CaptureSessionMetadata = {
    sessionId,
    tabId: tab.id!,
    frameId: detection.frameId,
    pageUrl: detection.pageUrl,
    frameUrl: detection.frameUrl,
    title: detection.title,
    platform: detection.platform,
    totalSlides,
    startSlide: 1,
    endSlide: totalSlides,
    initialSlideOnStart: currentSlide,
    currentSlide,
    status: 'preparing',
    phaseMessage: `Starting raw slide image extraction (1–${totalSlides})...`,
    capturedSlides: [],
    failedSlides: {},
    duplicateSlides: {},
    imageFormat: 'png',
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };

  await saveActiveSession(session);
  broadcastSession(session);
  void runAutoExtractSlidesLoop(session, minWidth, minHeight);
  return session;
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (
    !message ||
    typeof message.type !== 'string' ||
    (!message.type.startsWith('BG_') && message.type !== 'CONTENT_MANUAL_REGION_SELECTED')
  ) {
    return false;
  }

  const handle = async () => {
    try {
      switch (message.type) {
        case 'BG_SCAN_ACTIVE_TAB': {
          const detection = await scanActiveTab(message.manualRegion);
          return { ok: true, detection };
        }

        case 'BG_EXTRACT_PAGE_IMAGES': {
          const result = await extractAllPageImages();
          return { ok: true, ...result };
        }

        case 'BG_IMPORT_EXTRACTED_IMAGES': {
          const session = await importExtractedImagesSession({
            images: message.images,
            title: message.title,
            pageUrl: message.pageUrl,
          });
          return { ok: true, session };
        }

        case 'BG_AUTO_EXTRACT_SLIDE_IMAGES': {
          const session = await startAutoExtractSlideImages(
            message.minWidth,
            message.minHeight
          );
          return { ok: true, session };
        }

        case 'BG_REQUEST_FRAME_PERMISSION': {
          const granted = await chrome.permissions.request({
            origins: [message.originPattern],
          });
          return { ok: true, granted };
        }

        case 'BG_START_CAPTURE': {
          const session = await startCapture(message.options);
          return { ok: true, session };
        }

        case 'BG_PAUSE_CAPTURE': {
          if (captureAbortController) {
            captureAbortController.paused = true;
            captureAbortController.pauseReason = message.reason || 'Paused by user.';
          } else {
            const session = await getActiveSession();
            if (session && session.status === 'capturing') {
              session.status = 'paused';
              session.pauseReason = message.reason || 'Paused by user.';
              await saveActiveSession(session);
              broadcastSession(session);
            }
          }
          return { ok: true };
        }

        case 'BG_RESUME_CAPTURE': {
          const session = await startCapture({ mode: 'resume' });
          return { ok: true, session };
        }

        case 'BG_CANCEL_CAPTURE': {
          if (captureAbortController) {
            captureAbortController.cancelled = true;
          } else {
            const session = await getActiveSession();
            if (session) {
              session.status = 'cancelled';
              session.phaseMessage = 'Capture cancelled.';
              await saveActiveSession(session);
              broadcastSession(session);
            }
          }
          return { ok: true };
        }

        case 'BG_RETRY_FAILED_SLIDE': {
          const session = await getActiveSession();
          if (!session) throw new Error('No active session.');
          const settings = await getSettings();
          const tab = await chrome.tabs.get(session.tabId);
          if (!tab.active) {
            throw new Error('Please switch back to the presentation tab before retrying.');
          }
          await injectContentScripts(session.tabId);
          const probe = await sendToFrame(session.tabId, session.frameId, {
            type: 'CONTENT_DETECT',
            customSelectors: settings.customSelectors,
            manualRegion: session.manualRegion,
          });
          const domSlide =
            probe.ok && 'detection' in probe && probe.detection.currentSlide > 0
              ? probe.detection.currentSlide
              : session.currentSlide;

          if (domSlide !== message.slideNumber && session.totalSlides > 1) {
            await navigateToTargetSlide({
              tabId: session.tabId,
              frameId: session.frameId,
              currentSlide: domSlide,
              targetSlide: message.slideNumber,
              settings,
              session,
              controller: { cancelled: false, paused: false },
            });
          }

          const existingSlides = await getSlidesBySession(session.sessionId, false);
          const shaMap = new Map<string, number>();
          existingSlides.forEach((s) => shaMap.set(s.sha256, s.slideNumber));

          const saved = await captureSingleSlide({
            session,
            slideNumber: message.slideNumber,
            settings,
            windowId: tab.windowId,
            existingShaMap: shaMap,
          });
          delete session.failedSlides[message.slideNumber];
          if (!session.capturedSlides.includes(message.slideNumber)) {
            session.capturedSlides = [...session.capturedSlides, message.slideNumber].sort(
              (a, b) => a - b
            );
          }
          if (typeof saved.duplicateOfSlide === 'number') {
            session.duplicateSlides[message.slideNumber] = saved.duplicateOfSlide;
          }
          const remainingMissing = computeMissingSlides(
            session.startSlide,
            session.endSlide,
            session.capturedSlides
          );
          if (remainingMissing.length === 0) {
            session.status = 'completed';
            session.pauseReason = undefined;
            session.phaseMessage = `Completed: ${session.capturedSlides.length} slide(s) captured.`;
          }
          session.updatedAt = Date.now();
          await saveActiveSession(session);
          broadcastSession(session);
          return { ok: true, session };
        }

        case 'BG_CLEAR_SESSION': {
          const session = await getActiveSession();
          const idToDelete = message.sessionId ?? session?.sessionId;
          if (idToDelete) {
            await deleteSessionSlides(idToDelete);
          }
          await saveActiveSession(null);
          broadcastSession(null);
          return { ok: true };
        }

        case 'BG_GET_STATUS': {
          const session = await getActiveSession();
          return { ok: true, session, buildId: EXTENSION_BUILD_ID };
        }

        case 'BG_START_MANUAL_PICKER': {
          const tab = await getActiveTab();
          const frameIds = await injectContentScripts(tab.id!);
          const targetFrameId =
            typeof message.frameId === 'number' && frameIds.includes(message.frameId)
              ? message.frameId
              : 0;
          await sendToFrame(tab.id!, targetFrameId, { type: 'CONTENT_START_MANUAL_PICKER' });
          return { ok: true };
        }

        case 'CONTENT_MANUAL_REGION_SELECTED': {
          // Persist manual region selection in local storage so popup receives it when reopened
          await chrome.storage.local.set({
            lms_slide_saver_pending_manual_region: message.manualRegion,
          });
          return { ok: true };
        }

        case 'BG_EXPORT_PDF': {
          const result = await triggerExportDownload({
            kind: 'pdf',
            sessionId: message.sessionId,
            fallbackSession: message.session,
            pageMode: message.pageMode,
            marginPt: message.marginPt,
            includePdfInZip: false,
          });
          return { ok: true, ...result };
        }

        case 'BG_EXPORT_ZIP': {
          const result = await triggerExportDownload({
            kind: 'zip',
            sessionId: message.sessionId,
            fallbackSession: message.session,
            pageMode: message.pageMode,
            marginPt: message.marginPt,
            includePdfInZip: message.includePdf,
          });
          return { ok: true, ...result };
        }

        case 'BG_EXPORT_BOTH': {
          const result = await triggerExportDownload({
            kind: 'both',
            sessionId: message.sessionId,
            fallbackSession: message.session,
            pageMode: message.pageMode,
            marginPt: message.marginPt,
            includePdfInZip: message.includePdfInZip,
          });
          return { ok: true, ...result };
        }

        case 'BG_EXPORT_INDIVIDUAL_FILES': {
          const count = await exportIndividualFiles(message.sessionId);
          return { ok: true, count };
        }

        default:
          return { ok: false, error: 'Unsupported background message type.' };
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  void handle().then(sendResponse);
  return true;
});
