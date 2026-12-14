import assert from 'node:assert/strict';
import test from 'node:test';
import type { Virtualizer } from '@pierre/diffs';
import { attachSmoothScrollController, estimateDiffPlaceholderHeight, flushVirtualizer, scrollArticleToTop, terminalScrollBoost } from '../src/web/virtualizerSync.js';

test('flushes newly visible virtualized diffs and hides offscreen ones synchronously before paint', () => {
  const events: string[] = [];
  const firstEl = { offsetHeight: 400, id: 'first' } as unknown as HTMLElement;
  const targetEl = { offsetHeight: 600, id: 'target' } as unknown as HTMLElement;
  const firstInstance = { setVisibility: (visible: boolean) => events.push(`first:${visible}`) };
  const targetInstance = { setVisibility: (visible: boolean) => events.push(`target:${visible}`) };

  const observers = new Map<HTMLElement, { setVisibility(v: boolean): void }>([
    [firstEl, firstInstance],
    [targetEl, targetInstance],
  ]);
  const visibleInstances = new Map<HTMLElement, { setVisibility(v: boolean): void }>([
    [firstEl, firstInstance],
  ]);

  const fakeVirtualizer = {
    scrollDirty: false,
    visibleInstancesDirty: false,
    observers,
    visibleInstances,
    getOffsetInScrollContainer: (el: HTMLElement) => (el === firstEl ? 0 : 9000),
    isInstanceVisible: (top: number) => top >= 8000 && top <= 10000,
    computeRenderRangeAndEmit() {
      events.push(`emit:dirty=${this.visibleInstancesDirty}:scrollDirty=${this.scrollDirty}`);
    },
  };

  flushVirtualizer(fakeVirtualizer as unknown as Virtualizer);

  assert.equal(visibleInstances.has(firstEl), false);
  assert.equal(visibleInstances.has(targetEl), true);
  assert.deepEqual(events, [
    'first:false',
    'target:true',
    'emit:dirty=true:scrollDirty=true',
  ]);
});

test('scrollArticleToTop aligns scroller, flushes virtualizer, and re-aligns after height reconciliation', () => {
  let scrollTop = 0;
  let reconciledShift = 0;
  const scroller = {
    get scrollTop() { return scrollTop; },
    set scrollTop(value: number) { scrollTop = value; },
    getBoundingClientRect: () => ({ top: 48 }),
  };
  const article = {
    closest: (selector: string) => (selector === '.code-scroll' ? scroller : null),
    getBoundingClientRect: () => ({ top: 48 + (5000 + reconciledShift - scrollTop) }),
  } as unknown as HTMLElement;

  const fakeVirtualizer = {
    observers: new Map(),
    visibleInstances: new Map(),
    getOffsetInScrollContainer: () => 0,
    isInstanceVisible: () => true,
    computeRenderRangeAndEmit: () => {
      // Simulate Virtualizer reconciling wrapped line heights above the target article.
      reconciledShift = 42;
    },
  };

  scrollArticleToTop(article, fakeVirtualizer as unknown as Virtualizer);
  assert.equal(scrollTop, 5042);
});

test('fast scroll keeps the scheduler callable, coalesces tracking and restores anchoring', () => {
  const frames = new Map<number, FrameRequestCallback>();
  const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  globalThis.requestAnimationFrame = callback => { frames.set(frames.size + 1, callback); return frames.size; };
  globalThis.cancelAnimationFrame = id => { frames.delete(id); };
  try {
    const scroller = Object.assign(new EventTarget(), { scrollTop: 0, onscrollend: null }) as unknown as HTMLElement;
    const changes: boolean[] = [];
    const positions: number[][] = [];
    let renders = 0;
    const virtualizer = {
      computeRenderRangeAndEmit: () => { renders++; },
      getScrollAnchor() { return 'anchor'; },
      get observers(): never { throw new Error('scroll must not scan registered files'); },
    };
    const original = virtualizer.getScrollAnchor;
    const controller = attachSmoothScrollController({
      scroller, virtualizer: virtualizer as unknown as Virtualizer,
      onActiveScrollFrame: (node, delta) => positions.push([node.scrollTop, delta]),
      onScrollingChange: moving => changes.push(moving),
    });
    for (let i = 1; i <= 100; i++) {
      scroller.scrollTop = i * 3000;
      scroller.dispatchEvent(new Event('scroll'));
    }
    const scheduled = virtualizer.computeRenderRangeAndEmit;
    scheduled();
    assert.equal(renders, 1);
    assert.equal(virtualizer.getScrollAnchor(), undefined);
    assert.equal(frames.size, 1);
    frames.get(1)!(0);
    frames.clear();
    scroller.scrollTop -= 120;
    scroller.dispatchEvent(new Event('scroll'));
    frames.get(1)!(16);
    frames.clear();
    assert.deepEqual(positions, [[300000, 300000], [299880, -120]]);
    scroller.dispatchEvent(new Event('scrollend'));
    assert.deepEqual(changes, [true, false]);
    assert.equal(virtualizer.getScrollAnchor(), 'anchor');
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    controller.dispose();
    assert.equal(frames.size, 0);
    assert.equal(virtualizer.getScrollAnchor, original);
    scroller.scrollTop = 500;
    scroller.dispatchEvent(new Event('scroll'));
    assert.equal(frames.size, 0);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test('large additions reserve all rows without inventing context or separators', () => {
  const metrics = { lineHeight: 20, diffHeaderHeight: 44, spacing: 8 };
  for (const diffStyle of ['unified', 'split'] as const) {
    assert.equal(estimateDiffPlaceholderHeight({ ...metrics, diffStyle, added: 500, deleted: 0 }), 10052);
  }
});

test('terminal boost preserves small adjustments and caps fast flicks at double travel', () => {
  assert.equal(terminalScrollBoost(4, 1), 0);
  assert.equal(terminalScrollBoost(-40, Infinity), -20);
  assert.equal(terminalScrollBoost(40, 17), 20);
  assert.equal(terminalScrollBoost(96, 16), 72);
  assert.equal(terminalScrollBoost(-120, 0), -120);
});
