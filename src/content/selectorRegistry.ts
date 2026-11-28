import { DEFAULT_SELECTOR_REGISTRY } from '@/shared/constants';
import type { SelectorRegistry, SelectorRegistryOverrides } from '@/shared/types';

function mergeSelectors(custom: string[] | undefined, defaults: string[]): string[] {
  if (!custom || custom.length === 0) return defaults;
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const s of [...custom, ...defaults]) {
    const trimmed = s.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      merged.push(trimmed);
    }
  }
  return merged;
}

export function buildSelectorRegistry(overrides?: SelectorRegistryOverrides): SelectorRegistry {
  return {
    presentationRoots: mergeSelectors(
      overrides?.presentationRoots,
      DEFAULT_SELECTOR_REGISTRY.presentationRoots
    ),
    slideStageContainers: mergeSelectors(
      overrides?.slideStageContainers,
      DEFAULT_SELECTOR_REGISTRY.slideStageContainers
    ),
    activeSlideElements: DEFAULT_SELECTOR_REGISTRY.activeSlideElements,
    nextButtons: mergeSelectors(overrides?.nextButtons, DEFAULT_SELECTOR_REGISTRY.nextButtons),
    prevButtons: mergeSelectors(overrides?.prevButtons, DEFAULT_SELECTOR_REGISTRY.prevButtons),
    progressIndicators: mergeSelectors(
      overrides?.progressIndicators,
      DEFAULT_SELECTOR_REGISTRY.progressIndicators
    ),
    currentSlideCounters: DEFAULT_SELECTOR_REGISTRY.currentSlideCounters,
    totalSlideCounters: DEFAULT_SELECTOR_REGISTRY.totalSlideCounters,
    exportActionLinks: DEFAULT_SELECTOR_REGISTRY.exportActionLinks,
    titleElements: DEFAULT_SELECTOR_REGISTRY.titleElements,
  };
}

export function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1;
}

export function queryFirstVisible(
  root: ParentNode,
  selectors: string[]
): { element: HTMLElement | null; selector: string | null } {
  for (const selector of selectors) {
    try {
      const matches = root.querySelectorAll(selector);
      for (const candidate of matches) {
        if (isElementVisible(candidate)) {
          return { element: candidate, selector };
        }
      }
    } catch {
      // Ignore invalid user-supplied CSS selectors gracefully.
    }
  }
  return { element: null, selector: null };
}

export function queryFirstElement(
  root: ParentNode,
  selectors: string[]
): { element: HTMLElement | null; selector: string | null } {
  for (const selector of selectors) {
    try {
      const candidate = root.querySelector(selector);
      if (candidate instanceof HTMLElement) {
        return { element: candidate, selector };
      }
    } catch {
      // Ignore invalid selector.
    }
  }
  return { element: null, selector: null };
}
