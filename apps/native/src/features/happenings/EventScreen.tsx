import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { OPEN_ROUTE, openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { absolute } from '../impact/data';
import { tripWhatsApp, useSite } from '../travel/data';
import { eventEnded, eventRegistration, inZone, mapsUrl, placeLabel, priceLabel, useEvent } from './data';
import { Fact, Hero, ReportLink, Section } from './parts';

/**
 * Event details, as on the website: poster, when and where, host, facts and
 * tickets. Registration and tickets stay on the website (or the organiser's
 * own page); WhatsApp and the event chat work in the app.
 */
export function EventScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = useEvent(slug);
  const site = useSite();
  const pull = usePullRefresh(query.refetch);
  const [note, setNote] = useState<string | null>(null);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const webUrl = `${WEBSITE_URL}/events/${encodeURIComponent(slug)}`;

  const e = query.data;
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
  const registration = eventRegistration(e);
  const tickets = e.tickets ?? [];
  const paid = tickets.some((x) => x.price > 0);
  const wa = tripWhatsApp(site.data, e.title, 'event');
  const where = [e.venue, placeLabel(e)].filter(Boolean).join(' · ');
  const mapTarget = [e.venue, e.address, placeLabel(e)].filter(Boolean).join(', ');

  const openChat = async () => {
    try {
      const { id } = await api.chats.openGroup('EVENT', e.id);
      router.push(`/chats/group/${id}`);
    } catch (error) {
      setNote(errorMessage(error));
    }
  };
  const register = () =>
    registration === 'external' && e.externalUrl ? void openLink(e.externalUrl, router) : router.push(`${OPEN_ROUTE}?url=${encodeURIComponent(`${webUrl}#register`)}` as never);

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

          <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: 16, backgroundColor: t.colors.surfaceRaised }}>
            <Fact icon="📅">
              <Text weight="bold">{inZone(e.startsAt, zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }, locale)}</Text>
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

          {e.chatEnabled ? <Button label={tr('happening.eventChat')} variant="secondary" onPress={() => void openChat()} /> : null}
          {note ? <Text style={{ color: t.colors.danger }}>{note}</Text> : null}
          <ReportLink targetType="EVENT" targetId={e.id} name={e.title} />
        </View>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: t.colors.background, borderTopWidth: 1, borderTopColor: t.colors.border }}>
        <View style={{ flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[4], paddingVertical: t.space[3] }}>
          {registration === 'website' || registration === 'external' ? (
            <View style={{ flex: 1 }}>
              <Button label={registration === 'external' ? tr('happening.organiserTickets') : paid ? tr('happening.getTickets') : tr('happening.registerFree')} onPress={register} testID="event-register" />
            </View>
          ) : (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Text variant="caption" tone="muted">{registration === 'closed' ? tr('happening.registrationClosed') : e.status === 'SOLD_OUT' ? tr('happening.soldOut') : tr('happening.noRegistration')}</Text>
            </View>
          )}
          {wa ? (
            <View style={{ flex: 1 }}>
              <Button label={tr('happening.whatsapp')} variant="secondary" onPress={() => void Linking.openURL(wa)} />
            </View>
          ) : null}
        </View>
      </SafeAreaView>
    </View>
  );
}
