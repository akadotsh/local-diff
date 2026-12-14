import type { Virtualizer } from "@pierre/diffs";

type SubscribedDiffInstance = {
  setVisibility(visible: boolean): void;
};

type InternalVirtualizer = {
  scrollDirty?: boolean;
  visibleInstancesDirty?: boolean;
  observers?: Map<HTMLElement, SubscribedDiffInstance>;
  visibleInstances?: Map<HTMLElement, SubscribedDiffInstance>;
  getOffsetInScrollContainer?: (element: HTMLElement) => number;
  isInstanceVisible?: (elementTop: number, elementHeight: number) => boolean;
  computeRenderRangeAndEmit?: () => void;
  getScrollAnchor?: (height: number) => unknown;
};

export function estimateDiffPlaceholderHeight(params: {
  added: number;
  deleted: number;
  diffStyle: "unified" | "split";
  lineHeight: number;
  diffHeaderHeight?: number;
  spacing?: number;
}): number {
  const headerHeight = params.diffHeaderHeight ?? 44;
  const spacing = params.spacing ?? 8;
  const lineHeight = params.lineHeight || 20;
  const changedRows = params.diffStyle === "split"
    ? Math.max(params.added, params.deleted)
    : params.added + params.deleted;
  if (changedRows <= 0) {
    return headerHeight + lineHeight * 2 + spacing;
  }
  if (!params.added || !params.deleted) return headerHeight + changedRows * lineHeight + spacing;
  const estimatedHunks = Math.max(1, Math.ceil(changedRows / 28));
  const contextRows = estimatedHunks * 4;
  const separatorPixels = estimatedHunks * 32;
  return headerHeight + (changedRows + contextRows) * lineHeight + separatorPixels + spacing;
}

/**
 * Synchronously updates Virtualizer visibility and renders newly visible diffs
 * before the browser paints, preventing a 1-3 frame blank placeholder flash
 * when jumping across distant files.
 */
export function syncVirtualizerVisibility(virtualizer: Virtualizer | undefined): boolean {
  if (!virtualizer) return false;
  const internal = virtualizer as unknown as InternalVirtualizer;
  if (
    !(internal.observers instanceof Map)
    || !(internal.visibleInstances instanceof Map)
    || typeof internal.isInstanceVisible !== "function"
  ) {
    return false;
  }
  internal.scrollDirty = true;
  let visibilityChanged = false;
  for (const [container, instance] of internal.observers.entries()) {
    const top = typeof internal.getOffsetInScrollContainer === "function"
      ? internal.getOffsetInScrollContainer(container)
      : container.offsetTop;
    const visible = internal.isInstanceVisible(top, container.offsetHeight);
    if (visible && !internal.visibleInstances.has(container)) {
      instance.setVisibility(true);
      internal.visibleInstances.set(container, instance);
      visibilityChanged = true;
    } else if (!visible && internal.visibleInstances.has(container)) {
      instance.setVisibility(false);
      internal.visibleInstances.delete(container);
      visibilityChanged = true;
    }
  }
  if (visibilityChanged) internal.visibleInstancesDirty = true;
  return visibilityChanged;
}

export function flushVirtualizer(virtualizer: Virtualizer | undefined): void {
  if (!virtualizer) return;
  const internal = virtualizer as unknown as InternalVirtualizer;
  if (
    !(internal.observers instanceof Map)
    || !(internal.visibleInstances instanceof Map)
    || typeof internal.getOffsetInScrollContainer !== "function"
    || typeof internal.isInstanceVisible !== "function"
    || typeof internal.computeRenderRangeAndEmit !== "function"
  ) {
    return;
  }
  internal.scrollDirty = true;
  syncVirtualizerVisibility(virtualizer);
  internal.scrollDirty = true;
  internal.computeRenderRangeAndEmit();
}

export function scrollArticleToTop(
  article: HTMLElement | null,
  virtualizer?: Virtualizer,
): void {
  if (!article) return;
  const scroller = article.closest<HTMLElement>(".code-scroll");
  if (!scroller) {
    article.scrollIntoView({ block: "start", behavior: "instant" });
    flushVirtualizer(virtualizer);
    return;
  }
  const align = () => {
    const delta = article.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (Math.abs(delta) > 0.5) {
      scroller.scrollTop += delta;
    }
  };
  align();
  flushVirtualizer(virtualizer);
  align();
}

// Keep fine adjustments native. Ramp from 1.5x to 2x only during sustained fast flicks.
export function terminalScrollBoost(delta: number, elapsedMs: number): number {
  if (Math.abs(delta) <= 4) return 0;
  const speed = Math.abs(delta) / Math.max(8, elapsedMs);
  return delta * Math.min(1, Math.max(0.5, speed / 8));
}

export function attachSmoothScrollController({
  scroller, virtualizer, onActiveScrollFrame, onScrollingChange,
}: {
  scroller: HTMLElement;
  virtualizer?: Virtualizer;
  onActiveScrollFrame?: (scroller: HTMLElement, delta: number) => void;
  onScrollingChange?: (moving: boolean) => void;
}) {
  let moving = false;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastTop = scroller.scrollTop;
  let frameTop = lastTop;

  // Native scrollbar drags need not deliver pointer events. Leave scroll ownership
  // with the browser throughout motion, including wheel and touch momentum.
  const internal = virtualizer as unknown as InternalVirtualizer | undefined;
  const anchor = internal?.getScrollAnchor;
  if (internal && anchor) {
    internal.getScrollAnchor = height => moving ? undefined : anchor.call(internal, height);
  }

  const settle = () => {
    clearTimeout(timer);
    if (!moving) return;
    moving = false;
    onScrollingChange?.(false);
  };
  const scroll = () => {
    if (lastTop === scroller.scrollTop) return;
    lastTop = scroller.scrollTop;
    if (!moving) {
      moving = true;
      onScrollingChange?.(true);
    }
    clearTimeout(timer);
    if (!("onscrollend" in scroller)) timer = setTimeout(settle, 140);
    if (onActiveScrollFrame && frame === undefined) {
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const delta = lastTop - frameTop;
        frameTop = lastTop;
        onActiveScrollFrame(scroller, delta);
      });
    }
  };
  scroller.addEventListener("scroll", scroll, { passive: true });
  scroller.addEventListener("scrollend", settle);
  return {
    dispose() {
      scroller.removeEventListener("scroll", scroll);
      scroller.removeEventListener("scrollend", settle);
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      if (internal && anchor) internal.getScrollAnchor = anchor;
    },
  };
}
