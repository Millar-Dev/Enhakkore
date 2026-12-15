import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { absolute } from '../impact/data';
import { activityEnded, activityKey, inZone, joinState, mapsUrl, placeLabel, priceLabel, useActivity } from './data';
import { Fact, Hero, ReportLink, Section } from './parts';
import { PillTabs } from './kit';
import { ChatPanel, PeoplePanel } from './ListingTabs';
import { currentTab, listingTabs, tabFromParam, useChatAccess, type ListingTab } from './listing';
import { Sessions } from './Sessions';
import { memberPath } from '../members/data';
import { ActivityRecaps } from '../recaps/RecapsSection';
import { resolveTimeZone, zoneLabel } from '@enhakkore/shared';
import { yourTimeNote } from '@/core/timeZone';

/**
 * Activity details, as on the website: picture and title, then the section
 * tabs Overview · Participants · Chat · Recap (Chat only when the server lets
 * the member in). Overview has what, when, where, organiser, what to bring and
 * the dated sessions; Join is at the bottom. Joining registers the member as a
 * participant only (never joins a group); the server enforces capacity and the
 * waiting list.
 */
export function ActivityScreen({ slug, initialTab }: { slug: string; initialTab?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const query = useActivity(slug);
  const pull = usePullRefresh(query.refetch);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [tab, setTab] = useState<ListingTab>(tabFromParam(initialTab));
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  // Shared with others, so it is the public address (it opens this screen in the app for members).
  const webUrl = `${WEBSITE_URL}/activities/${encodeURIComponent(slug)}`;

  const data = query.data;
  const access = useChatAccess('ACTIVITY', data?.activity.id);
  if (!data) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{errorMessage(query.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
            <Button label={tr('common.back')} variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const a = data.activity;
  const zone = a.timezone;
  const ended = activityEnded(a);
  const where = [a.meetingPoint, placeLabel(a)].filter(Boolean).join(', ');
  const capacity = typeof a.capacity === 'number' ? a.capacity : null;
  const price = priceLabel(a.price, a.currency, tr('happening.free'));
  const state = joinState(data);
  const host = data.host;
  const gallery = (a.gallery ?? []).map(absolute).filter((g): g is string => !!g);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: activityKey(slug) });
    // Joining or leaving changes who may open the chat and see the participants.
    await qc.invalidateQueries({ queryKey: ['listing', 'ACTIVITY', a.id] });
  };
  const shown = currentTab(tab, access.data);
  const tabLabel: Record<ListingTab, string> = { overview: tr('listing.tab.overview'), people: tr('listing.tab.participants'), chat: tr('listing.tab.chat'), extra: tr('listing.tab.recap') };

  const join = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api.activities.join(slug);
      setNote(r.status === 'APPROVED' ? tr('happening.joined') : r.status === 'WAITLIST' ? r.message ?? tr('happening.onWaitlist') : tr('happening.requestSent'));
      await refresh();
      await qc.invalidateQueries({ queryKey: ['chats'] });
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const leave = () =>
    Alert.alert(tr('happening.leaveTitle'), undefined, [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('happening.leave'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          void api.activities
            .leave(slug)
            .then(async () => {
              setNote(tr('happening.left'));
              await refresh();
            })
            .catch((error) => setNote(errorMessage(error)))
            .finally(() => setBusy(false));
        },
      },
    ]);
  const openChat = async () => {
    setBusy(true);
    try {
      const { id } = await api.chats.openGroup('ACTIVITY', a.id);
      router.push(`/chats/group/${id}`);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const openGroup = (s: string) => router.push(`/communities/${s}`);

  const status = capacity ? (data.approvedCount >= capacity ? tr('happening.fullWaitlist') : tr('happening.placesLeft', { left: capacity - data.approvedCount, capacity })) : tr('happening.openToAll');

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="activity-page">
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ paddingBottom: 120 }}>
        <Hero image={absolute(a.coverImage)} title={a.title} shareUrl={webUrl} save={{ type: 'ACTIVITY', id: a.id }} />
        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, padding: t.space[4], paddingTop: t.space[5], gap: t.space[4] }}>
          <OfflineBanner />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <Badge label={a.category?.name ?? tr('happening.activity')} />
            {a.status === 'FULL' ? <Badge label={tr('happening.fullWaitlist')} /> : null}
            {a.status === 'CANCELLED' ? <Badge label={tr('happening.cancelled')} style={{ backgroundColor: t.colors.danger }} /> : null}
            {ended && a.status !== 'CANCELLED' ? <Badge label={tr('happening.tookPlace')} /> : null}
          </View>
          <Text variant="title" accessibilityRole="header">{a.title}</Text>
          {a.summary ? <Text tone="muted">{a.summary}</Text> : null}

          <PillTabs items={listingTabs(access.data).map((k) => [k, tabLabel[k]] as [ListingTab, string])} selected={shown} onSelect={setTab} label={tr('listing.tab.label')} />

          {shown === 'overview' ? (
            <View style={{ gap: t.space[4] }}>
              <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: 16, backgroundColor: t.colors.surfaceRaised }}>
                {a.startsAt ? (
                  <>
                    <Fact icon="📅">
                      <Text weight="bold">{inZone(a.startsAt, zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, locale)}</Text>
                    </Fact>
                    <Fact icon="🕒">{`${inZone(a.startsAt, zone, { hour: '2-digit', minute: '2-digit' }, locale)}${a.endsAt ? ` – ${inZone(a.endsAt, zone, { hour: '2-digit', minute: '2-digit' }, locale)}` : ''} ${zoneLabel(new Date(a.startsAt), resolveTimeZone(zone))}${yourTimeNote(a.startsAt, zone, { locale, yourTime: tr('me.timeZone.yourTime') }) ? ` · ${yourTimeNote(a.startsAt, zone, { locale, yourTime: tr('me.timeZone.yourTime') })}` : ''}`}</Fact>
                  </>
                ) : a.recurrence ? (
                <Fact icon="🔁">{a.recurrence}</Fact>
              ) : null}
              {where ? (
                <Fact icon="📍">
                  <Text>{where}</Text>
                  <Pressable onPress={() => void Linking.openURL(mapsUrl(where))} accessibilityRole="link">
                    <Text weight="semibold" style={{ color: t.colors.primary, textDecorationLine: 'underline' }}>{tr('happening.directions')}</Text>
                  </Pressable>
                </Fact>
              ) : null}
              <Fact icon="👥">{`${tr('happening.confirmed', { count: data.approvedCount })}${capacity ? ` · ${tr('happening.placesLeft', { left: Math.max(0, capacity - data.approvedCount), capacity })}` : ''}`}</Fact>
              {price ? <Fact icon="💳">{price}</Fact> : null}
            </View>

            {data.viewer?.onlineDetails ? (
              <Card>
                <Text weight="bold">{tr('happening.joiningDetails')}</Text>
                <Text selectable>{data.viewer.onlineDetails}</Text>
              </Card>
            ) : null}

            {host && (host.group || host.organiser) ? (
              <Section title={tr('happening.organiser')}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderRadius: 16, borderWidth: 1, borderColor: t.colors.border }}>
                  {host.organiser?.avatarUrl ? <Image source={{ uri: absolute(host.organiser.avatarUrl)! }} style={{ width: 48, height: 48, borderRadius: 24 }} /> : <Avatar name={host.organiser?.name ?? host.group?.name ?? 'E'} uri={null} size={48} />}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    {host.organiser?.username ? (
                      <Pressable onPress={() => router.push(memberPath(host.organiser!.username)!)} accessibilityRole="link">
                        <Text weight="bold" style={{ textDecorationLine: 'underline' }}>{`@${host.organiser.username}`}</Text>
                      </Pressable>
                    ) : (
                      <Text weight="bold">{host.organiser ? host.organiser.name : a.organiserName ?? 'Enhakkore'}</Text>
                    )}
                    {host.group ? (
                      <Pressable onPress={() => openGroup(host.group!.slug)} accessibilityRole="link">
                        <Text tone="muted" numberOfLines={1} style={{ textDecorationLine: 'underline' }}>{tr('happening.hostedBy', { name: host.group.name })}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </Section>
            ) : null}

            {a.description ? (
              <Section title={tr('happening.about')}>
                <Text style={{ lineHeight: 22 }}>{a.description}</Text>
              </Section>
            ) : null}
            {a.requirements || a.equipment ? (
              <Section title={tr('happening.bring')}>
                {[a.requirements, a.equipment].filter(Boolean).map((x, i) => <Text key={i}>{x}</Text>)}
              </Section>
            ) : null}
            {a.eligibility || a.rules || a.cancellationTerms ? (
              <Section title={tr('happening.notes')}>
                {[a.eligibility, a.rules, a.cancellationTerms].filter(Boolean).map((x, i) => <Text key={i}>{x}</Text>)}
              </Section>
            ) : null}
            <Sessions slug={slug} locale={locale} />
            {gallery.length ? (
              <Section title={tr('happening.photos')}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                  {gallery.map((g) => <Image key={g} source={{ uri: g }} style={{ width: '31%', aspectRatio: 1, borderRadius: 12 }} contentFit="cover" />)}
                </View>
              </Section>
            ) : null}
            </View>
          ) : null}
          {shown === 'people' ? <PeoplePanel kind="ACTIVITY" subjectId={a.id} access={access.data} /> : null}
          {shown === 'chat' && access.data ? <ChatPanel kind="ACTIVITY" subjectId={a.id} access={access.data} /> : null}
          {shown === 'extra' ? <ActivityRecaps activityId={a.id} title={a.title} empty={tr(ended ? 'listing.recap.empty' : 'listing.recap.after')} /> : null}
          <ReportLink targetType="ACTIVITY" targetId={a.id} name={a.title} />
        </View>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: t.colors.background, borderTopWidth: 1, borderTopColor: t.colors.border }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[4], paddingVertical: t.space[3] }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text weight="bold">{tr('happening.participants', { count: data.approvedCount })}</Text>
            <Text variant="caption" tone="muted" numberOfLines={2} accessibilityLiveRegion="polite">{note ?? status}</Text>
          </View>
          {state === 'organiser' ? (
            <Button label={tr('happening.manage')} full={false} onPress={() => router.push(`/account/hosting/activity/${a.id}` as never)} testID="activity-manage" />
          ) : state === 'closed' ? (
            <Button label={tr('happening.notOpen')} variant="secondary" full={false} disabled />
          ) : state === 'going' ? (
            <View style={{ flexDirection: 'row', gap: t.space[2] }}>
              {a.chatEnabled ? <Button label={tr('happening.chat')} variant="secondary" full={false} onPress={() => void openChat()} disabled={busy} /> : null}
              <Button label={tr('happening.going')} full={false} onPress={leave} loading={busy} accessibilityHint={tr('happening.leaveHint')} />
            </View>
          ) : state === 'requested' || state === 'waitlist' ? (
            <Button label={tr(state === 'requested' ? 'happening.requested' : 'happening.onWaitlistShort')} variant="secondary" full={false} disabled />
          ) : (
            <Button label={tr(state === 'waitlistJoin' ? 'happening.joinWaitlist' : state === 'request' ? 'happening.request' : 'happening.join')} full={false} onPress={() => void join()} loading={busy} testID="activity-join" />
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}
