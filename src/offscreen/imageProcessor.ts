import { computeCropPixels, sha256Hex } from '@/shared/utils';
import type { ImageFormat, ViewportRect } from '@/shared/types';

export interface ProcessedSlideImage {
  blob: Blob;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  dhash: string;
  thumbnailDataUrl: string;
}

function getMimeType(format: ImageFormat): string {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'png':
    default:
      return 'image/png';
  }
}

/**
 * Computes a 64-bit difference hash (dHash) over a 9x8 grayscale downsample
 * to detect visually identical or near-identical slides.
 */
export function computeDHashFromImageData(rgba: Uint8ClampedArray): string {
  const gray: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    const lum = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    gray.push(lum);
  }
  let bits = '';
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const left = gray[y * 9 + x];
      const right = gray[y * 9 + x + 1];
      bits += left > right ? '1' : '0';
    }
  }
  // Convert 64 bits to 16 hex chars
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export async function cropAndAnalyzeScreenshot(params: {
  screenshotDataUrl: string;
  rect: ViewportRect;
  format: ImageFormat;
  quality: number;
}): Promise<ProcessedSlideImage> {
  const { screenshotDataUrl, rect, format, quality } = params;
  const response = await fetch(screenshotDataUrl);
  const sourceBlob = await response.blob();
  const bitmap = await createImageBitmap(sourceBlob);

  try {
    const { sx, sy, sw, sh } = computeCropPixels({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      devicePixelRatio: rect.devicePixelRatio,
      screenshotWidth: bitmap.width,
      screenshotHeight: bitmap.height,
    });

    if (sw < 16 || sh < 16) {
      throw new Error(`Cropped slide dimensions too small (${sw}x${sh}).`);
    }

    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D OffscreenCanvas context.');
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);

    const mime = getMimeType(format);
    const outputBlob = await canvas.convertToBlob({
      type: mime,
      quality: format === 'png' ? undefined : Math.min(1, Math.max(0.5, quality)),
    });

    if (outputBlob.size < 100) {
      throw new Error('Captured slide image is empty or corrupted.');
    }

    const buffer = await outputBlob.arrayBuffer();
    const sha256 = await sha256Hex(buffer);

    // Compute dHash on 9x8 canvas
    const hashCanvas = new OffscreenCanvas(9, 8);
    const hashCtx = hashCanvas.getContext('2d');
    let dhash = '0000000000000000';
    if (hashCtx) {
      hashCtx.drawImage(canvas, 0, 0, 9, 8);
      const imgData = hashCtx.getImageData(0, 0, 9, 8);
      dhash = computeDHashFromImageData(imgData.data);
    }

    // Generate compact thumbnail (max 320px wide)
    const thumbScale = Math.min(1, 320 / sw);
    const tw = Math.max(1, Math.round(sw * thumbScale));
    const th = Math.max(1, Math.round(sh * thumbScale));
    const thumbCanvas = new OffscreenCanvas(tw, th);
    const thumbCtx = thumbCanvas.getContext('2d');
    let thumbnailDataUrl = '';
    if (thumbCtx) {
      thumbCtx.drawImage(canvas, 0, 0, tw, th);
      const thumbBlob = await thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
      const thumbBuf = await thumbBlob.arrayBuffer();
      const bytes = new Uint8Array(thumbBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      thumbnailDataUrl = `data:image/jpeg;base64,${btoa(binary)}`;
    }

    return {
      blob: outputBlob,
      width: sw,
      height: sh,
      byteSize: outputBlob.size,
      sha256,
      dhash,
      thumbnailDataUrl,
    };
  } finally {
    bitmap.close();
  }
}
