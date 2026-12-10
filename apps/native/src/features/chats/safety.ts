import type { ChatMessage } from './engine';

/** Reasons offered when reporting a chat or message (the website offers the same five). */
export const CHAT_REPORT_REASONS = ['spam', 'harassment', 'sexual', 'hate', 'fake'] as const;

/** Someone else's message that reached the server and was not removed can be reported. */
export function canReport(m: ChatMessage): boolean {
  return !m.mine && !m.removed && !m.id.startsWith('local:') && m.state !== 'failed';
}
