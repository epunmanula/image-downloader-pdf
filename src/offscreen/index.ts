import { generateSlidesPdf } from '@/export/pdfGenerator';
import { generateSlidesZip } from '@/export/zipGenerator';
import type { RuntimeMessage } from '@/shared/messages';
import { formatSlideFilename, sanitizeFolderName } from '@/shared/utils';
import { getSlidesBySession } from '@/storage/indexedDb';
import { getActiveSession } from '@/storage/settings';
import { cropAndAnalyzeScreenshot } from './imageProcessor';

const createdUrls = new Set<string>();

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (
    !message ||
    typeof message.type !== 'string' ||
    !message.type.startsWith('OFFSCREEN_')
  ) {
    return false;
  }

  const handle = async () => {
    try {
      if (message.type === 'OFFSCREEN_CROP_IMAGE') {
        const processed = await cropAndAnalyzeScreenshot({
          screenshotDataUrl: message.dataUrl,
          rect: message.rect,
          format: message.format,
          quality: message.quality,
        });

        // Note: Background tells us sessionId & slideNumber? Or we return lightweight fields?
        // Wait: to keep messaging 100% JSON-safe and avoid Blob serialization,
        // offscreen saves directly to IndexedDB if sessionId/slideNumber are provided,
        // OR wait: let's extend the message or save in a dedicated message!
        return {
          ok: true,
          width: processed.width,
          height: processed.height,
          byteSize: processed.byteSize,
          sha256: processed.sha256,
          dhash: processed.dhash,
          thumbnailDataUrl: processed.thumbnailDataUrl,
          // Temporary fallback: encode blob only if caller didn't pass save metadata
          dataUrl: await blobToDataUrl(processed.blob),
        };
      }

      if (message.type === 'OFFSCREEN_BUILD_EXPORT') {
        const session = await getActiveSession();
        if (!session || session.sessionId !== message.sessionId) {
          throw new Error('Active capture session not found for export.');
        }

        const slides = await getSlidesBySession(message.sessionId, false);
        if (slides.length === 0) {
          throw new Error('No captured slides found in IndexedDB.');
        }

        const safeTitle = sanitizeFolderName(session.title, 'Presentation');
        const exports: Array<{ url: string; filename: string; pageCount?: number }> = [];

        let pdfBytes: Uint8Array | undefined;
        let pdfPageCount = 0;

        if (
          message.kind === 'pdf' ||
          message.kind === 'both' ||
          (message.kind === 'zip' && message.includePdfInZip)
        ) {
          const pdfResult = await generateSlidesPdf({
            slides,
            title: session.title,
            pageMode: message.pageMode,
            marginPt: message.marginPt,
          });
          pdfBytes = pdfResult.bytes;
          pdfPageCount = pdfResult.pageCount;

          if (message.kind === 'pdf' || message.kind === 'both') {
            const pdfBlob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
            const pdfUrl = URL.createObjectURL(pdfBlob);
            createdUrls.add(pdfUrl);
            exports.push({
              url: pdfUrl,
              filename: `${safeTitle}.pdf`,
              pageCount: pdfPageCount,
            });
          }
        }

        if (message.kind === 'zip' || message.kind === 'both') {
          const zipResult = await generateSlidesZip({
            session,
            slides,
            pdfBytes: message.includePdfInZip ? pdfBytes : undefined,
          });
          const zipUrl = URL.createObjectURL(zipResult.blob);
          createdUrls.add(zipUrl);
          exports.push({
            url: zipUrl,
            filename: `${safeTitle}_Images.zip`,
          });
        }

        return { ok: true, exports, slideCount: slides.length, pdfPageCount };
      }

      if (message.type === 'OFFSCREEN_REVOKE_URL') {
        if (createdUrls.has(message.url)) {
          URL.revokeObjectURL(message.url);
          createdUrls.delete(message.url);
        }
        return { ok: true };
      }

      return { ok: false, error: 'Unknown offscreen message' };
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

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

// Keep unused helper reference clean if needed by future extensions
void formatSlideFilename;
