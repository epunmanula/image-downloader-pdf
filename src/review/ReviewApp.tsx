import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Eye,
  FileArchive,
  FileText,
  FolderDown,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { RuntimeMessage } from '@/shared/messages';
import type {
  CaptureSessionMetadata,
  PdfPageMode,
  SlideSummaryItem,
  StoredSlideImage,
} from '@/shared/types';
import { computeMissingSlides, formatBytes } from '@/shared/utils';
import {
  getSlideImage,
  getSlideSummariesBySession,
  setSlideRemoved,
} from '@/storage/indexedDb';
import { getActiveSession, getSettings } from '@/storage/settings';

async function sendBg<T = Record<string, unknown>>(message: RuntimeMessage): Promise<T> {
  const res = (await chrome.runtime.sendMessage(message)) as { ok: boolean; error?: string } & T;
  if (!res?.ok) {
    throw new Error(res?.error || 'Background request failed.');
  }
  return res;
}

export const ReviewApp: React.FC = () => {
  const [session, setSession] = useState<CaptureSessionMetadata | null>(null);
  const [slides, setSlides] = useState<SlideSummaryItem[]>([]);
  const [pdfPageMode, setPdfPageMode] = useState<PdfPageMode>('original');
  const [marginPt, setMarginPt] = useState<number>(0);
  const [includePdfInZip, setIncludePdfInZip] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [message, setMessage] = useState<string>('');
  const [error, setError] = useState<string>('');

  const [lightboxSlide, setLightboxSlide] = useState<StoredSlideImage | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string>('');

  const loadAll = useCallback(async () => {
    const [activeSession, settings] = await Promise.all([getActiveSession(), getSettings()]);
    setSession(activeSession);
    setPdfPageMode(settings.pdfPageMode);
    setMarginPt(settings.pdfMarginPt);
    setIncludePdfInZip(settings.includePdfInZip);
    if (activeSession) {
      const all = await getSlideSummariesBySession(activeSession.sessionId, true);
      setSlides(all);
    } else {
      setSlides([]);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      if (lightboxUrl) URL.revokeObjectURL(lightboxUrl);
    };
  }, [lightboxUrl]);

  const activeSlides = useMemo(() => slides.filter((s) => !s.removed), [slides]);

  const missingSlides = useMemo(() => {
    if (!session) return [];
    return computeMissingSlides(
      session.startSlide,
      session.endSlide,
      activeSlides.map((s) => s.slideNumber)
    );
  }, [session, activeSlides]);

  const duplicateCount = useMemo(
    () => activeSlides.filter((s) => typeof s.duplicateOfSlide === 'number').length,
    [activeSlides]
  );

  const handleToggleRemoved = async (slide: SlideSummaryItem) => {
    await setSlideRemoved(slide.sessionId, slide.slideNumber, !slide.removed);
    await loadAll();
  };

  const openLightbox = async (slide: SlideSummaryItem) => {
    const full = await getSlideImage(slide.sessionId, slide.slideNumber);
    if (!full) return;
    if (lightboxUrl) URL.revokeObjectURL(lightboxUrl);
    const url = URL.createObjectURL(full.blob);
    setLightboxUrl(url);
    setLightboxSlide(full);
  };

  const closeLightbox = () => {
    if (lightboxUrl) URL.revokeObjectURL(lightboxUrl);
    setLightboxUrl('');
    setLightboxSlide(null);
  };

  const handleExport = async (kind: 'pdf' | 'zip' | 'both') => {
    if (!session) return;
    setError('');
    setMessage('');
    if (missingSlides.length > 0 && kind !== 'zip') {
      const ok = window.confirm(
        `${missingSlides.length} slide(s) are missing (${missingSlides.join(', ')}). Export PDF with ${activeSlides.length} slides anyway?`
      );
      if (!ok) return;
    }
    setExporting(true);
    try {
      const msg: RuntimeMessage =
        kind === 'pdf'
          ? { type: 'BG_EXPORT_PDF', sessionId: session.sessionId, session, pageMode: pdfPageMode, marginPt }
          : kind === 'zip'
            ? {
                type: 'BG_EXPORT_ZIP',
                sessionId: session.sessionId,
                session,
                includePdf: includePdfInZip,
                pageMode: pdfPageMode,
                marginPt,
              }
            : {
                type: 'BG_EXPORT_BOTH',
                sessionId: session.sessionId,
                session,
                includePdfInZip,
                pageMode: pdfPageMode,
                marginPt,
              };
      const res = await sendBg<{ files: string[]; slideCount: number; pdfPageCount: number }>(msg);
      setMessage(
        `Exported ${res.files.join(' & ')} (${res.slideCount} slides${
          res.pdfPageCount ? `, ${res.pdfPageCount} PDF pages` : ''
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleIndividualExport = async () => {
    if (!session) return;
    setExporting(true);
    setError('');
    try {
      const res = await sendBg<{ count: number }>({
        type: 'BG_EXPORT_INDIVIDUAL_FILES',
        sessionId: session.sessionId,
      });
      setMessage(`Downloaded ${res.count} individual slide files.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="page-container">
      <header className="header-bar">
        <div className="brand">
          <img src="icons/icon48.png" alt="LMS Slide Saver" className="brand-icon" />
          <div>
            <div className="brand-title">
              Slide Review & Order Inspector — {session?.title || 'No Session'}
            </div>
            <div className="brand-sub">{session?.pageUrl || 'Capture a presentation first'}</div>
          </div>
        </div>
        <div className="row">
          <button
            className="btn btn-sm"
            onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('options.html') })}
          >
            Settings
          </button>
        </div>
      </header>

      {error && <div className="alert alert-danger">{error}</div>}
      {message && <div className="alert alert-info">{message}</div>}

      {session && (
        <section className="card">
          <div className="row-between wrap">
            <div className="row wrap">
              <span className="badge badge-success">
                <CheckCircle2 size={12} /> {activeSlides.length} Active Slides
              </span>
              <span className="badge badge-neutral">
                Expected Range: {session.startSlide}–{session.endSlide} (of {session.totalSlides})
              </span>
              {missingSlides.length > 0 && (
                <span className="badge badge-danger">
                  <AlertTriangle size={12} /> {missingSlides.length} Missing:{' '}
                  {missingSlides.join(', ')}
                </span>
              )}
              {duplicateCount > 0 && (
                <span className="badge badge-warn">
                  {duplicateCount} Duplicate Image(s) Flagged
                </span>
              )}
            </div>

            <div className="row wrap">
              <select
                className="select"
                style={{ width: 170 }}
                value={pdfPageMode}
                onChange={(e) => setPdfPageMode(e.target.value as PdfPageMode)}
              >
                <option value="original">PDF: Original Aspect Ratio</option>
                <option value="a4-landscape">PDF: Fit to A4 Landscape</option>
              </select>
              <input
                type="number"
                className="input"
                style={{ width: 80 }}
                min={0}
                max={72}
                value={marginPt}
                onChange={(e) => setMarginPt(Math.max(0, Number(e.target.value) || 0))}
                title="Margin in points"
              />
              <label className="row" style={{ fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={includePdfInZip}
                  onChange={(e) => setIncludePdfInZip(e.target.checked)}
                />
                PDF in ZIP
              </label>
              <button
                className="btn btn-primary"
                onClick={() => void handleExport('pdf')}
                disabled={exporting || activeSlides.length === 0}
              >
                <FileText size={14} />
                Download PDF
              </button>
              <button
                className="btn"
                onClick={() => void handleExport('zip')}
                disabled={exporting || activeSlides.length === 0}
              >
                <FileArchive size={14} />
                Download ZIP
              </button>
              <button
                className="btn btn-success"
                onClick={() => void handleExport('both')}
                disabled={exporting || activeSlides.length === 0}
              >
                <Archive size={14} />
                Download Both
              </button>
              <button
                className="btn btn-sm"
                onClick={() => void handleIndividualExport()}
                disabled={exporting || activeSlides.length === 0}
              >
                <FolderDown size={13} />
                Individual Files
              </button>
            </div>
          </div>
        </section>
      )}

      {slides.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            No captured slides in local IndexedDB yet. Open a Moodle H5P presentation and run
            Capture from the extension popup.
          </p>
        </div>
      ) : (
        <div className="review-grid">
          {slides.map((slide) => (
            <div key={slide.id} className={`slide-card ${slide.removed ? 'removed' : ''}`}>
              <div className="slide-card-img-wrap" onClick={() => void openLightbox(slide)}>
                <img src={slide.thumbnailDataUrl} alt={slide.filename} />
              </div>
              <div className="slide-card-body">
                <div className="row-between">
                  <strong>
                    Slide {slide.slideNumber} ({slide.filename})
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatBytes(slide.byteSize)}
                  </span>
                </div>
                <div className="row-between">
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {slide.width}×{slide.height} px
                  </span>
                  {typeof slide.duplicateOfSlide === 'number' && (
                    <span className="badge badge-warn">
                      Dup of #{slide.duplicateOfSlide}
                    </span>
                  )}
                </div>
                <div className="row-between">
                  <button className="btn btn-sm" onClick={() => void openLightbox(slide)}>
                    <Eye size={12} />
                    Inspect
                  </button>
                  <button
                    className={`btn btn-sm ${slide.removed ? 'btn-primary' : ''}`}
                    onClick={() => void handleToggleRemoved(slide)}
                  >
                    {slide.removed ? (
                      <>
                        <RotateCcw size={12} /> Restore
                      </>
                    ) : (
                      <>
                        <Trash2 size={12} /> Remove
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {lightboxSlide && lightboxUrl && (
        <div className="modal-backdrop" onClick={closeLightbox}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>
                Slide {lightboxSlide.slideNumber} — {lightboxSlide.filename} ({lightboxSlide.width}×
                {lightboxSlide.height} px)
              </strong>
              <button className="btn btn-sm" onClick={closeLightbox}>
                <X size={14} />
                Close
              </button>
            </div>
            <img src={lightboxUrl} alt={lightboxSlide.filename} />
          </div>
        </div>
      )}
    </div>
  );
};
