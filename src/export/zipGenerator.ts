import JSZip from 'jszip';
import { computeMissingSlides, sanitizeFolderName } from '@/shared/utils';
import type { CaptureSessionMetadata, StoredSlideImage, ZipManifest } from '@/shared/types';

export interface GeneratedZipResult {
  blob: Blob;
  manifest: ZipManifest;
  fileCount: number;
}

export async function generateSlidesZip(params: {
  session: CaptureSessionMetadata;
  slides: StoredSlideImage[];
  pdfBytes?: Uint8Array;
}): Promise<GeneratedZipResult> {
  const { session, slides, pdfBytes } = params;
  const ordered = [...slides]
    .filter((s) => !s.removed)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  if (ordered.length === 0) {
    throw new Error('No captured slides are available to export as ZIP.');
  }

  const zip = new JSZip();
  const rootFolder = zip.folder('Presentation_Images');
  if (!rootFolder) {
    throw new Error('Failed to initialize Presentation_Images folder inside ZIP.');
  }

  const capturedNumbers = ordered.map((s) => s.slideNumber);
  const missingSlides = computeMissingSlides(
    session.startSlide,
    session.endSlide,
    capturedNumbers
  );

  const duplicateFlags = ordered
    .filter((s) => typeof s.duplicateOfSlide === 'number')
    .map((s) => ({
      slideNumber: s.slideNumber,
      matchesSlide: s.duplicateOfSlide as number,
    }));

  for (const slide of ordered) {
    rootFolder.file(slide.filename, slide.blob, { binary: true });
  }

  const manifest: ZipManifest = {
    generator: 'LMS Slide Saver',
    version: '1.0.0',
    presentationTitle: session.title,
    originalUrl: session.pageUrl,
    captureDate: new Date().toISOString(),
    totalSlides: session.totalSlides,
    expectedRange: {
      start: session.startSlide,
      end: session.endSlide,
    },
    capturedCount: ordered.length,
    successfullyCapturedSlides: capturedNumbers,
    missingSlides,
    duplicateFlags,
    images: ordered.map((s) => ({
      slideNumber: s.slideNumber,
      filename: s.filename,
      format: s.format,
      width: s.width,
      height: s.height,
      byteSize: s.byteSize,
      sha256: s.sha256,
    })),
  };

  rootFolder.file('manifest.json', JSON.stringify(manifest, null, 2));

  if (pdfBytes) {
    const safeTitle = sanitizeFolderName(session.title, 'Presentation');
    zip.file(`${safeTitle}.pdf`, pdfBytes, { binary: true });
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });

  return {
    blob,
    manifest,
    fileCount: ordered.length + 1 + (pdfBytes ? 1 : 0),
  };
}
