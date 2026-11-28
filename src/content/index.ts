import type { ContentScriptRequest, ContentScriptResponse } from '@/shared/messages';
import { runDetectionInDocument } from './detector';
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
