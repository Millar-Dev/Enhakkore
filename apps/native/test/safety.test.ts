import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import type { ChatMessage } from '../src/features/chats/engine';
import { fromGroup } from '../src/features/chats/engine';
import { CHAT_REPORT_REASONS, canBlockAuthor, canReport } from '../src/features/chats/safety';

const base: ChatMessage = { id: 'ckmsg12345', clientId: null, authorId: 'u2', authorName: 'Amani', mine: false, kind: 'TEXT', body: 'hi', attachments: [], createdAt: '2026-12-09T10:00:00Z', removed: false, replyTo: null, state: 'sent' };

describe('chat safety (store rules: report and block)', () => {
  test("only other members' delivered messages can be reported", () => {
    expect(canReport(base)).toBe(true);
    expect(canReport({ ...base, mine: true })).toBe(false);
    expect(canReport({ ...base, removed: true })).toBe(false);
    expect(canReport({ ...base, id: 'local:abc', state: 'sending' })).toBe(false);
    expect(canReport({ ...base, state: 'failed' })).toBe(false);
  });

  test('an anonymous group author ("Member", age safety) renders without an id and offers no block; a named author can be blocked', () => {
    const anonymous = fromGroup({ id: 'ckmsg2', body: 'hello', kind: 'TEXT', attachments: [], pinned: false, createdAt: '2026-12-09T10:00:00Z', author: { id: '', name: 'Member', avatarUrl: null, role: 'TRAVELER', isOrganizer: false, anonymous: true }, replyTo: { id: 'ckmsg1', body: 'hi', author: 'Member' } } as never, 'me1');
    expect(anonymous.authorName).toBe('Member');
    expect(anonymous.authorId).toBe('');
    expect(anonymous.mine).toBe(false);
    expect(anonymous.replyTo?.author).toBe('Member');
    expect(canReport(anonymous)).toBe(true);
    expect(canBlockAuthor(anonymous)).toBe(false);
    expect(canBlockAuthor(base)).toBe(true);
    expect(canBlockAuthor({ ...base, mine: true })).toBe(false);
  });

  test('every reason has English (sent to the team) and Swahili text, long enough for the server', () => {
    for (const key of CHAT_REPORT_REASONS) {
      expect(en.report.reason[key].length).toBeGreaterThanOrEqual(3);
      expect(sw.report.reason[key]).toBeTruthy();
    }
    for (const key of Object.keys(en.report) as (keyof typeof en.report)[]) expect(sw.report[key]).toBeTruthy();
  });
});
