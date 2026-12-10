import type { Relationship } from "@enhakkore/api-client";

/** What the Follow button says, as on the website. */
export function followLabelKey(
  rel: Relationship,
): "following" | "followBack" | "follow" {
  return rel.following ? "following" : rel.followsYou ? "followBack" : "follow";
}

/** The friendship button: already friends, accept theirs, waiting on ours, or add. */
export function friendState(
  rel: Relationship,
): "friends" | "accept" | "sent" | "add" {
  if (rel.friend) return "friends";
  if (rel.friendRequest?.incoming) return "accept";
  if (rel.friendRequest) return "sent";
  return "add";
}

export function canOpenChat(rel: Relationship): boolean {
  return rel.canMessage || !!rel.conversation;
}

/** Website member links (/u/:username) as the app's member screen. */
export function memberPath(username: string | null | undefined): string | null {
  return username ? `/members/${encodeURIComponent(username)}` : null;
}
