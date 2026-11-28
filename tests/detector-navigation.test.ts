import { describe, expect, it } from 'vitest';
import { runDetectionInDocument } from '@/content/detector';
import { computeSlideDomFingerprint, navigateSlideStep } from '@/content/navigation';

function mockBoundingRect(el: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }),
  });
}

function buildMockH5pPresentation(totalSlides: number, initialSlide: number) {
  document.body.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'h5p-course-presentation';
  mockBoundingRect(root, { left: 40, top: 80, width: 960, height: 610 });

  const stage = document.createElement('div');
  stage.className = 'h5p-slides-wrapper';
  mockBoundingRect(stage, { left: 40, top: 80, width: 960, height: 540 });

  for (let i = 1; i <= totalSlides; i += 1) {
    const slide = document.createElement('div');
    slide.className = `h5p-slide${i === initialSlide ? ' h5p-current' : ''}`;
    slide.setAttribute('aria-hidden', i === initialSlide ? 'false' : 'true');
    slide.textContent = `Slide content number ${i}`;
    mockBoundingRect(slide, { left: 40, top: 80, width: 960, height: 540 });
    stage.appendChild(slide);
  }

  const footer = document.createElement('div');
  footer.className = 'h5p-footer';
  mockBoundingRect(footer, { left: 40, top: 620, width: 960, height: 48 });

  const prevBtn = document.createElement('button');
  prevBtn.className = 'h5p-footer-previous-slide';
  prevBtn.setAttribute('aria-label', 'Previous slide');
  mockBoundingRect(prevBtn, { left: 48, top: 626, width: 36, height: 36 });

  const nextBtn = document.createElement('button');
  nextBtn.className = 'h5p-footer-next-slide';
  nextBtn.setAttribute('aria-label', 'Next slide');
  mockBoundingRect(nextBtn, { left: 950, top: 626, width: 36, height: 36 });

  const counter = document.createElement('div');
  counter.className = 'h5p-footer-slide-count';
  const curSpan = document.createElement('span');
  curSpan.className = 'h5p-footer-slide-count-current';
  curSpan.textContent = String(initialSlide);
  const sep = document.createTextNode(' / ');
  const maxSpan = document.createElement('span');
  maxSpan.className = 'h5p-footer-slide-count-max';
  maxSpan.textContent = String(totalSlides);
  counter.append(curSpan, sep, maxSpan);

  footer.append(prevBtn, counter, nextBtn);
  root.append(stage, footer);
  document.body.appendChild(root);

  let current = initialSlide;
  const syncSlideState = () => {
    const slides = stage.querySelectorAll('.h5p-slide');
    slides.forEach((s, idx) => {
      const active = idx + 1 === current;
      s.classList.toggle('h5p-current', active);
      s.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    curSpan.textContent = String(current);
    prevBtn.disabled = current <= 1;
    nextBtn.disabled = current >= totalSlides;
  };

  prevBtn.addEventListener('click', () => {
    if (current > 1) {
      current -= 1;
      syncSlideState();
    }
  });
  nextBtn.addEventListener('click', () => {
    if (current < totalSlides) {
      current += 1;
      syncSlideState();
    }
  });
  syncSlideState();

  return { root, stage, prevBtn, nextBtn, curSpan };
}

describe('H5P detection and navigation engine', () => {
  it('detects a 58-slide Moodle H5P Course Presentation and isolates the slide stage rect', () => {
    window.history.replaceState({}, '', '/mod/hvp/view.php?id=11900666');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    buildMockH5pPresentation(58, 30);
    const detection = runDetectionInDocument(document, 0);

    expect(detection.detected).toBe(true);
    expect(detection.confidence).toBe('high');
    expect(detection.platform).toBe('moodle-hvp');
    expect(detection.totalSlides).toBe(58);
    expect(detection.currentSlide).toBe(30);
    expect(detection.hasNextControl).toBe(true);
    expect(detection.hasPrevControl).toBe(true);
    // Stage height is 540 (excludes the 48px H5P footer!)
    expect(detection.slideRect?.width).toBe(960);
    expect(detection.slideRect?.height).toBe(540);
  });

  it('navigates backwards to slide 1 and forwards sequentially verifying slide changes', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    const { stage } = buildMockH5pPresentation(10, 3);

    const fpBefore = computeSlideDomFingerprint(stage);
    const back1 = await navigateSlideStep(document, 'prev', undefined, 2000, 40);
    expect(back1.navigated).toBe(true);
    expect(back1.currentSlide).toBe(2);

    const back2 = await navigateSlideStep(document, 'prev', undefined, 2000, 40);
    expect(back2.navigated).toBe(true);
    expect(back2.currentSlide).toBe(1);

    // At slide 1, prev button is disabled so navigation safely refuses
    const backBlocked = await navigateSlideStep(document, 'prev', undefined, 2000, 40);
    expect(backBlocked.navigated).toBe(false);

    const fwd = await navigateSlideStep(document, 'next', undefined, 2000, 40);
    expect(fwd.navigated).toBe(true);
    expect(fwd.currentSlide).toBe(2);
    expect(computeSlideDomFingerprint(stage)).not.toBe(fpBefore);
  });

  it('falls back to traversing a same-origin H5P iframe from top document', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    // Create parent Moodle document with an iframe whose contentDocument holds the H5P presentation
    document.body.innerHTML = '';
    const iframe = document.createElement('iframe');
    iframe.className = 'h5p-iframe';
    mockBoundingRect(iframe, { left: 200, top: 60, width: 960, height: 610 });
    document.body.appendChild(iframe);

    const childDoc = document.implementation.createHTMLDocument('H5P Embed');
    const root = childDoc.createElement('div');
    root.className = 'h5p-course-presentation';
    const stage = childDoc.createElement('div');
    stage.className = 'h5p-slides-wrapper';
    mockBoundingRect(stage, { left: 0, top: 0, width: 960, height: 540 });

    const slide1 = childDoc.createElement('div');
    slide1.className = 'h5p-slide h5p-current';
    slide1.textContent = 'Embedded Slide 1';
    const slide2 = childDoc.createElement('div');
    slide2.className = 'h5p-slide';
    slide2.textContent = 'Embedded Slide 2';
    stage.append(slide1, slide2);

    const nextBtn = childDoc.createElement('button');
    nextBtn.className = 'h5p-footer-next-slide';
    nextBtn.setAttribute('aria-label', 'Next slide');
    mockBoundingRect(nextBtn, { left: 900, top: 550, width: 32, height: 32 });

    const cur = childDoc.createElement('span');
    cur.className = 'h5p-footer-slide-count-current';
    cur.textContent = '1';
    const max = childDoc.createElement('span');
    max.className = 'h5p-footer-slide-count-max';
    max.textContent = '2';

    root.append(stage, cur, max, nextBtn);
    childDoc.body.appendChild(root);

    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      value: childDoc,
    });

    const detection = runDetectionInDocument(document, 0);
    expect(detection.detected).toBe(true);
    expect(detection.isIframe).toBe(true);
    expect(detection.totalSlides).toBe(2);
    expect(detection.currentSlide).toBe(1);
    // Top-level coordinates = iframe offset (200, 60) + stage (0, 0)
    expect(detection.slideRect?.x).toBe(200);
    expect(detection.slideRect?.y).toBe(60);
    expect(detection.slideRect?.width).toBe(960);
    expect(detection.slideRect?.height).toBe(540);
  });
});
