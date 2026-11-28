import { deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { inspectH5pArchive } from '@/export/h5pParser';
import { generateSlidesPdf } from '@/export/pdfGenerator';
import { generateSlidesZip } from '@/export/zipGenerator';
import type { CaptureSessionMetadata, StoredSlideImage } from '@/shared/types';
import { formatSlideFilename } from '@/shared/utils';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function createSolidPng(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = deflateSync(raw);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', idat),
      makeChunk('IEND', Buffer.alloc(0)),
    ])
  );
}

function makeSlideRecords(count: number, width = 160, height = 90): StoredSlideImage[] {
  const pngBytes = createSolidPng(width, height, 37, 99, 235);
  const items: StoredSlideImage[] = [];
  for (let i = 1; i <= count; i += 1) {
    const blob = new Blob([pngBytes.slice().buffer], { type: 'image/png' });
    items.push({
      id: `sess:${i}`,
      sessionId: 'sess',
      slideNumber: i,
      filename: formatSlideFilename(i, 'png'),
      format: 'png',
      width,
      height,
      byteSize: pngBytes.byteLength,
      sha256: `sha-${i}`,
      dhash: '0000000000000000',
      duplicateOfSlide: i === 4 ? 2 : undefined,
      capturedAt: Date.now(),
      attempts: 1,
      blob,
      thumbnailDataUrl: 'data:image/jpeg;base64,AA==',
    });
  }
  return items;
}

describe('PDF, ZIP, and H5P export engines', () => {
  it('builds an ordered 58-page PDF preserving original slide aspect ratio', async () => {
    const slides = makeSlideRecords(58, 320, 180);
    const pdf = await generateSlidesPdf({
      slides,
      title: 'Test 58 Slide Deck',
      pageMode: 'original',
      marginPt: 0,
    });

    expect(pdf.pageCount).toBe(58);
    expect(pdf.slideNumbers[0]).toBe(1);
    expect(pdf.slideNumbers[57]).toBe(58);

    const parsed = await PDFDocument.load(pdf.bytes);
    expect(parsed.getPageCount()).toBe(58);
    const firstPage = parsed.getPage(0).getSize();
    expect(firstPage.width).toBe(320);
    expect(firstPage.height).toBe(180);
  });

  it('builds a landscape A4 PDF with margins without stretching', async () => {
    const slides = makeSlideRecords(10, 400, 200);
    const pdf = await generateSlidesPdf({
      slides,
      title: 'A4 Deck',
      pageMode: 'a4-landscape',
      marginPt: 18,
    });

    const parsed = await PDFDocument.load(pdf.bytes);
    expect(parsed.getPageCount()).toBe(10);
    const size = parsed.getPage(0).getSize();
    expect(Math.round(size.width)).toBe(842);
    expect(Math.round(size.height)).toBe(595);
  });

  it('builds a Presentation_Images ZIP archive with sequential files and manifest.json', async () => {
    const slides = makeSlideRecords(5, 160, 90);
    // Simulate missing slide 3
    const filtered = slides.filter((s) => s.slideNumber !== 3);

    const session: CaptureSessionMetadata = {
      sessionId: 'sess',
      tabId: 1,
      frameId: 0,
      pageUrl: 'https://lms.nibmworldwide.com/mod/hvp/view.php?id=11900666',
      frameUrl: 'https://lms.nibmworldwide.com/mod/hvp/embed.php?id=11900666',
      title: 'Cloud Lecture',
      platform: 'moodle-hvp',
      totalSlides: 5,
      startSlide: 1,
      endSlide: 5,
      initialSlideOnStart: 1,
      currentSlide: 5,
      status: 'completed',
      phaseMessage: 'Done',
      capturedSlides: [1, 2, 4, 5],
      failedSlides: {},
      duplicateSlides: { 4: 2 },
      imageFormat: 'png',
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };

    const zipRes = await generateSlidesZip({ session, slides: filtered });
    const loadedZip = await JSZip.loadAsync(await zipRes.blob.arrayBuffer());

    expect(loadedZip.file('Presentation_Images/slide_001.png')).not.toBeNull();
    expect(loadedZip.file('Presentation_Images/slide_005.png')).not.toBeNull();
    const manifestText = await loadedZip.file('Presentation_Images/manifest.json')?.async('string');
    expect(manifestText).toBeTruthy();

    const manifest = JSON.parse(manifestText!);
    expect(manifest.missingSlides).toEqual([3]);
    expect(manifest.successfullyCapturedSlides).toEqual([1, 2, 4, 5]);
    expect(manifest.duplicateFlags).toEqual([{ slideNumber: 4, matchesSlide: 2 }]);
  });

  it('parses an .h5p archive and maps slide resources', async () => {
    const zip = new JSZip();
    zip.file(
      'h5p.json',
      JSON.stringify({ title: 'Sample Course Presentation', mainLibrary: 'H5P.CoursePresentation' })
    );
    zip.file(
      'content/content.json',
      JSON.stringify({
        presentation: {
          slides: [
            {
              elements: [
                {
                  action: {
                    library: 'H5P.AdvancedText 1.1',
                    params: { text: '<p>Welcome to Module 1</p>' },
                  },
                },
                {
                  action: {
                    library: 'H5P.Image 1.1',
                    params: {
                      alt: 'Architecture Diagram',
                      file: { path: 'images/diagram-1.png', width: 800, height: 450 },
                    },
                  },
                },
              ],
            },
          ],
        },
      })
    );
    zip.file('content/images/diagram-1.png', createSolidPng(32, 18, 16, 185, 129));

    const archiveBuf = await zip.generateAsync({ type: 'arraybuffer' });
    const inspection = await inspectH5pArchive(archiveBuf);

    expect(inspection.title).toBe('Sample Course Presentation');
    expect(inspection.totalSlides).toBe(1);
    expect(inspection.totalAssetFiles).toBe(1);
    expect(inspection.slides[0].textSnippets[0]).toContain('Welcome to Module 1');
    expect(inspection.slides[0].resources[0].filename).toBe('diagram-1.png');
    expect(inspection.slides[0].resources[0].previewDataUrl).toContain('data:image/png;base64,');
  });
});
