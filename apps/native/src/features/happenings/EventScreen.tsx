import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { absolute } from '../impact/data';
import { tripWhatsApp, useSite } from '../travel/data';
import { eventEnded, inZone, mapsUrl, placeLabel, priceLabel, useEvent } from './data';
import { EventRegisterSheet } from './EventRegisterSheet';
import { PillTabs } from './kit';
import { ChatPanel, PeoplePanel, UpdatesPanel } from './ListingTabs';
import { currentTab, eventBarState, listingTabs, tabFromParam, useChatAccess, type EventWithViewer, type ListingTab, type RegisterResult } from './listing';
import { Fact, Hero, ReportLink, Section } from './parts';
import { resolveTimeZone, zoneLabel } from '@enhakkore/shared';
import { yourTimeNote } from '@/core/timeZone';

/**
 * Event details, as on the website: poster and title, then the section tabs
 * Overview · Attendees · Chat · Updates (Chat only when the server lets the
 * member in). Registration happens in the app (EventRegisterSheet); events
 * whose organiser sells tickets on their own site still open that site. The
 * bottom bar shows the member's own status from the event's `viewer` block.
 */
export function EventScreen({ slug, initialTab }: { slug: string; initialTab?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const query = useEvent(slug);
  const site = useSite();
  const pull = usePullRefresh(query.refetch);
  const [tab, setTab] = useState<ListingTab>(tabFromParam(initialTab));
  const [sheet, setSheet] = useState(false);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  // Shared with others, so it is the public address (it opens this screen in the app for members).
  const webUrl = `${WEBSITE_URL}/events/${encodeURIComponent(slug)}`;

  const e = query.data as EventWithViewer | undefined;
  const access = useChatAccess('EVENT', e?.id);
  if (!e) {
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

  const zone = e.timezone;
  const ended = eventEnded(e);
  const bar = eventBarState(e);
  const tickets = e.tickets ?? [];
  const paid = tickets.some((x) => x.price > 0);
  const wa = tripWhatsApp(site.data, e.title, 'event');
  const where = [e.venue, placeLabel(e)].filter(Boolean).join(' · ');
  const mapTarget = [e.venue, e.address, placeLabel(e)].filter(Boolean).join(', ');

  // The organiser's own ticket page is not the Enhakkore website, so it opens outside.
  const external = () => e.externalUrl && void openLink(e.externalUrl, router);
  const registered = async (r: RegisterResult) => {
    // Show the new status at once; the server's answer replaces it.
    qc.setQueryData(['event', slug], (old: EventWithViewer | undefined) =>
      old ? { ...old, viewer: { isOrganiser: false, ...old.viewer, registration: { status: r.status, reference: r.reference, amountDue: r.amountDue, currency: r.currency } } } : old,
    );
    await qc.invalidateQueries({ queryKey: ['event', slug] });
    await qc.invalidateQueries({ queryKey: ['listing', 'EVENT', e.id] });
    if (r.chatId) await qc.invalidateQueries({ queryKey: ['chats'] });
  };
  const shown = currentTab(tab, access.data);
  const tabLabel: Record<ListingTab, string> = { overview: tr('listing.tab.overview'), people: tr('listing.tab.attendees'), chat: tr('listing.tab.chat'), extra: tr('listing.tab.updates') };

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="event-page">
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ paddingBottom: 120 }}>
        <Hero image={absolute(e.poster ?? e.coverImage ?? null)} title={e.title} shareUrl={webUrl} save={{ type: 'EVENT', id: e.id }} />
        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, padding: t.space[4], paddingTop: t.space[5], gap: t.space[4] }}>
          <OfflineBanner />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <Badge label={`${e.category?.icon ?? ''} ${e.category?.name ?? tr('happening.event')}`.trim()} />
            <Badge label={e.host === 'ENHAKKORE' ? tr('happening.byEnhakkore') : e.hostName ? tr('happening.thirdPartyNamed', { name: e.hostName }) : tr('happening.thirdParty')} gold={e.host === 'ENHAKKORE'} />
            {e.status === 'SOLD_OUT' ? <Badge label={tr('happening.soldOut')} /> : null}
            {e.status === 'CANCELLED' ? <Badge label={tr('happening.cancelled')} style={{ backgroundColor: t.colors.danger }} /> : null}
            {ended ? <Badge label={tr('happening.eventTookPlace')} /> : null}
          </View>
          <Text variant="title" accessibilityRole="header">{e.title}</Text>
          {e.summary ? <Text variant="heading">{e.summary}</Text> : null}

          <PillTabs items={listingTabs(access.data).map((k) => [k, tabLabel[k]] as [ListingTab, string])} selected={shown} onSelect={setTab} label={tr('listing.tab.label')} />

          {shown === 'overview' ? (
            <View style={{ gap: t.space[4] }}>
              <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: 16, backgroundColor: t.colors.surfaceRaised }}>
                <Fact icon="📅">
                  <Text weight="bold">{`${inZone(e.startsAt, zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }, locale)} ${zoneLabel(new Date(e.startsAt), resolveTimeZone(zone))}`}</Text>
                  {yourTimeNote(e.startsAt, zone, { locale, yourTime: tr('me.timeZone.yourTime') }) ? <Text tone="faint">{yourTimeNote(e.startsAt, zone, { locale, yourTime: tr('me.timeZone.yourTime') })}</Text> : null}
                </Fact>
                {e.endsAt ? <Fact icon="🏁">{tr('happening.ends', { when: inZone(e.endsAt, zone, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, locale) })}</Fact> : null}
                {where ? (
                  <Fact icon="📍">
                    <Text>{[where, e.address].filter(Boolean).join('\n')}</Text>
                    <Text weight="semibold" onPress={() => void Linking.openURL(mapsUrl(mapTarget))} accessibilityRole="link" style={{ color: t.colors.primary, textDecorationLine: 'underline' }}>{tr('happening.directions')}</Text>
                  </Fact>
                ) : null}
                {e.dressCode ? <Fact icon="👗">{tr('happening.dressCode', { value: e.dressCode })}</Fact> : null}
                {e.ageRestriction ? <Fact icon="🔞">{tr('happening.age', { value: e.ageRestriction })}</Fact> : null}
                {typeof e.remaining === 'number' ? <Fact icon="🎟️">{tr('happening.remaining', { count: e.remaining })}</Fact> : null}
              </View>

              {e.description ? (
                <Section title={tr('happening.about')}>
                  <Text style={{ lineHeight: 22 }}>{e.description}</Text>
                </Section>
              ) : null}

              {tickets.length && !ended ? (
                <Section title={tr('happening.tickets')}>
                  {tickets.map((x) => (
                    <View key={x.id} style={{ flexDirection: 'row', gap: t.space[3], padding: t.space[3], borderRadius: 12, borderWidth: 1, borderColor: t.colors.border }}>
                      <View style={{ flex: 1 }}>
                        <Text weight="bold">{x.name}</Text>
                        {x.description ? <Text variant="caption" tone="muted">{x.description}</Text> : null}
                      </View>
                      <Text weight="bold">{priceLabel(x.price, x.currency, tr('happening.free'))}</Text>
                    </View>
                  ))}
                </Section>
              ) : null}
            </View>
          ) : null}
          {shown === 'people' ? <PeoplePanel kind="EVENT" subjectId={e.id} access={access.data} /> : null}
          {shown === 'chat' && access.data ? <ChatPanel kind="EVENT" subjectId={e.id} access={access.data} /> : null}
          {shown === 'extra' ? <UpdatesPanel subjectId={e.id} access={access.data} locale={locale} /> : null}
          <ReportLink targetType="EVENT" targetId={e.id} name={e.title} />
        </View>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: t.colors.background, borderTopWidth: 1, borderTopColor: t.colors.border }}>
        <View style={{ flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[4], paddingVertical: t.space[3] }}>
          {bar === 'hosting' ? (
            <View style={{ flex: 1, flexDirection: 'row', gap: t.space[2] }}>
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', borderRadius: 999, backgroundColor: t.colors.accent }}>
                <Text weight="bold" style={{ color: t.colors.highlightText }} testID="event-bar-state">{tr('listing.bar.hosting')}</Text>
              </View>
              <Button label={tr('happening.manage')} full={false} onPress={() => router.push(`/account/hosting/event/${e.id}` as never)} testID="event-manage" />
            </View>
          ) : bar === 'registered' || bar === 'paymentPending' || bar === 'awaiting' ? (
            <Pressable onPress={() => setSheet(true)} accessibilityRole="button" accessibilityHint={tr('listing.bar.detailsHint')} testID="event-bar-state" style={{ flex: 1, minHeight: 48, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: bar === 'registered' ? (t.name === 'dark' ? t.colors.surfaceRaised : '#e6f4ec') : t.colors.accent }}>
              <Text weight="bold" style={{ color: bar === 'registered' ? t.colors.success : t.colors.highlightText }}>{tr(`listing.bar.${bar}`)}</Text>
            </Pressable>
          ) : bar === 'register' || bar === 'external' ? (
            <View style={{ flex: 1 }}>
              <Button label={bar === 'external' ? tr('happening.organiserTickets') : paid ? tr('happening.getTickets') : tr('happening.registerFree')} onPress={() => (bar === 'external' ? external() : setSheet(true))} testID="event-register" />
            </View>
          ) : (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Text variant="caption" tone="muted">{bar === 'closed' ? tr('happening.registrationClosed') : bar === 'soldOut' ? tr('happening.soldOut') : tr('happening.noRegistration')}</Text>
            </View>
          )}
          {wa ? (
            <View style={{ flex: 1 }}>
              <Button label={tr('happening.whatsapp')} variant="secondary" onPress={() => void Linking.openURL(wa)} />
            </View>
          ) : null}
        </View>
      </SafeAreaView>
      <EventRegisterSheet visible={sheet} slug={slug} title={e.title} tickets={tickets} existing={e.viewer?.registration ?? null} whatsapp={wa} onClose={() => setSheet(false)} onRegistered={(r) => void registered(r)} />
    </View>
  );
}
