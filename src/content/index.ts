import type { ContentScriptRequest, ContentScriptResponse } from '@/shared/messages';
import { runDetectionInDocument } from './detector';
import { extractImagesFromDocument } from './imageExtractor';
import { cancelManualPicker, startManualPicker } from './manualPicker';
import {
  navigateSlideStep,
  prepareSlideForCapture,
  toggleTransientUiVisibility,
  waitForDomStabilization,
  waitForFontsAndImages,
} from './navigation';
import { resolvePresentationDom } from './detector';

declare global {
  interface Window {
    __LMS_SLIDE_SAVER_CONTENT_LOADED__?: boolean;
  }
}

if (!window.__LMS_SLIDE_SAVER_CONTENT_LOADED__) {
  window.__LMS_SLIDE_SAVER_CONTENT_LOADED__ = true;

  const frameIdGuess = window === window.top ? 0 : -1;

  chrome.runtime.onMessage.addListener(
    (
      message: ContentScriptRequest,
      _sender,
      sendResponse: (response: ContentScriptResponse) => void
    ) => {
      if (
        !message ||
        typeof message.type !== 'string' ||
        !message.type.startsWith('CONTENT_')
      ) {
        return false;
      }

      const handle = async (): Promise<ContentScriptResponse> => {
        try {
          switch (message.type) {
            case 'CONTENT_DETECT': {
              const detection = runDetectionInDocument(
                document,
                frameIdGuess,
                message.customSelectors,
                message.manualRegion
              );
              return { ok: true, detection };
            }

            case 'CONTENT_PREPARE_SLIDE': {
              const prep = await prepareSlideForCapture(
                document,
                message.customSelectors,
                message.manualRegion,
                message.autoScroll
              );
              return { ok: true, ...prep };
            }

            case 'CONTENT_NAVIGATE_STEP': {
              const nav = await navigateSlideStep(
                document,
                message.direction,
                message.customSelectors,
                message.maxWaitMs,
                message.settleDelayMs
              );
              return { ok: true, ...nav };
            }

            case 'CONTENT_WAIT_READY': {
              const resolved = resolvePresentationDom(document, message.customSelectors);
              const target = resolved.activeSlide ?? resolved.stage ?? document.body;
              await waitForDomStabilization(target, message.settleDelayMs, message.maxWaitMs);
              await waitForFontsAndImages(target, message.maxWaitMs);
              const prep = await prepareSlideForCapture(
                document,
                message.customSelectors,
                undefined,
                false,
                message.maxWaitMs
              );
              return { ok: true, ...prep };
            }

            case 'CONTENT_EXTRACT_IMAGES': {
              const images = extractImagesFromDocument(document, frameIdGuess);
              return { ok: true, images };
            }

            case 'CONTENT_FETCH_IMAGE_DATA_URL': {
              let dataUrl = message.url;
              let mimeType = 'image/png';
              if (!message.url.startsWith('data:')) {
                const resp = await fetch(message.url, { credentials: 'include' });
                if (!resp.ok) {
                  throw new Error(`HTTP ${resp.status} fetching ${message.url}`);
                }
                const blob = await resp.blob();
                mimeType = blob.type || mimeType;
                dataUrl = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result));
                  reader.onerror = () => reject(reader.error ?? new Error('Failed to read image blob'));
                  reader.readAsDataURL(blob);
                });
              } else {
                const m = dataUrl.match(/^data:([^;]+);/);
                if (m?.[1]) mimeType = m[1];
              }
              // Measure actual natural image dimensions
              const dims = await new Promise<{ width: number; height: number }>((resolve) => {
                const img = new Image();
                img.onload = () => resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
                img.onerror = () => resolve({ width: 1, height: 1 });
                img.src = dataUrl;
              });
              return { ok: true, dataUrl, mimeType, width: dims.width, height: dims.height };
            }

            case 'CONTENT_START_MANUAL_PICKER': {
              startManualPicker(
                frameIdGuess,
                (manualRegion) => {
                  chrome.runtime
                    .sendMessage({ type: 'CONTENT_MANUAL_REGION_SELECTED', manualRegion })
                    .catch(() => undefined);
                },
                () => {
                  chrome.runtime
                    .sendMessage({ type: 'CONTENT_MANUAL_PICKER_CANCELLED' })
                    .catch(() => undefined);
                }
              );
              return {
                ok: true,
                detection: runDetectionInDocument(document, frameIdGuess),
              };
            }

            case 'CONTENT_CANCEL_MANUAL_PICKER': {
              cancelManualPicker();
              return {
                ok: true,
                detection: runDetectionInDocument(document, frameIdGuess),
              };
            }

            case 'CONTENT_HIDE_TRANSIENT_UI': {
              toggleTransientUiVisibility(document, message.hide);
              return {
                ok: true,
                detection: runDetectionInDocument(document, frameIdGuess),
              };
            }

            default:
              return { ok: false, error: 'Unsupported content script command.' };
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
    }
  );
}
