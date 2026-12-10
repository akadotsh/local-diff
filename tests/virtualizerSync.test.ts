import assert from 'node:assert/strict';
import test from 'node:test';
import type { Virtualizer } from '@pierre/diffs';
import { flushVirtualizer, scrollArticleToTop } from '../src/web/virtualizerSync.js';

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
