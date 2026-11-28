# LMS Slide Saver — Automatic Slide Downloader & PDF Generator

**LMS Slide Saver** is a privacy-first Chrome Extension (Manifest V3) built with TypeScript, React, Vite, `pdf-lib`, and `JSZip`. It automatically navigates authorized Moodle H5P Course Presentations slide-by-slide, captures clean cropped slide renders locally on your device, and exports them as a correctly ordered PDF and a numbered ZIP image archive.

## Key Features

- **Dynamic Moodle & H5P Detection Engine**: Recognizes Moodle legacy HVP (`/mod/hvp/view.php`), Moodle core `mod_h5pactivity`, embedded H5P iframes, and standalone H5P Course Presentations using a configurable selector registry, accessible labels, progress indicators, and `MAIN`-world `H5P` runtime inspection.
- **Cross-Origin Iframe Support (Least Privilege)**: Uses `activeTab` + `scripting` by default (never requesting unrestricted `<all_urls>` access). If an embedded presentation is hosted on a separate origin, the extension prompts for permission for that specific host only after user action.
- **Manual Region Picker Fallback**: Click an element or drag a custom rectangle over the slide stage if an LMS theme uses non-standard markup.
- **Engine B — Automatic Visual Slide Capture (Primary)**:
  - Crops strictly to the rendered slide stage (`.h5p-slides-wrapper`), excluding Moodle navigation, browser UI, H5P controls, and tooltips.
  - Accounts for `devicePixelRatio` and browser zoom.
  - Waits for DOM stabilization (`MutationObserver`), `document.fonts.ready`, lazy-loaded images, and `img.decode()`.
  - Supports **Start from Slide 1** (auto-rewinds safely from any slide and optionally restores position), **Start from Current Slide**, **Selected Range**, and **Resume Previous Session**.
  - Pauses safely if you switch tabs or reload, and stores captured image blobs in **IndexedDB** so progress survives pauses or service worker suspension.
- **Engine A — Permitted H5P Package Inspector**: When an LMS enables the official H5P Download/Export option (or when you load a permitted `.h5p` file locally), parses `h5p.json` and `content/content.json` to map slide structures and image assets without bypassing any LMS permissions.
- **Review Grid & Export Engines**:
  - Full thumbnail grid (`review.html`) to inspect slide order, view duplicate SHA-256 flags, spot missing slides, inspect full-resolution slides, and remove/restore unwanted captures before export.
  - **PDF (`pdf-lib`)**: Preserves exact order and aspect ratio (Original Aspect Ratio or Fit to A4 Landscape, configurable margins).
  - **ZIP (`JSZip`)**: Exports `/Presentation_Images/slide_001.png ...` plus `manifest.json` (and optional embedded PDF).
  - Supports **Download PDF**, **Download Images (ZIP)**, **Download Both**, or individual folder downloads.

## Installation (Load Unpacked in Chrome)

1. Ensure **Node.js 20+** and **npm** are installed.
2. Install dependencies and build the production bundle:
   ```bash
   npm install
   npm run build
   ```
   This creates the compiled extension inside the `dist/` directory.
3. Open Google Chrome and navigate to:
   ```
   chrome://extensions
   ```
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the `dist/` folder inside this repository.
6. Pin **LMS Slide Saver** to the Chrome toolbar for quick access.

## Usage Workflow

1. Log in normally to your Moodle LMS and open an authorized H5P Course Presentation (e.g., `/mod/hvp/view.php?id=...`).
2. Click the **LMS Slide Saver** extension icon.
3. Verify the detected slide count, current slide, and stage dimensions (or click **Pick Region Manually** if needed).
4. Choose a start mode (**Start from Slide 1**, **Current Slide**, **Range**, or **Resume**) and click **Start Capture**.
5. Keep the presentation tab active while slides advance automatically. Use **Pause** / **Resume** / **Cancel** anytime.
6. Click **Full Preview Grid** to inspect captured slides, then click **Download PDF**, **Download Images (ZIP)**, or **Download Both**.

## Privacy, Security & Limitations

- **100% Local Processing**: No backend server, no telemetry, no external uploads. All screenshots, IndexedDB records, PDFs, and ZIPs stay on your device.
- **Respects LMS Permissions**: Never extracts cookies/tokens, never stores passwords, and never bypasses disabled H5P exports or access controls.
- **Tab Visibility Requirement**: Chrome's `captureVisibleTab()` captures the currently visible tab; switching tabs or minimizing the window during capture automatically pauses the session safely until you return and resume.
- **Site Verification Note**: Compatibility with specific institutional Moodle deployments (such as `lms.nibmworldwide.com`) must be verified by running the extension against your authorized live session; automated tests in this repository validate the engines against simulated DOM and package fixtures.

## Project Structure

- `public/manifest.json` — Chrome Extension Manifest V3 configuration
- `src/background/` — Service worker capture orchestrator & `MAIN`-world H5P probe
- `src/content/` — DOM detector, configurable selector registry, navigation engine, manual region picker
- `src/offscreen/` — OffscreenCanvas screenshot cropper, SHA-256/dHash analyzer, export builder
- `src/storage/` — `chrome.storage.local` settings/session metadata & IndexedDB image store
- `src/export/` — `pdf-lib` PDF generator, `JSZip` archive builder, `.h5p` package parser
- `src/popup/`, `src/review/`, `src/options/` — React UI pages
- `tests/` — Vitest unit test suites
- `docs/INTEGRATION_TEST_PLAN.md` — Integration test matrix and acceptance checklist
