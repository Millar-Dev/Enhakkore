/**
 * Telling an author that a moderator hid their activity recap. Used by every way a moderator can hide
 * one (the recap's own menu and the report queue). The note is in the author's language, names the
 * activity, and never says who hid it. It links to the activity, because a hidden recap is shown to its
 * author only on their own profile. A failure here never undoes or fails the hide.
 */
import { recapHiddenNotice } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { notify } from './notifications';

export async function tellAuthorRecapHidden(recapId: string): Promise<void> {
  try {
    const recap = await prisma.activityRecap.findUnique({
      where: { id: recapId },
      select: { id: true, userId: true, activity: { select: { title: true, slug: true } } },
    });
    if (!recap) return;
    const author = await prisma.user.findUnique({ where: { id: recap.userId }, select: { locale: true } });
    await notify({
      userId: recap.userId,
      type: 'SYSTEM_ALERT',
      title: recap.activity.title,
      body: recapHiddenNotice(recap.activity.title, author?.locale),
      link: `/activities/${recap.activity.slug}`,
      entityId: recap.id,
      // A recap put back and hidden again is a new decision, so it gets a new note.
      dedupeKey: `recap-hidden:${recap.id}:${Date.now()}`,
    });
  } catch (error) {
    console.error('[recaps] could not tell the author their recap was hidden:', recapId, error instanceof Error ? error.message : error);
  }
}
