import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appRouteFor, appleLinkComponents, linkAction } from '../src/appLinks';

test('member pages on the website open the matching app screen', () => {
  assert.equal(appRouteFor('https://theenhakkore.com/'), '/');
  assert.equal(appRouteFor('https://www.theenhakkore.com/activities/morning-run'), '/activities/morning-run');
  assert.equal(appRouteFor('https://theenhakkore.com/experiences/places/kahawa-house/'), '/experiences/places/kahawa-house');
  assert.equal(appRouteFor('https://theenhakkore.com/experiences/communities/arusha-runners'), '/communities/arusha-runners');
  assert.equal(appRouteFor('https://theenhakkore.com/account/messages/ckabc123'), '/chats/direct/ckabc123');
  assert.equal(appRouteFor('https://theenhakkore.com/u/amani?ref=x#top'), '/members/amani', 'query and fragment never reach a screen');
  assert.equal(appRouteFor('https://theenhakkore.com/members/cm123abc'), '/members/cm123abc', 'follower notifications link to the member id');
  assert.equal(appRouteFor('https://theenhakkore.com/recaps/rc123abc'), '/recaps/rc123abc', 'shared recap links open the recap');
  assert.equal(appRouteFor('https://theenhakkore.com/legal/terms'), '/legal/terms', 'the Policy Centre is in the app');
});

test('web-only pages, other sites and unsafe addresses are never opened as app screens', () => {
  for (const url of [
    'https://theenhakkore.com/admin',
    'https://theenhakkore.com/admin/users',
    'https://theenhakkore.com/reset-password/abc',
    'https://theenhakkore.com/account/payments/1',
    'http://theenhakkore.com/activities/x',
    'https://theenhakkore.com.evil.example/activities/x',
    'https://evil.example/https://theenhakkore.com/',
    'https://theenhakkore.com/activities/a/b',
    'https://theenhakkore.com/activities/%2e%2e%2fadmin%3C',
    'not a url',
  ]) {
    assert.equal(appRouteFor(url), null, url);
  }
});

test('tapped links are handled safely', () => {
  assert.equal(linkAction('https://theenhakkore.com/events/launch'), 'app');
  assert.equal(linkAction('https://theenhakkore.com/donate'), 'in-app-browser');
  assert.equal(linkAction('https://example.com/menu'), 'in-app-browser');
  assert.equal(linkAction('tel:+255700000000'), 'system');
  assert.equal(linkAction('mailto:hello@example.com'), 'system');
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'intent://x#Intent;end', 'http://example.com', 'enhakkore://anything']) {
    assert.equal(linkAction(bad), 'refuse', bad);
  }
});

test('the Apple association lists exclusions before the app paths', () => {
  const parts = appleLinkComponents();
  const firstInclude = parts.findIndex((p) => !p.exclude);
  assert.ok(parts.slice(0, firstInclude).every((p) => p.exclude));
  assert.ok(parts.some((p) => p['/'] === '/admin/*' && p.exclude));
  assert.ok(parts.some((p) => p['/'] === '/activities/*' && !p.exclude));
});
