import type { ManualRegionSpec } from '@/shared/types';

let activeCleanup: (() => void) | null = null;

function buildCssSelector(el: HTMLElement): string | undefined {
  if (el.id && /^[A-Za-z_][\w-]*$/.test(el.id)) {
    return `#${el.id}`;
  }
  const classes = Array.from(el.classList).filter((c) => !c.startsWith('lms-saver'));
  if (classes.length > 0) {
    const candidate = `${el.tagName.toLowerCase()}.${classes.slice(0, 3).join('.')}`;
    if (document.querySelectorAll(candidate).length === 1) {
      return candidate;
    }
  }
  return undefined;
}

export function cancelManualPicker(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
}

export function startManualPicker(
  frameId: number,
  onSelect: (spec: ManualRegionSpec) => void,
  onCancel: () => void
): void {
  cancelManualPicker();

  const overlay = document.createElement('div');
  overlay.id = 'lms-saver-manual-picker-overlay';
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483647',
    cursor: 'crosshair',
    backgroundColor: 'rgba(15, 23, 42, 0.18)',
  });

  const banner = document.createElement('div');
  banner.textContent =
    'LMS Slide Saver: Click an element OR drag to select the slide region. Press Esc to cancel.';
  Object.assign(banner.style, {
    position: 'fixed',
    top: '12px',
    left: '50%',
    transform: 'translateX(-50%)',
    background: '#0f172a',
    color: '#f8fafc',
    padding: '8px 14px',
    borderRadius: '8px',
    fontSize: '12px',
    fontFamily: 'system-ui, sans-serif',
    boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
    pointerEvents: 'none',
    zIndex: '2147483647',
  });

  const highlightBox = document.createElement('div');
  Object.assign(highlightBox.style, {
    position: 'fixed',
    border: '2px solid #2563eb',
    backgroundColor: 'rgba(37, 99, 235, 0.14)',
    pointerEvents: 'none',
    display: 'none',
    zIndex: '2147483647',
  });

  overlay.appendChild(banner);
  overlay.appendChild(highlightBox);
  document.documentElement.appendChild(overlay);

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let hoveredElement: HTMLElement | null = null;

  const updateBox = (x: number, y: number, w: number, h: number) => {
    highlightBox.style.display = 'block';
    highlightBox.style.left = `${x}px`;
    highlightBox.style.top = `${y}px`;
    highlightBox.style.width = `${w}px`;
    highlightBox.style.height = `${h}px`;
  };

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.removeEventListener('mousedown', onMouseDown);
    overlay.removeEventListener('mousemove', onMouseMove);
    overlay.removeEventListener('mouseup', onMouseUp);
    overlay.remove();
    activeCleanup = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      onCancel();
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    updateBox(startX, startY, 1, 1);
  };

  const onMouseMove = (e: MouseEvent) => {
    if (dragging) {
      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      updateBox(x, y, w, h);
      return;
    }

    // Temporarily disable pointerEvents on overlay to hit-test underlying DOM element
    overlay.style.pointerEvents = 'none';
    const el = document.elementFromPoint(e.clientX, e.clientY);
    overlay.style.pointerEvents = 'auto';
    if (el instanceof HTMLElement && el !== document.documentElement && el !== document.body) {
      hoveredElement = el;
      const r = el.getBoundingClientRect();
      updateBox(r.left, r.top, r.width, r.height);
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const dragW = Math.abs(e.clientX - startX);
    const dragH = Math.abs(e.clientY - startY);

    let spec: ManualRegionSpec | null = null;
    if (dragging && dragW >= 24 && dragH >= 24) {
      spec = {
        frameId,
        rect: {
          x: Math.min(startX, e.clientX),
          y: Math.min(startY, e.clientY),
          width: dragW,
          height: dragH,
        },
      };
    } else if (hoveredElement) {
      const r = hoveredElement.getBoundingClientRect();
      spec = {
        frameId,
        selector: buildCssSelector(hoveredElement),
        rect: {
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
        },
      };
    }

    dragging = false;
    cleanup();
    if (spec) {
      onSelect(spec);
    } else {
      onCancel();
    }
  };

  window.addEventListener('keydown', onKeyDown, true);
  overlay.addEventListener('mousedown', onMouseDown);
  overlay.addEventListener('mousemove', onMouseMove);
  overlay.addEventListener('mouseup', onMouseUp);
  activeCleanup = cleanup;
}
