import { describe, expect, it } from 'vitest';
import {
  computeCropPixels,
  computeMissingSlides,
  formatSlideFilename,
  getOriginPattern,
  parseSlideCounterText,
  sanitizeFolderName,
} from '@/shared/utils';

describe('shared utils', () => {
  it('formats sequential slide filenames', () => {
    expect(formatSlideFilename(1, 'png')).toBe('slide_001.png');
    expect(formatSlideFilename(12, 'jpeg')).toBe('slide_012.jpg');
    expect(formatSlideFilename(58, 'webp')).toBe('slide_058.webp');
  });

  it('sanitizes folder names safely', () => {
    expect(sanitizeFolderName('Week 04: Cloud / Security?')).toBe('Week_04_Cloud_Security');
    expect(sanitizeFolderName('   ***   ', 'Fallback')).toBe('Fallback');
  });

  it('computes missing slides within expected range', () => {
    expect(computeMissingSlides(1, 5, [1, 2, 4, 5])).toEqual([3]);
    expect(computeMissingSlides(10, 12, [10, 11, 12])).toEqual([]);
  });

  it('parses varied slide counter strings', () => {
    expect(parseSlideCounterText('30 / 58')).toEqual({ current: 30, total: 58 });
    expect(parseSlideCounterText('Slide 1 of 10')).toEqual({ current: 1, total: 10 });
    expect(parseSlideCounterText('invalid')).toBeNull();
  });

  it('scales crop pixels accurately for devicePixelRatio and clamps to screenshot bounds', () => {
    const scaled = computeCropPixels({
      x: 100,
      y: 50,
      width: 960,
      height: 540,
      devicePixelRatio: 1.5,
      screenshotWidth: 1920,
      screenshotHeight: 1080,
    });
    expect(scaled).toEqual({ sx: 150, sy: 75, sw: 1440, sh: 810 });

    const clamped = computeCropPixels({
      x: 800,
      y: 500,
      width: 500,
      height: 400,
      devicePixelRatio: 2,
      screenshotWidth: 1920,
      screenshotHeight: 1080,
    });
    expect(clamped).toEqual({ sx: 1600, sy: 1000, sw: 320, sh: 80 });
  });

  it('extracts origin pattern for optional host permission requests', () => {
    expect(getOriginPattern('https://h5p.example.org/embed/123?foo=1')).toBe(
      'https://h5p.example.org/*'
    );
    expect(getOriginPattern('chrome://extensions')).toBeNull();
  });
});
