import Ionicons from '@expo/vector-icons/Ionicons';
import { isHeldPostReply, type HeldPostReply } from '@enhakkore/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Sheet, Text, useTheme } from '@/ui';
import { heldPostsKey } from './data';
import { queryClient } from '@/core/cache';

/**
 * "Waiting for review": shown when the server holds a post for a moderator
 * instead of publishing it (HTTP 202 with a HeldPostReply). The wording comes
 * from the server, which takes it from the shared vocabulary, so the app, the
 * website and the notification say the same thing.
 *
 *   const reply = await api.recaps.comment(id, body);
 *   if (heldForReview(reply)) return;  // the sheet is already showing
 */

let push: ((reply: HeldPostReply) => void) | null = null;
const queue: HeldPostReply[] = [];

export function showHeldPost(reply: HeldPostReply): void {
  // The member's "Posts in review" list now has one more.
  void queryClient.invalidateQueries({ queryKey: heldPostsKey });
  if (push) push(reply);
  else queue.push(reply);
}

/** True when the reply is a held post, and then the sheet is shown. */
export function heldForReview(value: unknown): value is HeldPostReply {
  if (!isHeldPostReply(value)) return false;
  showHeldPost(value);
  return true;
}

/** Mounted once, near the root. */
export function HeldPostSheetHost() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [current, setCurrent] = useState<HeldPostReply | null>(null);
  useEffect(() => {
    push = (reply) => setCurrent((c) => (c ? (queue.push(reply), c) : reply));
    if (queue.length) setCurrent(queue.shift()!);
    return () => {
      push = null;
    };
  }, []);
  const close = () => setCurrent(queue.shift() ?? null);
  const see = () => {
    close();
    router.push('/account/held-posts' as never);
  };

  return (
    <Sheet
      visible={!!current}
      onClose={close}
      testID="held-post-sheet"
      footer={
        <View style={{ flexDirection: 'row', gap: t.space[2] }}>
          <View style={{ flex: 1 }}>
            <Button label={tr('heldPosts.see')} variant="secondary" onPress={see} testID="held-post-see" />
          </View>
          <View style={{ flex: 1 }}>
            <Button label={tr('heldPosts.gotIt')} onPress={close} testID="held-post-ok" />
          </View>
        </View>
      }
    >
      {current ? (
        <View style={{ alignItems: 'center', gap: t.space[2], paddingTop: t.space[2] }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.highlight }}>
            <Ionicons name="hourglass-outline" size={30} color={t.colors.onHighlight} />
          </View>
          <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 1.2 }}>
            {current.title}
          </Text>
          <Text variant="heading" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {tr('heldPosts.sheetTitle')}
          </Text>
          <Text style={{ textAlign: 'center' }} testID="held-post-message">
            {current.message}
          </Text>
          <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
            {tr('heldPosts.willNotify')}
          </Text>
        </View>
      ) : null}
    </Sheet>
  );
}
