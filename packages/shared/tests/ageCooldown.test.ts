import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AGE_CATEGORY_CHANGE_COOLDOWN_DAYS, PERMISSION_MODULES, hasPermission, inAgeCategoryCooldown } from '../src';

/** H-5: the 14-day pause after an approved change of age category, and the dedicated review permission. */
describe('age category change cooldown', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  test('lasts 14 days from the change; nothing recorded means no pause', () => {
    assert.equal(AGE_CATEGORY_CHANGE_COOLDOWN_DAYS, 14);
    assert.equal(inAgeCategoryCooldown(null, now), false);
    assert.equal(inAgeCategoryCooldown(undefined, now), false);
    assert.equal(inAgeCategoryCooldown('not a date', now), false);
    assert.equal(inAgeCategoryCooldown(daysAgo(0), now), true);
    assert.equal(inAgeCategoryCooldown(daysAgo(13.9), now), true);
    assert.equal(inAgeCategoryCooldown(daysAgo(14), now), false);
    assert.equal(inAgeCategoryCooldown(daysAgo(30).toISOString(), now), false);
  });

  test('reviewing date-of-birth corrections is its own permission module', () => {
    assert.ok(PERMISSION_MODULES.some((m) => m.key === 'ages'));
    assert.equal(hasPermission(['ages.*'], 'ages.edit'), true);
    assert.equal(hasPermission(['members.edit', 'members.view'], 'ages.edit'), false);
    assert.equal(hasPermission(['*'], 'ages.edit'), true);
  });
});
