import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  FileArchive,
  FileText,
  FolderDown,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { inspectH5pArchive } from '@/export/h5pParser';
import { generateSlidesPdf } from '@/export/pdfGenerator';
import { generateSlidesZip } from '@/export/zipGenerator';
import { EXTENSION_BUILD_ID } from '@/shared/constants';
import type { RuntimeMessage } from '@/shared/messages';
import type {
  CaptureSessionMetadata,
  DetectionResult,
  ExtensionSettings,
  ExtractedPageImage,
  H5pPackageInspection,
  ManualRegionSpec,
  PdfPageMode,
  SlideSummaryItem,
  StartPositionMode,
} from '@/shared/types';
import { computeMissingSlides, formatBytes, sanitizeFolderName } from '@/shared/utils';
import { getSlidesBySession, getSlideSummariesBySession } from '@/storage/indexedDb';
import { getSettings } from '@/storage/settings';

type EngineTab = 'visual' | 'page-images' | 'img2pdf' | 'h5p';

async function sendBg<T = Record<string, unknown>>(message: RuntimeMessage): Promise<T> {
  const res = (await chrome.runtime.sendMessage(message)) as { ok: boolean; error?: string } & T;
  if (!res?.ok) {
    throw new Error(res?.error || 'Extension background request failed.');
  }
  return res;
}

export const PopupApp: React.FC = () => {
  const [detection, setDetection] = useState<DetectionResult | null>(null);
  const [session, setSession] = useState<CaptureSessionMetadata | null>(null);
  const [slides, setSlides] = useState<SlideSummaryItem[]>([]);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [manualRegion, setManualRegion] = useState<ManualRegionSpec | undefined>(undefined);

  const [engineTab, setEngineTab] = useState<EngineTab>('visual');
  const [startMode, setStartMode] = useState<StartPositionMode>('from-slide-1');
  const [rangeStart, setRangeStart] = useState<number>(1);
  const [rangeEnd, setRangeEnd] = useState<number>(1);
  const [pdfPageMode, setPdfPageMode] = useState<PdfPageMode>('original');
  const [pdfMarginPt, setPdfMarginPt] = useState<number>(0);
  const [includePdfInZip, setIncludePdfInZip] = useState<boolean>(false);

  const [scanning, setScanning] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [confirmIncompleteExport, setConfirmIncompleteExport] = useState<'pdf' | 'zip' | 'both' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string>('');

  const [h5pInspection, setH5pInspection] = useState<H5pPackageInspection | null>(null);
  const [h5pBusy, setH5pBusy] = useState<boolean>(false);
  const [localImages, setLocalImages] = useState<File[]>([]);
  const [localPdfBusy, setLocalPdfBusy] = useState<boolean>(false);
  const [localPdfTitle, setLocalPdfTitle] = useState<string>('Presentation_Slides');
  const [pageImages, setPageImages] = useState<ExtractedPageImage[]>([]);
  const [selectedImageUrls, setSelectedImageUrls] = useState<Set<string>>(new Set());
  const [minImgWidth, setMinImgWidth] = useState<number>(250);
  const [minImgHeight, setMinImgHeight] = useState<number>(150);
  const [pageImgBusy, setPageImgBusy] = useState<boolean>(false);

  const refreshSlides = useCallback(async (sessionId: string | undefined) => {
    if (!sessionId) {
      setSlides([]);
      return;
    }
    const items = await getSlideSummariesBySession(sessionId, false);
    setSlides(items);
  }, []);

  const runScan = useCallback(async (overrideManual?: ManualRegionSpec) => {
    setScanning(true);
    setErrorBanner('');
    try {
      const res = await sendBg<{ detection: DetectionResult }>({
        type: 'BG_SCAN_ACTIVE_TAB',
        manualRegion: overrideManual,
      });
      setDetection(res.detection);
      if (res.detection.totalSlides > 0) {
        setRangeStart(1);
        setRangeEnd(res.detection.totalSlides);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const init = async () => {
      const loadedSettings = await getSettings();
      if (!active) return;
      setSettings(loadedSettings);
      setPdfPageMode(loadedSettings.pdfPageMode);
      setPdfMarginPt(loadedSettings.pdfMarginPt);
      setIncludePdfInZip(loadedSettings.includePdfInZip);

      const stored = await chrome.storage.local.get('lms_slide_saver_pending_manual_region');
      const pendingRegion = stored.lms_slide_saver_pending_manual_region as
        | ManualRegionSpec
        | undefined;
      if (pendingRegion) {
        setManualRegion(pendingRegion);
        await chrome.storage.local.remove('lms_slide_saver_pending_manual_region');
      }

      const statusRes = await sendBg<{ session: CaptureSessionMetadata | null; buildId?: string }>({
        type: 'BG_GET_STATUS',
      });
      if (!active) return;
      if (statusRes.buildId !== EXTENSION_BUILD_ID) {
        setErrorBanner(
          'Extension was updated on disk. Please open chrome://extensions and click Reload (↻) on LMS Slide Saver.'
        );
      }
      setSession(statusRes.session);
      await refreshSlides(statusRes.session?.sessionId);
      await runScan(pendingRegion);
    };

    void init();

    const listener = (message: RuntimeMessage) => {
      if (message.type === 'UI_SESSION_UPDATED') {
        setSession(message.session);
        void refreshSlides(message.session?.sessionId);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      active = false;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [refreshSlides, runScan]);

  const isRunning =
    session?.status === 'capturing' ||
    session?.status === 'navigating-to-start' ||
    session?.status === 'preparing';

  const isPaused = session?.status === 'paused';

  const missingSlides = useMemo(() => {
    if (!session) return [];
    return computeMissingSlides(session.startSlide, session.endSlide, session.capturedSlides);
  }, [session]);

  const duplicateList = useMemo(() => {
    if (!session) return [];
    return Object.entries(session.duplicateSlides).map(([slideNum, matches]) => ({
      slideNumber: Number(slideNum),
      matchesSlide: matches,
    }));
  }, [session]);

  const latestThumb = slides.length > 0 ? slides[slides.length - 1] : null;
  const targetTotal = session ? session.endSlide - session.startSlide + 1 : 0;
  const progressPct =
    session && targetTotal > 0
      ? Math.min(100, Math.round((session.capturedSlides.length / targetTotal) * 100))
      : 0;

  const hostName = useMemo(() => {
    try {
      return detection?.pageUrl ? new URL(detection.pageUrl).hostname : 'Unknown tab';
    } catch {
      return 'Active tab';
    }
  }, [detection?.pageUrl]);

  const handleGrantFramePermission = async () => {
    if (!detection?.missingHostOrigin) return;
    setErrorBanner('');
    try {
      const granted = await chrome.permissions.request({
        origins: [detection.missingHostOrigin],
      });
      if (granted) {
        await runScan(manualRegion);
      } else {
        setErrorBanner('Host permission was declined. Unable to inspect inside cross-origin iframe.');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStartManualPicker = async () => {
    setErrorBanner('');
    try {
      await sendBg({
        type: 'BG_START_MANUAL_PICKER',
        frameId: detection?.frameId ?? 0,
      });
      window.close();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStartCapture = async () => {
    setErrorBanner('');
    setStatusMessage('');
    try {
      const res = await sendBg<{ session: CaptureSessionMetadata }>({
        type: 'BG_START_CAPTURE',
        options: {
          mode: startMode,
          rangeStart: startMode === 'range' ? rangeStart : undefined,
          rangeEnd: startMode === 'range' ? rangeEnd : undefined,
          manualRegion,
          targetFrameId: detection?.frameId,
        },
      });
      setSession(res.session);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePause = async () => {
    await sendBg({ type: 'BG_PAUSE_CAPTURE' });
  };

  const handleResume = async () => {
    setErrorBanner('');
    try {
      await sendBg({ type: 'BG_RESUME_CAPTURE' });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancel = async () => {
    await sendBg({ type: 'BG_CANCEL_CAPTURE' });
  };

  const handleClearSession = async () => {
    await sendBg({ type: 'BG_CLEAR_SESSION', sessionId: session?.sessionId });
    setSession(null);
    setSlides([]);
    setStatusMessage('Temporary session cleared.');
  };

  const handleRetrySlide = async (slideNumber: number) => {
    setErrorBanner('');
    try {
      await sendBg({ type: 'BG_RETRY_FAILED_SLIDE', slideNumber });
      setStatusMessage(`Retried slide ${slideNumber}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = async (kind: 'pdf' | 'zip' | 'both', forceIncomplete = false) => {
    if (!session) return;
    setErrorBanner('');
    setStatusMessage('');
    if (missingSlides.length > 0 && kind !== 'zip' && !forceIncomplete) {
      setConfirmIncompleteExport(kind);
      return;
    }
    setConfirmIncompleteExport(null);
    setExporting(true);
    try {
      const msg: RuntimeMessage =
        kind === 'pdf'
          ? {
              type: 'BG_EXPORT_PDF',
              sessionId: session.sessionId,
              session,
              pageMode: pdfPageMode,
              marginPt: pdfMarginPt,
            }
          : kind === 'zip'
            ? {
                type: 'BG_EXPORT_ZIP',
                sessionId: session.sessionId,
                session,
                includePdf: includePdfInZip,
                pageMode: pdfPageMode,
                marginPt: pdfMarginPt,
              }
            : {
                type: 'BG_EXPORT_BOTH',
                sessionId: session.sessionId,
                session,
                includePdfInZip,
                pageMode: pdfPageMode,
                marginPt: pdfMarginPt,
              };

      const res = await sendBg<{ files: string[]; slideCount: number; pdfPageCount: number }>(msg);
      setStatusMessage(
        `Downloaded: ${res.files.join(' & ')} (${res.slideCount} slides${
          res.pdfPageCount ? `, ${res.pdfPageCount} PDF pages` : ''
        }).`
      );
    } catch {
      // Direct in-popup export fallback so PDF/ZIP still downloads even if offscreen/worker context was stale
      try {
        const storedSlides = await getSlidesBySession(session.sessionId, false);
        if (storedSlides.length === 0) {
          throw new Error('No captured slides found in IndexedDB.');
        }
        const safeTitle = sanitizeFolderName(session.title, 'Presentation');
        const downloaded: string[] = [];
        let pdfBytes: Uint8Array | undefined;
        let pdfPages = 0;

        const triggerDirectDownload = async (blob: Blob, filename: string) => {
          const reader = new FileReader();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error ?? new Error('Failed to encode file'));
            reader.readAsDataURL(blob);
          });
          await chrome.downloads.download({
            url: dataUrl,
            filename,
            conflictAction: 'uniquify',
            saveAs: false,
          });
        };

        if (kind === 'pdf' || kind === 'both' || (kind === 'zip' && includePdfInZip)) {
          const pdfResult = await generateSlidesPdf({
            slides: storedSlides,
            title: session.title,
            pageMode: pdfPageMode,
            marginPt: pdfMarginPt,
          });
          pdfBytes = pdfResult.bytes;
          pdfPages = pdfResult.pageCount;
          if (kind === 'pdf' || kind === 'both') {
            const pdfBlob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
            const pdfName = `${safeTitle}/${safeTitle}.pdf`;
            await triggerDirectDownload(pdfBlob, pdfName);
            downloaded.push(pdfName);
          }
        }

        if (kind === 'zip' || kind === 'both') {
          const zipResult = await generateSlidesZip({
            session,
            slides: storedSlides,
            pdfBytes: includePdfInZip ? pdfBytes : undefined,
          });
          const zipName = `${safeTitle}/${safeTitle}_Images.zip`;
          await triggerDirectDownload(zipResult.blob, zipName);
          downloaded.push(zipName);
        }

        setStatusMessage(
          `Downloaded: ${downloaded.join(' & ')} (${storedSlides.length} slides${
            pdfPages ? `, ${pdfPages} PDF pages` : ''
          }).`
        );
      } catch (fallbackErr) {
        setErrorBanner(
          fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
        );
      }
    } finally {
      setExporting(false);
    }
  };

  const handleExportIndividual = async () => {
    if (!session) return;
    setExporting(true);
    setErrorBanner('');
    try {
      const res = await sendBg<{ count: number }>({
        type: 'BG_EXPORT_INDIVIDUAL_FILES',
        sessionId: session.sessionId,
      });
      setStatusMessage(`Downloaded ${res.count} individual slide images to folder.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleInspectExportUrl = async () => {
    if (!detection?.h5pExportUrl) return;
    setH5pBusy(true);
    setErrorBanner('');
    try {
      const resp = await fetch(detection.h5pExportUrl, { credentials: 'include' });
      if (!resp.ok) {
        throw new Error(`LMS returned HTTP ${resp.status} for permitted H5P export.`);
      }
      const buf = await resp.arrayBuffer();
      const parsed = await inspectH5pArchive(buf);
      setH5pInspection(parsed);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setH5pBusy(false);
    }
  };

  const handleH5pFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setH5pBusy(true);
    setErrorBanner('');
    try {
      const parsed = await inspectH5pArchive(file);
      setH5pInspection(parsed);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setH5pBusy(false);
    }
  };

  const filteredPageImages = useMemo(
    () =>
      pageImages.filter(
        (img) => img.width >= minImgWidth && img.height >= minImgHeight
      ),
    [pageImages, minImgWidth, minImgHeight]
  );

  const handleScanPageImages = async () => {
    setPageImgBusy(true);
    setErrorBanner('');
    setStatusMessage('');
    try {
      const res = await sendBg<{ images: ExtractedPageImage[]; title: string; pageUrl: string }>({
        type: 'BG_EXTRACT_PAGE_IMAGES',
      });
      setPageImages(res.images);
      const preselected = new Set(
        res.images
          .filter((img) => img.width >= minImgWidth && img.height >= minImgHeight)
          .map((img) => img.url)
      );
      setSelectedImageUrls(preselected);
      setStatusMessage(
        `Found ${res.images.length} total image(s), ${preselected.size} matching size filter.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setPageImgBusy(false);
    }
  };

  const handleImportSelectedImages = async () => {
    const selected = filteredPageImages.filter((img) => selectedImageUrls.has(img.url));
    if (selected.length === 0) return;
    setPageImgBusy(true);
    setErrorBanner('');
    setStatusMessage('');
    try {
      const res = await sendBg<{ session: CaptureSessionMetadata }>({
        type: 'BG_IMPORT_EXTRACTED_IMAGES',
        images: selected,
        title: detection?.title || 'Extracted_Slides',
        pageUrl: detection?.pageUrl || '',
      });
      setSession(res.session);
      await refreshSlides(res.session.sessionId);
      setEngineTab('visual');
      setStatusMessage(
        `Imported ${res.session.capturedSlides.length} raw image(s). Ready to Download PDF or ZIP below!`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setPageImgBusy(false);
    }
  };

  const handleAutoExtractRawSlides = async () => {
    setErrorBanner('');
    setStatusMessage('');
    try {
      const res = await sendBg<{ session: CaptureSessionMetadata }>({
        type: 'BG_AUTO_EXTRACT_SLIDE_IMAGES',
        minWidth: minImgWidth,
        minHeight: minImgHeight,
      });
      setSession(res.session);
      setEngineTab('visual');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLocalImagesSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const sorted = Array.from(fileList)
      .filter((f) => /^image\/(png|jpeg|jpg|webp)$/i.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    setLocalImages(sorted);
    if (detection?.title && detection.title !== 'Scanning active tab...') {
      setLocalPdfTitle(detection.title);
    }
  };

  const handleBuildLocalImagesPdf = async () => {
    if (localImages.length === 0) return;
    setLocalPdfBusy(true);
    setErrorBanner('');
    setStatusMessage('');
    try {
      const slideRecords = await Promise.all(
        localImages.map(async (file, index) => {
          const lower = file.name.toLowerCase();
          const format = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
            ? ('jpeg' as const)
            : lower.endsWith('.webp')
              ? ('webp' as const)
              : ('png' as const);
          const bmp = await createImageBitmap(file);
          const width = bmp.width;
          const height = bmp.height;
          bmp.close();
          return {
            id: `local:${index + 1}`,
            sessionId: 'local',
            slideNumber: index + 1,
            filename: file.name,
            format,
            width,
            height,
            byteSize: file.size,
            sha256: `local-${index}`,
            dhash: '0000000000000000',
            capturedAt: Date.now(),
            attempts: 1,
            blob: file,
            thumbnailDataUrl: '',
          };
        })
      );

      const pdfResult = await generateSlidesPdf({
        slides: slideRecords,
        title: localPdfTitle || 'Presentation_Slides',
        pageMode: pdfPageMode,
        marginPt: pdfMarginPt,
      });
      const safeTitle = sanitizeFolderName(localPdfTitle, 'Presentation_Slides');
      const pdfBlob = new Blob([pdfResult.bytes.slice().buffer], { type: 'application/pdf' });
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('Failed to encode PDF'));
        reader.readAsDataURL(pdfBlob);
      });
      await chrome.downloads.download({
        url: dataUrl,
        filename: `${safeTitle}/${safeTitle}.pdf`,
        conflictAction: 'uniquify',
        saveAs: false,
      });
      setStatusMessage(`PDF created from ${localImages.length} image(s): ${safeTitle}/${safeTitle}.pdf`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLocalPdfBusy(false);
    }
  };

  const openPage = (path: string) => {
    void chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  };

  return (
    <div className="app-shell">
      {/* Header */}
      <header className="header-bar">
        <div className="brand">
          <img src="icons/icon48.png" alt="LMS Slide Saver" className="brand-icon" />
          <div>
            <div className="brand-title">LMS Slide Saver</div>
            <div className="brand-sub truncate" style={{ maxWidth: 220 }}>
              {hostName}
            </div>
          </div>
        </div>
        <div className="row">
          <button
            className="btn btn-sm"
            onClick={() => openPage('review.html')}
            title="Open full preview & slide order screen"
            disabled={!session && slides.length === 0}
          >
            <ExternalLink size={13} />
            Preview
          </button>
          <button
            className="btn btn-icon"
            onClick={() => openPage('options.html')}
            title="Settings & Diagnostics"
          >
            <Settings size={15} />
          </button>
        </div>
      </header>

      {errorBanner && (
        <div className="alert alert-danger">
          <strong>Notice:</strong> {errorBanner}
        </div>
      )}
      {statusMessage && (
        <div className="alert alert-info">
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Detection Card */}
      <section className="card">
        <div className="card-title">
          <span>Presentation Detection</span>
          <button className="btn btn-sm" onClick={() => void runScan(manualRegion)} disabled={scanning || isRunning}>
            <RefreshCw size={12} />
            {scanning ? 'Scanning...' : 'Rescan'}
          </button>
        </div>

        <div className="row-between">
          <strong className="truncate" style={{ maxWidth: 265 }} title={detection?.title}>
            {detection?.title || 'Scanning active tab...'}
          </strong>
          <span
            className={`badge ${
              detection?.detected
                ? detection.confidence === 'high' || detection.confidence === 'manual'
                  ? 'badge-success'
                  : 'badge-warn'
                : 'badge-danger'
            }`}
          >
            {detection?.detected
              ? `${detection.confidence.toUpperCase()} (${detection.platform})`
              : 'Not Detected'}
          </span>
        </div>

        <div className="grid-3">
          <div className="stat-box">
            <div className="stat-label">Current Slide</div>
            <div className="stat-value">
              {detection?.currentSlide || 0} / {detection?.totalSlides || 0}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Slide Region</div>
            <div className="stat-value" style={{ fontSize: 12 }}>
              {detection?.slideRect
                ? `${Math.round(detection.slideRect.width)}×${Math.round(detection.slideRect.height)}`
                : 'None'}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Controls</div>
            <div className="stat-value" style={{ fontSize: 12 }}>
              {detection?.hasPrevControl ? 'Prev' : '—'} / {detection?.hasNextControl ? 'Next' : '—'}
            </div>
          </div>
        </div>

        {detection?.isCrossOriginIframe && detection.missingHostOrigin && (
          <div className="alert alert-warn">
            <span>
              Embedded H5P frame detected at <code>{detection.missingHostOrigin}</code>.
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => void handleGrantFramePermission()}>
              Grant Access to Embedded Presentation
            </button>
          </div>
        )}

        {detection?.warnings && detection.warnings.length > 0 && (
          <div className="alert alert-warn">
            {detection.warnings.map((w, idx) => (
              <span key={idx}>• {w}</span>
            ))}
          </div>
        )}

        <div className="row-between">
          <button
            className="btn btn-sm"
            onClick={() => void handleStartManualPicker()}
            disabled={isRunning}
          >
            <Crosshair size={13} />
            {manualRegion ? 'Re-pick Region Manually' : 'Pick Region Manually'}
          </button>
          {manualRegion && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setManualRegion(undefined);
                void runScan(undefined);
              }}
            >
              Clear Manual Region
            </button>
          )}
        </div>
      </section>

      {/* Extraction Engine Selector */}
      <div className="tabs">
        <button
          className={`tab-btn ${engineTab === 'visual' ? 'active' : ''}`}
          onClick={() => setEngineTab('visual')}
        >
          Visual Capture
        </button>
        <button
          className={`tab-btn ${engineTab === 'page-images' ? 'active' : ''}`}
          onClick={() => setEngineTab('page-images')}
        >
          Raw Images
        </button>
        <button
          className={`tab-btn ${engineTab === 'img2pdf' ? 'active' : ''}`}
          onClick={() => setEngineTab('img2pdf')}
        >
          Files → PDF
        </button>
        <button
          className={`tab-btn ${engineTab === 'h5p' ? 'active' : ''}`}
          onClick={() => setEngineTab('h5p')}
        >
          H5P Pkg
        </button>
      </div>

      {engineTab === 'page-images' ? (
        <section className="card">
          <div className="card-title">
            <span>Raw Image Extractor (No Borders / No Screenshots)</span>
          </div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            Extracts the original slide <code>&lt;img&gt;</code> &amp; CSS background images directly
            (like Image Downloader) and compiles them into a clean PDF + ZIP.
          </p>

          <div className="grid-2">
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Min Width (px)
              <input
                type="number"
                className="input"
                min={0}
                value={minImgWidth}
                onChange={(e) => setMinImgWidth(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Min Height (px)
              <input
                type="number"
                className="input"
                min={0}
                value={minImgHeight}
                onChange={(e) => setMinImgHeight(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
          </div>

          {detection?.detected && detection.totalSlides > 1 && (
            <button
              className="btn btn-success"
              onClick={() => void handleAutoExtractRawSlides()}
              disabled={isRunning || pageImgBusy}
            >
              <Play size={14} />
              Auto-Extract All {detection.totalSlides} Slides (Raw Images → PDF)
            </button>
          )}

          <button
            className="btn btn-primary"
            onClick={() => void handleScanPageImages()}
            disabled={pageImgBusy || isRunning}
          >
            <RefreshCw size={13} />
            {pageImgBusy ? 'Scanning Images...' : 'Scan Images on Current Page'}
          </button>

          {filteredPageImages.length > 0 && (
            <>
              <div className="row-between">
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Showing {filteredPageImages.length} image(s)
                </span>
                <div className="row">
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setSelectedImageUrls(new Set(filteredPageImages.map((i) => i.url)))
                    }
                  >
                    Select All
                  </button>
                  <button className="btn btn-sm" onClick={() => setSelectedImageUrls(new Set())}>
                    None
                  </button>
                </div>
              </div>

              <div
                style={{
                  maxHeight: 200,
                  overflowY: 'auto',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 6,
                }}
              >
                {filteredPageImages.map((img) => {
                  const checked = selectedImageUrls.has(img.url);
                  return (
                    <label
                      key={img.id}
                      style={{
                        border: checked
                          ? '2px solid var(--primary)'
                          : '1px solid var(--border)',
                        borderRadius: 6,
                        padding: 4,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                        background: 'var(--surface-muted)',
                      }}
                    >
                      <img
                        src={img.url}
                        alt={img.filename}
                        style={{
                          width: '100%',
                          height: 54,
                          objectFit: 'contain',
                          background: '#0f172a',
                          borderRadius: 4,
                        }}
                      />
                      <div className="row" style={{ gap: 4, fontSize: 10 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = new Set(selectedImageUrls);
                            if (e.target.checked) next.add(img.url);
                            else next.delete(img.url);
                            setSelectedImageUrls(next);
                          }}
                        />
                        <span className="truncate">
                          {img.slideNumber ? `#${img.slideNumber} ` : ''}
                          {img.width}×{img.height}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>

              <button
                className="btn btn-primary"
                onClick={() => void handleImportSelectedImages()}
                disabled={selectedImageUrls.size === 0 || pageImgBusy}
              >
                <FileText size={14} />
                Load {selectedImageUrls.size} Selected Image(s) for PDF / ZIP
              </button>
            </>
          )}
        </section>
      ) : engineTab === 'img2pdf' ? (
        <section className="card">
          <div className="card-title">
            <span>Convert Downloaded Images to PDF</span>
          </div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            Select your downloaded slide images (<code>slide_001.png ...</code>). They will be
            sorted in numerical order and saved as a clean PDF inside a folder with your title.
          </p>
          <label>
            Folder &amp; PDF Title
            <input
              type="text"
              className="input"
              value={localPdfTitle}
              onChange={(e) => setLocalPdfTitle(e.target.value)}
              placeholder="Presentation_Slides"
            />
          </label>
          <label className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
            <Upload size={13} />
            Select Slide Images (PNG / JPG / WebP)
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              style={{ display: 'none' }}
              onChange={handleLocalImagesSelect}
            />
          </label>
          {localImages.length > 0 && (
            <div className="stat-box">
              <strong>{localImages.length} image(s) selected</strong>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                First: {localImages[0].name} → Last: {localImages[localImages.length - 1].name}
              </div>
            </div>
          )}
          <div className="grid-2">
            <select
              className="select"
              value={pdfPageMode}
              onChange={(e) => setPdfPageMode(e.target.value as PdfPageMode)}
            >
              <option value="original">Original Aspect Ratio</option>
              <option value="a4-landscape">Fit to A4 Landscape</option>
            </select>
            <input
              type="number"
              className="input"
              min={0}
              max={72}
              value={pdfMarginPt}
              onChange={(e) => setPdfMarginPt(Math.max(0, Number(e.target.value) || 0))}
              title="Margin in points"
            />
          </div>
          <button
            className="btn btn-primary"
            onClick={() => void handleBuildLocalImagesPdf()}
            disabled={localImages.length === 0 || localPdfBusy}
          >
            <FileText size={14} />
            {localPdfBusy ? 'Building PDF...' : 'Create & Download PDF'}
          </button>
        </section>
      ) : engineTab === 'h5p' ? (
        <section className="card">
          <div className="card-title">
            <span>H5P Direct Extraction (Permitted Only)</span>
          </div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            Inspects official <code>.h5p</code> archives (<code>content.json</code> & mapped images) when export is enabled by the LMS. Visual Capture (Engine B) is recommended for full composite slide renders.
          </p>

          {detection?.h5pExportAvailable && detection.h5pExportUrl ? (
            <div className="row wrap">
              <button
                className="btn btn-primary btn-sm"
                onClick={() => void handleInspectExportUrl()}
                disabled={h5pBusy}
              >
                <Archive size={13} />
                {h5pBusy ? 'Reading .h5p...' : 'Parse Permitted H5P Export'}
              </button>
              <a
                href={detection.h5pExportUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Download .h5p
              </a>
            </div>
          ) : (
            <div className="alert alert-info">
              Official H5P Download/Export button is disabled or absent on this page. You can still inspect a permitted local <code>.h5p</code> file below.
            </div>
          )}

          <label className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
            <Upload size={13} />
            Load Local .h5p Package
            <input
              type="file"
              accept=".h5p,.zip"
              style={{ display: 'none' }}
              onChange={(e) => void handleH5pFileUpload(e)}
            />
          </label>

          {h5pInspection && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row-between">
                <strong>{h5pInspection.title}</strong>
                <span className="badge badge-primary">
                  {h5pInspection.totalSlides} slides • {h5pInspection.totalAssetFiles} assets
                </span>
              </div>
              <div style={{ maxHeight: 160, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {h5pInspection.slides.map((s) => (
                  <div key={s.slideNumber} className="stat-box">
                    <div className="row-between">
                      <strong>Slide {s.slideNumber}</strong>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {s.resources.length} resource(s)
                      </span>
                    </div>
                    {s.resources.map((r, i) => (
                      <div key={i} style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        • {r.filename} ({r.elementType})
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Start Position & Capture Controls */}
          <section className="card">
            <div className="card-title">
              <span>Capture Configuration</span>
              <span className="badge badge-neutral">
                Format: {(settings?.imageFormat ?? 'png').toUpperCase()}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="row">
                <input
                  type="radio"
                  name="startMode"
                  checked={startMode === 'from-slide-1'}
                  onChange={() => setStartMode('from-slide-1')}
                  disabled={isRunning}
                />
                <span>Start from Slide 1 (auto-rewinds safely)</span>
              </label>
              <label className="row">
                <input
                  type="radio"
                  name="startMode"
                  checked={startMode === 'from-current'}
                  onChange={() => setStartMode('from-current')}
                  disabled={isRunning}
                />
                <span>
                  Start from Current Slide ({detection?.currentSlide || 1} →{' '}
                  {detection?.totalSlides || 1})
                </span>
              </label>
              <label className="row">
                <input
                  type="radio"
                  name="startMode"
                  checked={startMode === 'range'}
                  onChange={() => setStartMode('range')}
                  disabled={isRunning}
                />
                <span>Capture Selected Range:</span>
              </label>

              {startMode === 'range' && (
                <div className="row" style={{ paddingLeft: 20 }}>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    max={detection?.totalSlides || 999}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(Math.max(1, Number(e.target.value) || 1))}
                    style={{ width: 76 }}
                  />
                  <span>to</span>
                  <input
                    type="number"
                    className="input"
                    min={rangeStart}
                    max={detection?.totalSlides || 999}
                    value={rangeEnd}
                    onChange={(e) =>
                      setRangeEnd(Math.max(rangeStart, Number(e.target.value) || rangeStart))
                    }
                    style={{ width: 76 }}
                  />
                </div>
              )}

              {session && (isPaused || session.status === 'cancelled' || session.status === 'error') && (
                <label className="row">
                  <input
                    type="radio"
                    name="startMode"
                    checked={startMode === 'resume'}
                    onChange={() => setStartMode('resume')}
                    disabled={isRunning}
                  />
                  <span>
                    Resume Previous Session ({session.capturedSlides.length}/{targetTotal} saved)
                  </span>
                </label>
              )}
            </div>

            <div className="row wrap">
              {!isRunning && (
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => void handleStartCapture()}
                  disabled={!detection?.detected && !manualRegion && startMode !== 'resume'}
                >
                  <Play size={14} />
                  {startMode === 'resume' ? 'Resume Previous Session' : 'Start Capture'}
                </button>
              )}
              {isRunning && (
                <button className="btn btn-sm" style={{ flex: 1 }} onClick={() => void handlePause()}>
                  <Pause size={14} />
                  Pause
                </button>
              )}
              {isPaused && (
                <button
                  className="btn btn-success"
                  style={{ flex: 1 }}
                  onClick={() => void handleResume()}
                >
                  <Play size={14} />
                  Resume
                </button>
              )}
              {(isRunning || isPaused) && (
                <button className="btn btn-danger btn-sm" onClick={() => void handleCancel()}>
                  <Square size={13} />
                  Cancel
                </button>
              )}
              {session && !isRunning && (
                <button
                  className="btn btn-sm"
                  onClick={() => void handleClearSession()}
                  title="Clear temporary captured slides"
                >
                  <Trash2 size={13} />
                  Clear
                </button>
              )}
            </div>
          </section>

          {/* Live Capture Progress */}
          {session && (
            <section className="card">
              <div className="card-title">
                <span>Capture Status</span>
                <span
                  className={`badge ${
                    session.status === 'completed'
                      ? 'badge-success'
                      : session.status === 'paused' || session.status === 'error'
                        ? 'badge-warn'
                        : 'badge-primary'
                  }`}
                >
                  {session.status.toUpperCase()}
                </span>
              </div>

              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progressPct}%` }} />
              </div>

              <div className="row-between" style={{ fontSize: 12 }}>
                <span>{session.phaseMessage}</span>
                <strong>{progressPct}%</strong>
              </div>

              <div className="grid-3">
                <div className="stat-box">
                  <div className="stat-label">Current</div>
                  <div className="stat-value">
                    {session.currentSlide} / {session.totalSlides}
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">Captured</div>
                  <div className="stat-value" style={{ color: 'var(--success)' }}>
                    {session.capturedSlides.length}
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">Failed</div>
                  <div
                    className="stat-value"
                    style={{
                      color:
                        Object.keys(session.failedSlides).length > 0
                          ? 'var(--danger)'
                          : 'var(--text)',
                    }}
                  >
                    {Object.keys(session.failedSlides).length}
                  </div>
                </div>
              </div>

              {latestThumb && (
                <div className="row" style={{ gap: 10 }}>
                  <img
                    src={latestThumb.thumbnailDataUrl}
                    alt={latestThumb.filename}
                    style={{
                      width: 112,
                      height: 63,
                      objectFit: 'contain',
                      borderRadius: 6,
                      background: '#0f172a',
                      border: '1px solid var(--border)',
                    }}
                  />
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    <div>
                      <strong>Latest:</strong> {latestThumb.filename}
                    </div>
                    <div>
                      {latestThumb.width}×{latestThumb.height} px • {formatBytes(latestThumb.byteSize)}
                    </div>
                    {typeof latestThumb.duplicateOfSlide === 'number' && (
                      <span className="badge badge-warn">
                        Matches Slide {latestThumb.duplicateOfSlide}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {missingSlides.length > 0 && !isRunning && (
                <div className="alert alert-warn">
                  <div className="row">
                    <AlertTriangle size={14} />
                    <strong>Missing Slides ({missingSlides.length}):</strong>{' '}
                    {missingSlides.slice(0, 12).join(', ')}
                    {missingSlides.length > 12 ? '...' : ''}
                  </div>
                  <div className="row wrap">
                    {missingSlides.slice(0, 4).map((num) => (
                      <button
                        key={num}
                        className="btn btn-sm"
                        onClick={() => void handleRetrySlide(num)}
                      >
                        <RotateCcw size={11} />
                        Retry Slide {num}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {duplicateList.length > 0 && (
                <div className="alert alert-info">
                  <strong>Duplicate Notice:</strong> {duplicateList.length} slide(s) match an
                  earlier capture (kept for inspection).
                </div>
              )}
            </section>
          )}

          {/* Export & Preview Strip */}
          {slides.length > 0 && session && (
            <section className="card">
              <div className="card-title">
                <span>Review & Export ({slides.length} slides)</span>
                <button className="btn btn-sm" onClick={() => openPage('review.html')}>
                  <CheckCircle2 size={12} />
                  Full Preview Grid
                </button>
              </div>

              <div className="thumb-strip">
                {slides.slice(0, 16).map((s) => (
                  <div key={s.id} className="thumb-mini">
                    <img src={s.thumbnailDataUrl} alt={s.filename} />
                    <div className="thumb-mini-label">#{s.slideNumber}</div>
                  </div>
                ))}
              </div>

              <div className="grid-2">
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>PDF Page Size</label>
                  <select
                    className="select"
                    value={pdfPageMode}
                    onChange={(e) => setPdfPageMode(e.target.value as PdfPageMode)}
                  >
                    <option value="original">Original Aspect Ratio</option>
                    <option value="a4-landscape">Fit to A4 Landscape</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Margin (pt)</label>
                  <input
                    type="number"
                    className="input"
                    min={0}
                    max={72}
                    value={pdfMarginPt}
                    onChange={(e) => setPdfMarginPt(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              <label className="row" style={{ fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={includePdfInZip}
                  onChange={(e) => setIncludePdfInZip(e.target.checked)}
                />
                <span>Include PDF inside ZIP archive</span>
              </label>

              <div className="grid-2">
                <button
                  className="btn btn-primary"
                  onClick={() => void handleExport('pdf')}
                  disabled={exporting || isRunning}
                >
                  <FileText size={14} />
                  Download PDF
                </button>
                <button
                  className="btn"
                  onClick={() => void handleExport('zip')}
                  disabled={exporting || isRunning}
                >
                  <FileArchive size={14} />
                  Download Images (ZIP)
                </button>
              </div>
              {confirmIncompleteExport && (
                <div className="alert alert-warn">
                  <span>
                    {missingSlides.length} slide(s) missing ({missingSlides.slice(0, 8).join(', ')}
                    {missingSlides.length > 8 ? '...' : ''}). Export anyway with {slides.length}{' '}
                    captured slides?
                  </span>
                  <div className="row">
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleExport(confirmIncompleteExport, true)}
                    >
                      Yes, Export Anyway
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => setConfirmIncompleteExport(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <button
                className="btn btn-success"
                onClick={() => void handleExport('both')}
                disabled={exporting || isRunning}
              >
                <Archive size={14} />
                {exporting ? 'Preparing Files...' : 'Download Both (PDF + ZIP)'}
              </button>
              <button
                className="btn btn-sm"
                onClick={() => void handleExportIndividual()}
                disabled={exporting || isRunning}
              >
                <FolderDown size={13} />
                Download Individual PNGs to Folder
              </button>
              {errorBanner && (
                <div className="alert alert-danger">
                  <strong>Export Error:</strong> {errorBanner}
                </div>
              )}
              {statusMessage && (
                <div className="alert alert-info">
                  <span>{statusMessage}</span>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
