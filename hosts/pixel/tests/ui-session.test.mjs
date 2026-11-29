import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectSession } from '../../../scripts/test-pixel-ui.cjs';

test('UI checks use an explicit or inherited session, then discover a unique session', () => {
  const sessions = [{ session_id: 'session:one' }, { session_id: 'session:two' }];
  assert.equal(selectSession('session:explicit', 'session:environment', sessions), 'session:explicit');
  assert.equal(selectSession(undefined, 'session:environment', sessions), 'session:environment');
  assert.equal(selectSession(undefined, undefined, sessions.slice(0, 1)), 'session:one');
  assert.throws(() => selectSession(undefined, undefined, sessions), /session:one, session:two.*-- SESSION/);
  assert.throws(() => selectSession(undefined, undefined, []), /no sessions found.*-- SESSION/);
});
