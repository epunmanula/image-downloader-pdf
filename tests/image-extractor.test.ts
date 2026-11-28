import { describe, expect, it } from 'vitest';
import { extractImagesFromDocument } from '@/content/imageExtractor';

describe('raw page image extractor', () => {
  it('extracts H5P slide <img> and CSS background-image in exact slide order plus general page images', () => {
    document.body.innerHTML = `
      <nav><img src="https://lms.example.com/logo.png" width="80" height="30" /></nav>
      <div class="h5p-slides-wrapper">
        <div class="h5p-slide" style="background-image: url('https://lms.example.com/pluginfile.php/1/slide1.png')"></div>
        <div class="h5p-slide">
          <img src="https://lms.example.com/pluginfile.php/1/slide2.jpg" width="1280" height="720" />
        </div>
      </div>
    `;

    const slides = document.querySelectorAll('.h5p-slide');
    Object.defineProperty(slides[0], 'getBoundingClientRect', {
      value: () => ({ width: 1280, height: 720, left: 0, top: 0, right: 1280, bottom: 720 }),
    });
    const img2 = slides[1].querySelector('img')!;
    Object.defineProperty(img2, 'naturalWidth', { value: 1280 });
    Object.defineProperty(img2, 'naturalHeight', { value: 720 });

    const navImg = document.querySelector('nav img')!;
    Object.defineProperty(navImg, 'naturalWidth', { value: 80 });
    Object.defineProperty(navImg, 'naturalHeight', { value: 30 });

    const extracted = extractImagesFromDocument(document, 0);
    expect(extracted).toHaveLength(3);
    expect(extracted[0].slideNumber).toBe(1);
    expect(extracted[0].url).toBe('https://lms.example.com/pluginfile.php/1/slide1.png');
    expect(extracted[0].sourceType).toBe('h5p-slide-bg');
    expect(extracted[1].slideNumber).toBe(2);
    expect(extracted[1].url).toBe('https://lms.example.com/pluginfile.php/1/slide2.jpg');
    expect(extracted[1].sourceType).toBe('h5p-slide-img');
    expect(extracted[2].slideNumber).toBeUndefined();
    expect(extracted[2].width).toBe(80);
  });
});
