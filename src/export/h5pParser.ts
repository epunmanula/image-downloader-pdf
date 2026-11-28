import JSZip from 'jszip';
import type { H5pPackageInspection, H5pParsedSlide, H5pParsedSlideResource } from '@/shared/types';

interface H5pJsonMeta {
  title?: string;
  mainLibrary?: string;
}

interface H5pElement {
  action?: {
    library?: string;
    params?: {
      file?: {
        path?: string;
        mime?: string;
        width?: number;
        height?: number;
      };
      alt?: string;
      text?: string;
      sources?: Array<{ path?: string; mime?: string }>;
    };
  };
}

interface H5pSlideNode {
  elements?: H5pElement[];
  slideBackgroundSelector?: {
    imageSlideBackground?: {
      path?: string;
      mime?: string;
      width?: number;
      height?: number;
    };
  };
  keywords?: Array<{ main?: string }>;
}

interface H5pContentJson {
  presentation?: {
    slides?: H5pSlideNode[];
  };
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function guessMimeFromFilename(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

function getBasename(p: string): string {
  const parts = p.split('/');
  return parts[parts.length - 1] || p;
}

export async function inspectH5pArchive(
  data: ArrayBuffer | Blob | Uint8Array
): Promise<H5pPackageInspection> {
  const zip = await JSZip.loadAsync(data);
  const warnings: string[] = [];

  let h5pMeta: H5pJsonMeta = {};
  const h5pJsonFile = zip.file('h5p.json');
  if (h5pJsonFile) {
    try {
      h5pMeta = JSON.parse(await h5pJsonFile.async('string')) as H5pJsonMeta;
    } catch {
      warnings.push('Could not parse h5p.json metadata.');
    }
  } else {
    warnings.push('h5p.json not found in archive.');
  }

  const contentJsonFile = zip.file('content/content.json') ?? zip.file('content.json');
  if (!contentJsonFile) {
    throw new Error('Archive does not contain content/content.json.');
  }

  const contentJson = JSON.parse(await contentJsonFile.async('string')) as H5pContentJson;
  const rawSlides = contentJson.presentation?.slides ?? [];
  if (rawSlides.length === 0) {
    warnings.push('No presentation.slides array found in content.json (may not be a Course Presentation).');
  }

  const assetEntries = Object.keys(zip.files).filter(
    (k) => !zip.files[k].dir && (k.startsWith('content/images/') || k.startsWith('content/videos/') || k.startsWith('content/audios/') || k.startsWith('content/files/'))
  );

  const slides: H5pParsedSlide[] = [];

  for (let i = 0; i < rawSlides.length; i += 1) {
    const slideNode = rawSlides[i];
    const resources: H5pParsedSlideResource[] = [];
    const textSnippets: string[] = [];

    const bg = slideNode.slideBackgroundSelector?.imageSlideBackground;
    if (bg?.path) {
      const fullPath = `content/${bg.path.replace(/^\/+/, '')}`;
      const zipObj = zip.file(fullPath);
      const sizeBytes = zipObj ? (await zipObj.async('uint8array')).byteLength : undefined;
      resources.push({
        path: fullPath,
        filename: getBasename(bg.path),
        mimeType: bg.mime ?? guessMimeFromFilename(bg.path),
        width: bg.width,
        height: bg.height,
        elementType: 'SlideBackground',
        sizeBytes,
      });
    }

    for (const el of slideNode.elements ?? []) {
      const lib = el.action?.library ?? 'Unknown';
      const params = el.action?.params;
      if (!params) continue;

      if (typeof params.text === 'string') {
        const plain = stripHtml(params.text);
        if (plain) textSnippets.push(plain.slice(0, 140));
      }

      if (params.file?.path) {
        const fullPath = `content/${params.file.path.replace(/^\/+/, '')}`;
        const zipObj = zip.file(fullPath);
        let sizeBytes: number | undefined;
        let previewDataUrl: string | undefined;
        if (zipObj) {
          const bytes = await zipObj.async('uint8array');
          sizeBytes = bytes.byteLength;
          const mime = params.file.mime ?? guessMimeFromFilename(params.file.path);
          if (mime.startsWith('image/') && bytes.byteLength < 250_000) {
            let binary = '';
            for (let b = 0; b < bytes.length; b += 1) {
              binary += String.fromCharCode(bytes[b]);
            }
            previewDataUrl = `data:${mime};base64,${btoa(binary)}`;
          }
        }
        resources.push({
          path: fullPath,
          filename: getBasename(params.file.path),
          mimeType: params.file.mime ?? guessMimeFromFilename(params.file.path),
          width: params.file.width,
          height: params.file.height,
          altText: params.alt,
          elementType: lib.split(' ')[0] || 'Media',
          sizeBytes,
          previewDataUrl,
        });
      }

      if (Array.isArray(params.sources)) {
        for (const src of params.sources) {
          if (src.path) {
            const fullPath = `content/${src.path.replace(/^\/+/, '')}`;
            resources.push({
              path: fullPath,
              filename: getBasename(src.path),
              mimeType: src.mime ?? guessMimeFromFilename(src.path),
              elementType: lib.split(' ')[0] || 'MediaSource',
            });
          }
        }
      }
    }

    const slideTitle =
      slideNode.keywords?.map((k) => k.main).filter(Boolean).join(' • ') || undefined;

    slides.push({
      slideNumber: i + 1,
      title: slideTitle,
      textSnippets,
      resources,
    });
  }

  return {
    title: h5pMeta.title || 'H5P Package',
    mainLibrary: h5pMeta.mainLibrary || 'Unknown',
    totalSlides: rawSlides.length,
    slides,
    totalAssetFiles: assetEntries.length,
    warnings,
  };
}
