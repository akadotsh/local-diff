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
};

/**
 * Synchronously updates Virtualizer visibility and renders newly visible diffs
 * before the browser paints, preventing a 1-3 frame blank placeholder flash
 * when jumping across distant files.
 */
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
  let visibilityChanged = false;
  for (const [container, instance] of internal.observers.entries()) {
    const top = internal.getOffsetInScrollContainer(container);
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
  internal.scrollDirty = true;
  if (visibilityChanged) internal.visibleInstancesDirty = true;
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
