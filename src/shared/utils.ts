import type { ImageFormat } from './types';

export function formatSlideFilename(slideNumber: number, format: ImageFormat = 'png'): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `slide_${String(slideNumber).padStart(3, '0')}.${ext}`;
}

export function sanitizeFolderName(name: string, fallback = 'Presentation'): string {
  const withoutControl = Array.from(name, (ch) => ((ch.codePointAt(0) ?? 0) < 32 ? '_' : ch)).join('');
  const cleaned = withoutControl
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function computeMissingSlides(
  startSlide: number,
  endSlide: number,
  capturedSlides: number[]
): number[] {
  const capturedSet = new Set(capturedSlides);
  const missing: number[] = [];
  for (let i = startSlide; i <= endSlide; i += 1) {
    if (!capturedSet.has(i)) {
      missing.push(i);
    }
  }
  return missing;
}

export function parseSlideCounterText(text: string): { current: number; total: number } | null {
  const normalized = text.replace(/\s+/g, ' ').trim();
  // Matches patterns like "1 / 58", "Slide 1 of 58", "1 of 58", "12/58"
  const slashMatch = normalized.match(/(\d{1,4})\s*\/\s*(\d{1,4})/);
  if (slashMatch) {
    const current = Number(slashMatch[1]);
    const total = Number(slashMatch[2]);
    if (Number.isFinite(current) && Number.isFinite(total) && total > 0 && current >= 1 && current <= total) {
      return { current, total };
    }
  }

  const ofMatch = normalized.match(/(\d{1,4})\s+of\s+(\d{1,4})/i);
  if (ofMatch) {
    const current = Number(ofMatch[1]);
    const total = Number(ofMatch[2]);
    if (Number.isFinite(current) && Number.isFinite(total) && total > 0 && current >= 1 && current <= total) {
      return { current, total };
    }
  }

  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function computeCropPixels(rect: {
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
  screenshotWidth: number;
  screenshotHeight: number;
}): { sx: number; sy: number; sw: number; sh: number } {
  const dpr = rect.devicePixelRatio > 0 ? rect.devicePixelRatio : 1;
  const rawX = Math.round(rect.x * dpr);
  const rawY = Math.round(rect.y * dpr);
  const rawW = Math.round(rect.width * dpr);
  const rawH = Math.round(rect.height * dpr);

  const sx = Math.max(0, Math.min(rawX, rect.screenshotWidth - 1));
  const sy = Math.max(0, Math.min(rawY, rect.screenshotHeight - 1));
  const sw = Math.max(1, Math.min(rawW, rect.screenshotWidth - sx));
  const sh = Math.max(1, Math.min(rawH, rect.screenshotHeight - sy));

  return { sx, sy, sw, sh };
}

export function getOriginPattern(urlString: string): string | null {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}
