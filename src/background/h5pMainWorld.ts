export interface H5pMainWorldInfo {
  found: boolean;
  title?: string;
  contentId?: string;
  totalSlides?: number;
  currentSlide?: number;
  exportEnabled?: boolean;
  exportUrl?: string;
}

/**
 * Executed in the page's MAIN world via chrome.scripting.executeScript.
 * Reads H5P runtime metadata safely without altering page behavior or bypassing permissions.
 */
export function probeH5pRuntimeInMainWorld(): H5pMainWorldInfo {
  try {
    const win = window as unknown as {
      H5P?: {
        instances?: Array<{
          contentId?: string | number;
          slides?: unknown[];
          currentSlideIndex?: number;
          getCurrentSlideIndex?: () => number;
          libraryInfo?: { machineName?: string };
        }>;
      };
      H5PIntegration?: {
        contents?: Record<
          string,
          {
            title?: string;
            exportUrl?: string;
            displayOptions?: {
              export?: boolean;
              frame?: boolean;
            };
          }
        >;
      };
    };

    const instances = win.H5P?.instances;
    const contents = win.H5PIntegration?.contents;

    let cpInstance: NonNullable<typeof instances>[number] | undefined;
    if (Array.isArray(instances)) {
      cpInstance =
        instances.find(
          (inst) =>
            inst?.libraryInfo?.machineName === 'H5P.CoursePresentation' ||
            Array.isArray(inst?.slides)
        ) ?? instances[0];
    }

    let contentKey: string | undefined;
    let contentMeta:
      | {
          title?: string;
          exportUrl?: string;
          displayOptions?: { export?: boolean; frame?: boolean };
        }
      | undefined;

    if (contents && typeof contents === 'object') {
      const keys = Object.keys(contents);
      if (cpInstance?.contentId !== undefined) {
        const cidKey = `cid-${cpInstance.contentId}`;
        if (contents[cidKey]) {
          contentKey = String(cpInstance.contentId);
          contentMeta = contents[cidKey];
        }
      }
      if (!contentMeta && keys.length > 0) {
        contentKey = keys[0].replace(/^cid-/, '');
        contentMeta = contents[keys[0]];
      }
    }

    const totalSlides = Array.isArray(cpInstance?.slides) ? cpInstance.slides.length : undefined;
    let currentSlide: number | undefined;
    if (typeof cpInstance?.getCurrentSlideIndex === 'function') {
      currentSlide = cpInstance.getCurrentSlideIndex() + 1;
    } else if (typeof cpInstance?.currentSlideIndex === 'number') {
      currentSlide = cpInstance.currentSlideIndex + 1;
    }

    const exportEnabled = Boolean(contentMeta?.displayOptions?.export && contentMeta?.exportUrl);

    return {
      found: Boolean(cpInstance || contentMeta),
      title: contentMeta?.title,
      contentId: contentKey,
      totalSlides,
      currentSlide,
      exportEnabled,
      exportUrl: exportEnabled ? contentMeta?.exportUrl : undefined,
    };
  } catch {
    return { found: false };
  }
}

export interface IframeOffsetInfo {
  found: boolean;
  left: number;
  top: number;
  vw: number;
  vh: number;
  dpr: number;
}

export function findIframeOffsetInTopFrame(frameUrl: string): IframeOffsetInfo {
  try {
    const iframes = Array.from(document.querySelectorAll('iframe'));
    const match =
      iframes.find((f) => f.src === frameUrl) ??
      iframes.find((f) => {
        const s = f.getAttribute('src') ?? '';
        return s && (frameUrl.includes(s) || s.includes(frameUrl) || /h5p|hvp/i.test(s));
      });
    if (!match) {
      return {
        found: false,
        left: 0,
        top: 0,
        vw: window.innerWidth,
        vh: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      };
    }
    const r = match.getBoundingClientRect();
    const st = window.getComputedStyle(match);
    const bl = parseFloat(st.borderLeftWidth) || 0;
    const bt = parseFloat(st.borderTopWidth) || 0;
    const pl = parseFloat(st.paddingLeft) || 0;
    const pt = parseFloat(st.paddingTop) || 0;
    return {
      found: true,
      left: r.left + bl + pl,
      top: r.top + bt + pt,
      vw: window.innerWidth,
      vh: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
    };
  } catch {
    return {
      found: false,
      left: 0,
      top: 0,
      vw: window.innerWidth,
      vh: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
    };
  }
}
