# Integration & Acceptance Checklist

Manual and automated verification scenarios for **LMS Slide Saver** across Moodle H5P Course Presentations and edge cases.

## Verification Matrix

| # | Scenario | Expected Behavior | Verification Criteria |
|---|----------|-------------------|-----------------------|
| 1 | Standard H5P Course Presentation | Detects `.h5p-course-presentation`, `.h5p-slide.h5p-current`, controls, and slide counter | Confidence = `HIGH`, stage bounds exclude H5P footer/controls |
| 2 | Moodle `mod_hvp` (`/mod/hvp/view.php`) | Detects Moodle HVP URL, inspects inside H5P iframe, extracts title and slide count | `platform === 'moodle-hvp'`, captures clean slides without Moodle navbar/sidebar |
| 3 | Cross-origin embedded H5P iframe | Top frame detects cross-origin iframe and prompts user to grant host permission for that origin | Clicking "Grant Access" calls `chrome.permissions.request({ origins: [origin] })` and rescans |
| 4 | 10-slide presentation | Captures slides 1–10 sequentially | PDF has 10 pages; ZIP contains `slide_001.png`–`slide_010.png` + `manifest.json` |
| 5 | 50+ slide presentation | Captures all slides sequentially without rate-limit errors | PDF page count matches captured slides; first/last slides are neither skipped nor duplicated |
| 6 | Lazy-loaded images & web fonts | `prepareSlideForCapture` switches `loading="lazy"` to `"eager"` and awaits `img.decode()` + `document.fonts.ready` | Slides render with loaded images and fonts |
| 7 | Varied display DPI / zoom | `computeCropPixels` scales stage coordinates by `devicePixelRatio` and clamps to screenshot bounds | Cropped images preserve original aspect ratio without clipping |
| 8 | Failed or missing media | Broken images log warnings; failed captures pause safely and list the slide number | Missing slides are never silently skipped; individual slides can be retried |
| 9 | Tab switch or manual Pause | `chrome.tabs.onActivated` / Pause halts capture loop and preserves saved slides in IndexedDB | Session pauses immediately without capturing the wrong tab |
| 10 | Resume interrupted capture | Clicking **Resume** navigates to the first uncaptured slide and continues | Final PDF/ZIP contains slides `1..N` in exact order |
| 11 | Start from Slide 1 mid-deck | Rewinds safely to slide 1, verifies slide 1, captures `1..N`, optionally restores initial slide | First captured slide is Slide 1 |
| 12 | Raw Image Extraction | Extracts original `<img>` / CSS `background-image` assets per slide in order | Zero screenshot borders or surrounding page elements |
| 13 | Manual Region Picker | Interactive click/drag overlay captures custom stage selection | Crops strictly to the user-selected region |

## Running Tests

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```
