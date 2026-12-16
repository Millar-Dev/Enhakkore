import { Avatar as AppAvatar, type AvatarSize } from '@/ui';

/**
 * A member's or group's round photo, or their initials (kept for the screens that take it
 * from Chats). It is the app's Avatar from @/ui: ivory initials on slate, and the initials
 * again if a photo fails to load. Any size in points works (the sizes named in AvatarSize
 * are the usual ones; others get initials in proportion).
 */
export function Avatar({ name, uri, size = 48 }: { name: string; uri: string | null; size?: number }) {
  return <AppAvatar name={name} uri={uri} size={size as AvatarSize} />;
}
