# LMS Slide Saver — Integration & Acceptance Test Plan

This document specifies the manual and automated verification procedures for **LMS Slide Saver** across Moodle H5P Course Presentations and edge cases.

> **Important Compatibility Note:** Automated unit tests in `tests/` verify DOM detection, navigation logic, DPR-aware cropping, IndexedDB persistence, PDF assembly (`pdf-lib`), ZIP archiving (`JSZip`), and `.h5p` archive parsing against simulated DOM fixtures and binary assets. Compatibility with any specific live institutional instance (such as `https://lms.nibmworldwide.com/mod/hvp/view.php?id=11900666`) must be verified by signing into an authorized account and running the scenarios below.

## Test Scenarios

| # | Scenario | Expected Behavior | Verification Criteria |
|---|----------|-------------------|-----------------------|
| 1 | Normal H5P Course Presentation | Extension detects `.h5p-course-presentation`, `.h5p-slides-wrapper`, controls, and slide counter | Confidence = `HIGH`, stage dimensions match `.h5p-slides-wrapper` (excludes footer/controls) |
| 2 | Moodle legacy HVP (`/mod/hvp/view.php`) | Detects Moodle HVP URL, inspects inside H5P iframe, extracts presentation title and slide count | `platform === 'moodle-hvp'`, captures clean slides without Moodle navbar/sidebar |
| 3 | Cross-origin embedded H5P iframe | Top frame detects cross-origin iframe and prompts user to grant permission for that specific origin | Clicking "Grant Access" calls `chrome.permissions.request({ origins: [origin] })` and rescans |
| 4 | 10-slide presentation | Captures slides 1–10 sequentially | PDF has exactly 10 pages; ZIP has `slide_001.png`–`slide_010.png` + `manifest.json` |
| 5 | 58-slide presentation | Captures slides 1–58 sequentially without rate-limit errors or memory crashes | PDF has exactly 58 pages; no skipped first slide or duplicated final slide |
| 6 | Lazy-loaded images & web fonts | `prepareSlideForCapture` switches `loading="lazy"` to `"eager"`, awaits `img.decode()` and `document.fonts.ready` | Rendered slides contain crisp images and loaded fonts |
| 7 | Varied slide dimensions / DPR / zoom | `computeCropPixels` multiplies stage bounding box by `devicePixelRatio` and clamps to screenshot | Cropped PNGs preserve aspect ratio without clipping or stretching |
| 8 | Failed or missing media | Broken images are logged as warnings; failed slide captures pause safely and list the failed slide | Missing slide is never silently marked captured; user can retry individual slides |
| 9 | User interrupts capture (tab switch / Pause) | `chrome.tabs.onActivated` / Pause button halts loop cleanly and preserves completed slides in IndexedDB | Capture pauses immediately without capturing the wrong tab |
| 10 | User resumes interrupted capture | Clicking **Resume** navigates to first uncaptured slide and continues to end | Final PDF/ZIP contains slides `1..N` in exact sequential order |
| 11 | Start from Slide 1 while at Slide 30/58 | Navigates backwards safely until slide 1, verifies slide 1, captures 1–58, optionally restores slide 30 | First slide captured is Slide 1, not Slide 30 |
| 12 | Manual Region Fallback | Clicking **Pick Region Manually** opens interactive click/drag overlay; selection persists for capture | Manual rect/selector crops only the selected area |

## Running Automated Unit Tests

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```
