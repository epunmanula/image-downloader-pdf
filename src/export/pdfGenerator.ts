import { PDFDocument } from 'pdf-lib';
import type { PdfPageMode, StoredSlideImage } from '@/shared/types';

const A4_LANDSCAPE_WIDTH = 841.89;
const A4_LANDSCAPE_HEIGHT = 595.28;

async function convertBlobToPngBytes(blob: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create OffscreenCanvas context for WebP conversion.');
    }
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export interface GeneratedPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  slideNumbers: number[];
}

export async function generateSlidesPdf(params: {
  slides: StoredSlideImage[];
  title: string;
  pageMode: PdfPageMode;
  marginPt: number;
}): Promise<GeneratedPdfResult> {
  const { slides, title, pageMode, marginPt } = params;
  const ordered = [...slides]
    .filter((s) => !s.removed)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  if (ordered.length === 0) {
    throw new Error('No captured slides are available to generate a PDF.');
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title || 'LMS Presentation Slides');
  pdfDoc.setCreator('LMS Slide Saver');
  pdfDoc.setProducer('LMS Slide Saver (pdf-lib)');

  const safeMargin = Math.max(0, marginPt);

  for (const slide of ordered) {
    const rawBytes = new Uint8Array(await slide.blob.arrayBuffer());
    const embeddedImage =
      slide.format === 'jpeg'
        ? await pdfDoc.embedJpg(rawBytes)
        : slide.format === 'png'
          ? await pdfDoc.embedPng(rawBytes)
          : await pdfDoc.embedPng(await convertBlobToPngBytes(slide.blob));

    const imgW = embeddedImage.width;
    const imgH = embeddedImage.height;

    if (pageMode === 'a4-landscape') {
      const page = pdfDoc.addPage([A4_LANDSCAPE_WIDTH, A4_LANDSCAPE_HEIGHT]);
      const availW = Math.max(10, A4_LANDSCAPE_WIDTH - safeMargin * 2);
      const availH = Math.max(10, A4_LANDSCAPE_HEIGHT - safeMargin * 2);
      const scale = Math.min(availW / imgW, availH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const x = safeMargin + (availW - drawW) / 2;
      const y = safeMargin + (availH - drawH) / 2;
      page.drawImage(embeddedImage, { x, y, width: drawW, height: drawH });
    } else {
      const pageW = imgW + safeMargin * 2;
      const pageH = imgH + safeMargin * 2;
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embeddedImage, {
        x: safeMargin,
        y: safeMargin,
        width: imgW,
        height: imgH,
      });
    }
  }

  const bytes = await pdfDoc.save();
  return {
    bytes,
    pageCount: pdfDoc.getPageCount(),
    slideNumbers: ordered.map((s) => s.slideNumber),
  };
}
