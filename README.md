<div align="center">

![LMS Slide Saver Banner](docs/assets/banner.png)

# LMS Slide Saver

**Automatic Moodle H5P Slide Extractor, Visual Capturer & Local PDF/ZIP Exporter**

[![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](public/manifest.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](tsconfig.json)
[![React](https://img.shields.io/badge/React-18-0ea5e9?style=for-the-badge&logo=react&logoColor=white)](src/popup/PopupApp.tsx)
[![Local Only](https://img.shields.io/badge/Privacy-100%25%20Local-059669?style=for-the-badge)](#security--privacy)

</div>

---

## Overview

**LMS Slide Saver** is a Manifest V3 Chrome Extension for saving authorized **Moodle H5P Course Presentation** slides (`/mod/hvp/view.php`, `/mod/h5pactivity/`, and embedded H5P iframes) as sequentially numbered images and an ordered PDF. Everything runs locally in the browser with no external backend.

### Live Screenshots

<div align="center">

| Presentation Detection (63 Slides) | Live Sequential Capture |
| :---: | :---: |
| ![Presentation Detection](docs/assets/screenshot-detection.png) | ![Live Capture Progress](docs/assets/screenshot-capture.png) |

</div>

### Workflow Preview

<div align="center">

![LMS Slide Saver Workflow Demo](docs/assets/demo.gif)

</div>

---

## Extraction Modes

| Mode | Best For | How It Works |
|------|----------|--------------|
| **Visual Capture** | Interactive or multi-layered H5P slides with text, diagrams, and layouts | Automatically navigates `1 → N`, waits for DOM stabilization, fonts, and lazy images, then crops strictly to the active slide stage (`.h5p-slide.h5p-current`) |
| **Raw Images** | Presentations built from uploaded slide images (`<img>` / CSS backgrounds) | Scans and extracts original image URLs directly in `1..N` slide order with size filters and zero screenshot borders (falls back to visual crop if a slide has no image) |
| **Files → PDF** | Combining slide images already saved on disk | Select local `slide_*.png` / `.jpg` / `.webp` files, sort numerically, and export as an ordered PDF |
| **H5P Pkg** | Courses with official `.h5p` download enabled | Parses `h5p.json` and `content/content.json` from permitted `.h5p` packages to inspect slide structure and media mappings |

---

## Features

- **Moodle & H5P Detection**: Recognizes legacy `mod_hvp` (`/mod/hvp/view.php`), `mod_h5pactivity`, same-origin/cross-origin H5P iframes, presentation titles, slide counters, and navigation buttons using a configurable selector registry and `MAIN`-world `H5P` runtime inspection.
- **Start & Resume Controls**:
  - **Start from Slide 1** (automatically steps backward from any slide and optionally restores your initial slide afterward).
  - **Start from Current Slide** or **Capture Selected Range**.
  - **Pause / Resume / Cancel / Retry Failed Slide**: Progress and image blobs persist in **IndexedDB** + `chrome.storage.local` so sessions survive pauses, tab switches, or service worker restarts.
- **Manual Region Picker**: Click an element or drag a custom rectangle on the page when automatic stage detection needs adjustment.
- **Organized Exports (`Downloads/<Presentation_Title>/`)**:
  - **PDF (`pdf-lib`)**: Supports **Original Aspect Ratio** and **Fit to A4 Landscape** with configurable margins.
  - **ZIP (`JSZip`)**: Exports `/Presentation_Images/slide_001.png ...` + `manifest.json` (dimensions, SHA-256 hashes, missing slides, duplicate flags) with optional PDF inclusion.
  - **Individual Files**: Option to download sequential PNGs directly into a title-named folder.
- **Slide Review Grid**: Full-tab preview (`review.html`) to verify order, inspect full-resolution slides, flag duplicates/missing slides, and remove or restore slides before export.

---

## Installation (Chrome Developer Mode)

### Prerequisites
- **Node.js 20+** and **npm**
- Google Chrome (or any Chromium browser supporting Manifest V3)

### Build & Load Unpacked

```bash
git clone https://github.com/epunmanula/image-downloader-pdf.git
cd image-downloader-pdf
npm install
npm run build
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `dist/` directory.
4. Pin **LMS Slide Saver** to the toolbar.

---

## Usage

1. Sign in to Moodle and open an authorized H5P presentation (`/mod/hvp/view.php?id=...`).
2. Click the **LMS Slide Saver** icon to scan the presentation.
3. Choose **Visual Capture** (select **Start from Slide 1** → **Start Capture**) or **Raw Images** (**Auto-Extract All Slides** / **Scan Images on Current Page**).
   - Keep the presentation tab active while slides advance automatically (switching tabs pauses capture safely).
   - If the presentation is inside a cross-origin iframe, click **Grant Access to Embedded Presentation** when prompted.
4. Open **Preview** to inspect captured slides in order if needed.
5. Click **Download PDF**, **Download Images (ZIP)**, or **Download Both (PDF + ZIP)** — exported files save into `Downloads/<Presentation_Title>/`.

---

## Security & Privacy

- **Local Processing Only**: No external servers, analytics, or uploads. All captured slides, IndexedDB data, PDFs, and ZIP archives stay on your device.
- **Least-Privilege Permissions**: Uses `activeTab`, `scripting`, `downloads`, `storage`, and `offscreen`, with `optional_host_permissions` requested only for specific embedded iframe origins after user click.
- **Respects LMS Permissions**: Operates within your normal browser session; never reads passwords/cookies and never bypasses disabled H5P export settings.

---

## Development & Tests

```bash
npm run typecheck   # TypeScript check (tsc --noEmit)
npm run lint        # ESLint
npm test            # Vitest unit tests
npm run build       # Production MV3 bundle in dist/
```

See [docs/INTEGRATION_TEST_PLAN.md](docs/INTEGRATION_TEST_PLAN.md) for the test checklist.

---

## Project Structure

```text
├── public/
│   ├── manifest.json            # Chrome Extension Manifest V3
│   └── icons/                   # Extension icons (16, 48, 128)
├── src/
│   ├── background/              # Service worker orchestrator & MAIN-world H5P probe
│   ├── content/                 # Detector, navigation engine, raw image extractor, manual picker
│   ├── offscreen/               # OffscreenCanvas cropping, hashing & export worker
│   ├── export/                  # pdf-lib generator, JSZip packager, .h5p archive parser
│   ├── storage/                 # IndexedDB blob store & chrome.storage.local settings
│   ├── popup/                   # React popup UI
│   ├── review/                  # Full-tab slide review & order inspector
│   └── options/                 # Settings, custom selectors & diagnostic logs
├── tests/                       # Vitest unit test suites
└── docs/
    ├── INTEGRATION_TEST_PLAN.md # Verification matrix
    └── assets/                  # Screenshots, banner & workflow GIF
```
