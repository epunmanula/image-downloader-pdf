import React, { useEffect, useState } from 'react';
import { RotateCcw, Save, Trash2 } from 'lucide-react';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import { clearLogs, getLogs } from '@/shared/logger';
import type { ExtensionSettings, ImageFormat, LogEntry, PdfPageMode } from '@/shared/types';
import { clearAllSlides } from '@/storage/indexedDb';
import { getSettings, resetSettings, saveSettings } from '@/storage/settings';

function parseCsvList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const OptionsApp: React.FC = () => {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [savedNotice, setSavedNotice] = useState<string>('');

  const [rootsInput, setRootsInput] = useState('');
  const [stagesInput, setStagesInput] = useState('');
  const [nextInput, setNextInput] = useState('');
  const [prevInput, setPrevInput] = useState('');
  const [countersInput, setCountersInput] = useState('');

  useEffect(() => {
    void (async () => {
      const [s, l] = await Promise.all([getSettings(), getLogs()]);
      setSettings(s);
      setLogs(l);
      setRootsInput((s.customSelectors.presentationRoots ?? []).join(', '));
      setStagesInput((s.customSelectors.slideStageContainers ?? []).join(', '));
      setNextInput((s.customSelectors.nextButtons ?? []).join(', '));
      setPrevInput((s.customSelectors.prevButtons ?? []).join(', '));
      setCountersInput((s.customSelectors.progressIndicators ?? []).join(', '));
    })();
  }, []);

  const handleSave = async () => {
    const next = await saveSettings({
      ...settings,
      customSelectors: {
        presentationRoots: parseCsvList(rootsInput),
        slideStageContainers: parseCsvList(stagesInput),
        nextButtons: parseCsvList(nextInput),
        prevButtons: parseCsvList(prevInput),
        progressIndicators: parseCsvList(countersInput),
      },
    });
    setSettings(next);
    setSavedNotice('Settings saved.');
    setTimeout(() => setSavedNotice(''), 2500);
  };

  const handleReset = async () => {
    const next = await resetSettings();
    setSettings(next);
    setRootsInput('');
    setStagesInput('');
    setNextInput('');
    setPrevInput('');
    setCountersInput('');
    setSavedNotice('Settings restored to defaults.');
  };

  const handleClearStorage = async () => {
    await clearAllSlides();
    await chrome.runtime.sendMessage({ type: 'BG_CLEAR_SESSION' });
    setSavedNotice('Cleared all stored slide images from IndexedDB.');
  };

  return (
    <div className="page-container">
      <header className="header-bar">
        <div className="brand">
          <img src="icons/icon48.png" alt="LMS Slide Saver" className="brand-icon" />
          <div>
            <div className="brand-title">LMS Slide Saver — Settings & Diagnostics</div>
            <div className="brand-sub">All slide captures and processing stay strictly on this device.</div>
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => void handleReset()}>
            <RotateCcw size={14} />
            Reset Defaults
          </button>
          <button className="btn btn-primary" onClick={() => void handleSave()}>
            <Save size={14} />
            Save Settings
          </button>
        </div>
      </header>

      {savedNotice && <div className="alert alert-info">{savedNotice}</div>}

      <div className="grid-2">
        <section className="card">
          <div className="card-title">Image & PDF Defaults</div>
          <label>
            Image Format
            <select
              className="select"
              value={settings.imageFormat}
              onChange={(e) =>
                setSettings({ ...settings, imageFormat: e.target.value as ImageFormat })
              }
            >
              <option value="png">PNG (Lossless Default)</option>
              <option value="jpeg">JPEG</option>
              <option value="webp">WebP</option>
            </select>
          </label>
          <label>
            Lossy Quality (JPEG/WebP): {Math.round(settings.imageQuality * 100)}%
            <input
              type="range"
              min={0.7}
              max={1}
              step={0.05}
              value={settings.imageQuality}
              onChange={(e) =>
                setSettings({ ...settings, imageQuality: Number(e.target.value) })
              }
              style={{ width: '100%' }}
            />
          </label>
          <label>
            Default PDF Page Mode
            <select
              className="select"
              value={settings.pdfPageMode}
              onChange={(e) =>
                setSettings({ ...settings, pdfPageMode: e.target.value as PdfPageMode })
              }
            >
              <option value="original">Original Slide Aspect Ratio</option>
              <option value="a4-landscape">Fit to A4 Landscape</option>
            </select>
          </label>
          <label>
            Default PDF Margin (points)
            <input
              type="number"
              className="input"
              min={0}
              max={72}
              value={settings.pdfMarginPt}
              onChange={(e) =>
                setSettings({ ...settings, pdfMarginPt: Math.max(0, Number(e.target.value) || 0) })
              }
            />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={settings.includePdfInZip}
              onChange={(e) => setSettings({ ...settings, includePdfInZip: e.target.checked })}
            />
            Include PDF inside ZIP by default
          </label>
        </section>

        <section className="card">
          <div className="card-title">Navigation & Reliability</div>
          <label>
            DOM Settle Delay After Navigation (ms)
            <input
              type="number"
              className="input"
              min={100}
              max={5000}
              value={settings.navigationDelayMs}
              onChange={(e) =>
                setSettings({ ...settings, navigationDelayMs: Number(e.target.value) || 300 })
              }
            />
          </label>
          <label>
            Max Wait Per Slide Media/Fonts (ms)
            <input
              type="number"
              className="input"
              min={2000}
              max={30000}
              value={settings.maxWaitPerSlideMs}
              onChange={(e) =>
                setSettings({ ...settings, maxWaitPerSlideMs: Number(e.target.value) || 12000 })
              }
            />
          </label>
          <label>
            Max Retries Per Slide
            <input
              type="number"
              className="input"
              min={1}
              max={8}
              value={settings.maxRetriesPerSlide}
              onChange={(e) =>
                setSettings({ ...settings, maxRetriesPerSlide: Number(e.target.value) || 3 })
              }
            />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={settings.autoScrollIntoView}
              onChange={(e) =>
                setSettings({ ...settings, autoScrollIntoView: e.target.checked })
              }
            />
            Auto-scroll slide stage into viewport before capture
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={settings.restoreOriginalSlide}
              onChange={(e) =>
                setSettings({ ...settings, restoreOriginalSlide: e.target.checked })
              }
            />
            Restore original slide position after Start from Slide 1
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={settings.detectDuplicates}
              onChange={(e) => setSettings({ ...settings, detectDuplicates: e.target.checked })}
            />
            Flag duplicate captured slides (SHA-256)
          </label>
        </section>
      </div>

      <section className="card">
        <div className="card-title">Custom Selector Registry Overrides (Optional, comma-separated)</div>
        <div className="grid-2">
          <label>
            Presentation Root Selectors
            <input
              className="input"
              placeholder=".h5p-course-presentation, #custom-player"
              value={rootsInput}
              onChange={(e) => setRootsInput(e.target.value)}
            />
          </label>
          <label>
            Slide Stage Container Selectors
            <input
              className="input"
              placeholder=".h5p-slides-wrapper"
              value={stagesInput}
              onChange={(e) => setStagesInput(e.target.value)}
            />
          </label>
          <label>
            Next Slide Button Selectors
            <input
              className="input"
              placeholder=".h5p-footer-next-slide"
              value={nextInput}
              onChange={(e) => setNextInput(e.target.value)}
            />
          </label>
          <label>
            Previous Slide Button Selectors
            <input
              className="input"
              placeholder=".h5p-footer-previous-slide"
              value={prevInput}
              onChange={(e) => setPrevInput(e.target.value)}
            />
          </label>
        </div>
        <label>
          Slide Progress Counter Selectors
          <input
            className="input"
            placeholder=".h5p-footer-slide-count"
            value={countersInput}
            onChange={(e) => setCountersInput(e.target.value)}
          />
        </label>
      </section>

      <section className="card">
        <div className="card-title">
          <span>Storage & Diagnostic Logs ({logs.length})</span>
          <div className="row">
            <button className="btn btn-sm" onClick={() => void handleClearStorage()}>
              <Trash2 size={12} />
              Clear Stored Slides
            </button>
            <button
              className="btn btn-sm"
              onClick={async () => {
                await clearLogs();
                setLogs([]);
              }}
            >
              Clear Logs
            </button>
          </div>
        </div>
        <div style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {logs.length === 0 ? (
            <span style={{ color: 'var(--text-muted)' }}>No diagnostic logs recorded yet.</span>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="stat-box" style={{ fontSize: 11 }}>
                <div className="row-between">
                  <strong>
                    [{entry.level.toUpperCase()}] {entry.source}: {entry.message}
                  </strong>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {entry.details && <div style={{ color: 'var(--text-muted)' }}>{entry.details}</div>}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
