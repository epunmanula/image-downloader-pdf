import type { ExtractedPageImage } from '@/shared/types';

function extractCssUrls(cssValue: string): string[] {
  if (!cssValue || cssValue === 'none') return [];
  const urls: string[] = [];
  const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cssValue)) !== null) {
    const raw = match[2]?.trim();
    if (raw && !raw.startsWith('#')) {
      urls.push(raw);
    }
  }
  return urls;
}

function resolveAbsoluteUrl(rawUrl: string, baseUri: string): string | null {
  try {
    const resolved = new URL(rawUrl, baseUri).href;
    if (
      resolved.startsWith('http://') ||
      resolved.startsWith('https://') ||
      resolved.startsWith('data:image/') ||
      resolved.startsWith('blob:')
    ) {
      return resolved;
    }
    return null;
  } catch {
    return null;
  }
}

function getFilenameFromUrl(url: string, fallbackIndex: number): string {
  if (url.startsWith('data:')) {
    const mimeMatch = url.match(/^data:image\/([a-z0-9+.-]+)/i);
    const ext = mimeMatch?.[1]?.replace('jpeg', 'jpg') || 'png';
    return `image_${String(fallbackIndex).padStart(3, '0')}.${ext}`;
  }
  try {
    const pathname = new URL(url).pathname;
    const base = pathname.split('/').pop() || '';
    if (base && /\.[a-z0-9]{2,5}$/i.test(base)) {
      return decodeURIComponent(base);
    }
  } catch {
    // Ignore.
  }
  return `image_${String(fallbackIndex).padStart(3, '0')}.png`;
}

function collectImagesInDoc(
  doc: Document,
  frameId: number,
  collected: Map<string, ExtractedPageImage>,
  counter: { value: number }
): void {
  const view = doc.defaultView ?? window;
  const baseUri = doc.baseURI || view.location.href;

  const addCandidate = (
    rawUrl: string | null | undefined,
    meta: {
      sourceType: ExtractedPageImage['sourceType'];
      width: number;
      height: number;
      alt?: string;
      slideNumber?: number;
    }
  ) => {
    if (!rawUrl) return;
    const abs = resolveAbsoluteUrl(rawUrl, baseUri);
    if (!abs) return;
    // Skip tiny 1x1 tracking pixels / inline svg UI icons
    if (abs.startsWith('data:image/svg+xml') && meta.width < 80 && meta.height < 80) {
      return;
    }

    const existing = collected.get(abs);
    if (existing) {
      // Keep earliest slideNumber if discovered inside H5P slides
      if (
        typeof meta.slideNumber === 'number' &&
        (typeof existing.slideNumber !== 'number' || meta.slideNumber < existing.slideNumber)
      ) {
        existing.slideNumber = meta.slideNumber;
      }
      if (meta.width > existing.width) existing.width = meta.width;
      if (meta.height > existing.height) existing.height = meta.height;
      return;
    }

    counter.value += 1;
    collected.set(abs, {
      id: `${frameId}_${counter.value}`,
      url: abs,
      filename: getFilenameFromUrl(abs, counter.value),
      frameId,
      sourceType: meta.sourceType,
      width: Math.round(meta.width),
      height: Math.round(meta.height),
      alt: meta.alt?.trim() || undefined,
      slideNumber: meta.slideNumber,
      orderIndex: counter.value,
    });
  };

  // 1. Ordered pass over H5P slides so slide images retain exact 1..N slide order
  const h5pSlides = Array.from(doc.querySelectorAll<HTMLElement>('.h5p-slides-wrapper .h5p-slide'));
  h5pSlides.forEach((slideEl, idx) => {
    const slideNumber = idx + 1;
    const slideRect = slideEl.getBoundingClientRect();

    // Check CSS background-image on the slide and its children
    const bgTargets = [slideEl, ...Array.from(slideEl.querySelectorAll<HTMLElement>('*'))];
    for (const el of bgTargets) {
      const style = view.getComputedStyle(el);
      const urls = extractCssUrls(style.backgroundImage);
      if (urls.length > 0) {
        const r = el.getBoundingClientRect();
        for (const u of urls) {
          addCandidate(u, {
            sourceType: 'h5p-slide-bg',
            width: r.width || slideRect.width,
            height: r.height || slideRect.height,
            slideNumber,
          });
        }
      }
    }

    // Check <img> inside the slide
    const slideImgs = Array.from(slideEl.querySelectorAll<HTMLImageElement>('img'));
    for (const img of slideImgs) {
      const r = img.getBoundingClientRect();
      const src =
        img.currentSrc ||
        img.getAttribute('src') ||
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src');
      addCandidate(src, {
        sourceType: 'h5p-slide-img',
        width: img.naturalWidth || r.width,
        height: img.naturalHeight || r.height,
        alt: img.alt,
        slideNumber,
      });
    }
  });

  // 2. General DOM pass (like PactInteractive/image-downloader) for all <img>, <picture>, CSS backgrounds
  for (const img of Array.from(doc.querySelectorAll<HTMLImageElement>('img'))) {
    const r = img.getBoundingClientRect();
    const src =
      img.currentSrc ||
      img.getAttribute('src') ||
      img.getAttribute('data-src') ||
      img.getAttribute('data-lazy-src');
    addCandidate(src, {
      sourceType: 'img',
      width: img.naturalWidth || r.width,
      height: img.naturalHeight || r.height,
      alt: img.alt,
    });

    const srcset = img.getAttribute('srcset');
    if (srcset) {
      const firstEntry = srcset.split(',').pop()?.trim().split(/\s+/)[0];
      if (firstEntry) {
        addCandidate(firstEntry, {
          sourceType: 'img',
          width: img.naturalWidth || r.width,
          height: img.naturalHeight || r.height,
          alt: img.alt,
        });
      }
    }
  }

  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('*'))) {
    const style = view.getComputedStyle(el);
    const urls = extractCssUrls(style.backgroundImage);
    if (urls.length > 0) {
      const r = el.getBoundingClientRect();
      for (const u of urls) {
        addCandidate(u, {
          sourceType: 'css-bg',
          width: r.width,
          height: r.height,
        });
      }
    }
  }
}

export function extractImagesFromDocument(doc: Document, frameId: number): ExtractedPageImage[] {
  const collected = new Map<string, ExtractedPageImage>();
  const counter = { value: 0 };

  collectImagesInDoc(doc, frameId, collected, counter);

  // Also traverse accessible same-origin iframes (e.g. Moodle /mod/hvp/embed.php)
  for (const iframe of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      if (iframe.contentDocument) {
        collectImagesInDoc(iframe.contentDocument, frameId, collected, counter);
      }
    } catch {
      // Cross-origin iframe; handled via frameId injection if permission granted.
    }
  }

  return Array.from(collected.values()).sort((a, b) => {
    const sa = typeof a.slideNumber === 'number' ? a.slideNumber : Number.MAX_SAFE_INTEGER;
    const sb = typeof b.slideNumber === 'number' ? b.slideNumber : Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.orderIndex - b.orderIndex;
  });
}
