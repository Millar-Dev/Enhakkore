import type { NiaConfig, NiaConversation, NiaGuide, NiaResult, NiaTurn } from '@enhakkore/api-client';

export const niaConfigKey = ['nia', 'config'] as const;
export const niaListKey = ['nia', 'conversations'] as const;

/** One bubble in the chat. `failed` marks a question that got no answer. */
export interface NiaBubble {
  key: string;
  role: 'USER' | 'NIA';
  content: string;
  results?: NiaResult[];
  guide?: NiaGuide[];
  failed?: boolean;
}

/** The same quick starts as the website's panel. */
export const NIA_SUGGESTIONS = ['suggest.groups', 'suggest.events', 'suggest.payments'] as const;

/** The website sends the last eight turns when a conversation is not stored. */
export function recentTurns(bubbles: NiaBubble[], max = 8): NiaTurn[] {
  return bubbles
    .filter((b) => !b.failed && b.content.trim())
    .slice(-max)
    .map((b) => ({ role: b.role, content: b.content.slice(0, 4000) }));
}

export function bubblesFrom(conversation: NiaConversation): NiaBubble[] {
  return conversation.messages.map((m) => ({ key: m.id, role: m.role, content: m.content, results: m.role === 'NIA' ? m.results : undefined }));
}

/** Questions left today, or null when there is no limit to show. */
export function questionsLeft(config: Pick<NiaConfig, 'dailyLimit' | 'usedToday'> | undefined): number | null {
  if (!config || !config.dailyLimit) return null;
  return Math.max(0, config.dailyLimit - config.usedToday);
}

/** Whether Nia can take a question at all. */
export function niaAvailable(config: Pick<NiaConfig, 'enabled' | 'text'> | undefined): boolean {
  return !!config && config.enabled && config.text;
}

/** Result types as the server labels them, to their i18n keys. Unknown labels are shown as sent. */
const TYPE_KEYS: Record<string, string> = {
  Activity: 'activity',
  Event: 'event',
  Experience: 'experience',
  'Gaming session': 'gamingSession',
  Place: 'place',
  Tournament: 'tournament',
  Trip: 'trip',
  'Study group': 'studyGroup',
  Community: 'community',
};
export function resultTypeKey(type: string): string | null {
  return TYPE_KEYS[type] ? `nia.type.${TYPE_KEYS[type]}` : null;
}
