<div align="center">

![LMS Slide Saver Banner](docs/assets/banner.png)

# LMS Slide Saver

**Automatic Moodle H5P Course Presentation Slide Extractor, Visual Capturer & Local PDF/ZIP Generator**

[![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](public/manifest.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](tsconfig.json)
[![React](https://img.shields.io/badge/React-18-0ea5e9?style=for-the-badge&logo=react&logoColor=white)](src/popup/PopupApp.tsx)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local%20Processing-059669?style=for-the-badge)](#security--privacy)

</div>

---

## Overview

**LMS Slide Saver** is a production-ready Chrome Extension (Manifest V3) built to help students and educators save authorized **Moodle H5P Course Presentation** slides (`/mod/hvp/view.php`, `/mod/h5pactivity/`, and embedded H5P iframes) as clean, sequentially numbered images and an ordered PDF — **completely locally in your browser** without external servers or manual screenshot clicking.

### Live Workflow Preview

<div align="center">

![LMS Slide Saver Workflow Demo](docs/assets/demo.gif)

</div>

### Extension Interface & Slide Review Grid

<div align="center">

![LMS Slide Saver Popup and Review Grid](docs/assets/ui-showcase.png)

</div>

---

## Core Extraction Modes

| Mode | Best For | How It Works |
|------|----------|--------------|
| **Raw Images** | Presentations where slides are uploaded as images (`<img>` / CSS backgrounds) | Extracts original image URLs directly in `1..N` slide order (similar to `image-downloader`) with size filters, zero screenshot borders, and automatic fallback if a slide uses composite HTML |
| **Visual Capture** | Interactive / text-heavy H5P slides with layered diagrams & typography | Automatically navigates `1 → N`, waits for DOM stabilization, fonts, and lazy images, then crops strictly to `.h5p-slide.h5p-current` accounting for `devicePixelRatio` and Moodle's fixed top navbar |
| **Files → PDF** | Combining any already-downloaded slide images on disk | Lets you select local `slide_*.png` / `.jpg` / `.webp` files, sorts them numerically, and builds a clean PDF inside `Downloads/<Title>/` |
| **H5P Pkg (Engine A)** | Courses where the LMS enables official `.h5p` download/export | Parses `h5p.json` and `content/content.json` from permitted `.h5p` archives to inspect slide structure and asset mappings |

---

## Key Features

- **Smart Moodle & H5P Detection**: Dynamically detects Moodle legacy HVP (`/mod/hvp/view.php`), `mod_h5pactivity`, same-origin & cross-origin H5P iframes, presentation title, total slide count, current slide, and navigation controls using a configurable selector registry + `MAIN`-world `H5P` runtime inspection.
- **Flexible Start & Recovery Controls**:
  - **Start from Slide 1** (auto-rewinds safely from any slide, e.g., `30/58 → 1/58`, and optionally restores your original slide).
  - **Start from Current Slide** or **Capture Selected Range**.
  - **Pause / Resume / Cancel / Retry Failed Slide**: Progress and image blobs are persisted in **IndexedDB** + `chrome.storage.local` so captures survive pauses, tab switches, or service worker restarts.
- **Manual Region Picker Fallback**: Click an element or drag a custom rectangle on screen if an LMS theme uses custom markup.
- **Clean Export Pipeline (`Downloads/<Presentation_Title>/`)**:
  - **Ordered PDF (`pdf-lib`)**: Supports **Original Aspect Ratio** and **Fit to A4 Landscape** with configurable margins.
  - **Numbered ZIP (`JSZip`)**: Exports `/Presentation_Images/slide_001.png ...` + `manifest.json` (with dimensions, SHA-256 hashes, missing slides, and duplicate flags), plus optional PDF inclusion.
  - **Individual Files Option**: Save sequential PNGs directly into a title-named folder.
- **Full Slide Review Grid**: Inspect thumbnails in order, open full-resolution lightboxes, spot missing/duplicate slides, and remove or restore slides before exporting.

---

## Installation (Chrome Developer Mode)

### Prerequisites
- **Node.js 20+** and **npm**
- Google Chrome (or any Chromium-based browser supporting Manifest V3)

### Build & Load Unpacked

```bash
git clone https://github.com/epunmanula/image-downloader-pdf.git
cd image-downloader-pdf
npm install
npm run build
```

1. Open Chrome and go to `chrome://extensions`.
2. Toggle **Developer mode** ON (top-right corner).
3. Click **Load unpacked** and select the generated `dist/` folder.
4. Pin **LMS Slide Saver** to your Chrome toolbar.

---

## Usage Guide

1. Log in normally to your Moodle LMS and open an authorized H5P presentation (e.g., `/mod/hvp/view.php?id=...`).
2. Click the **LMS Slide Saver** extension icon to scan the presentation.
3. Choose **Raw Images** (click **Auto-Extract All Slides** or **Scan Images on Current Page**) or **Visual Capture** (choose **Start from Slide 1** and click **Start Capture**).
   - Keep the presentation tab active while slides advance automatically (switching tabs safely pauses capture).
   - If the slide is hosted inside a cross-origin iframe, click **Grant Access to Embedded Presentation** when prompted.
4. Inspect captured slides via **Full Preview Grid** if desired.
5. Click **Download PDF**, **Download Images (ZIP)**, or **Download Both (PDF + ZIP)** — files save cleanly inside `Downloads/<Presentation_Title>/`.

---

## Security & Privacy

- **100% On-Device Processing**: Zero external servers, zero telemetry, zero uploads. Every screenshot, image blob, PDF, and ZIP stays strictly on your machine.
- **Minimum Permissions**: Uses `activeTab`, `scripting`, `downloads`, `storage`, and `offscreen`, with `optional_host_permissions` requested only for specific embedded iframe origins after explicit user click.
- **Respects LMS Controls**: Preserves your normal authenticated session; never extracts cookies/passwords and never bypasses disabled H5P exports or access restrictions.

---

## Development & Testing

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run lint        # ESLint across src/ and tests/
npm test            # Vitest unit test suite
npm run build       # Production MV3 bundle in dist/
```

See [docs/INTEGRATION_TEST_PLAN.md](docs/INTEGRATION_TEST_PLAN.md) for the full integration verification matrix.

> **Compatibility Note:** Automated tests validate DOM detection, navigation, image extraction, IndexedDB storage, PDF assembly, ZIP archiving, and `.h5p` parsing against simulated fixtures. Live compatibility with any specific institutional Moodle instance should be verified against your authorized session.

---

## Repository Structure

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
├── tests/                       # Vitest unit tests
└── docs/
    ├── INTEGRATION_TEST_PLAN.md # Verification matrix
    └── assets/                  # README banner, UI showcase & demo GIF
```
