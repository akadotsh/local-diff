import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDensity } from '../src/web/density.js';

test('automatic density follows the viewport while explicit choices stay fixed', () => {
  for (const preference of [null, 'auto', 'invalid']) {
    assert.equal(resolveDensity(preference, true), 'compact');
    assert.equal(resolveDensity(preference, false), 'comfortable');
  }
  for (const compact of [true, false]) {
    assert.equal(resolveDensity('comfortable', compact), 'comfortable');
    assert.equal(resolveDensity('compact', compact), 'compact');
  }
});
