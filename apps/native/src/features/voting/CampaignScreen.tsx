import Ionicons from '@expo/vector-icons/Ionicons';
import { ApiError } from '@enhakkore/api-client';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Share, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { Sheet } from '../host/parts';
import { filterCandidates, longDate, resultsLabel, share as shareOf, shortDate, useCampaign, useCastVote, viewerLine, voteBlock, type Candidate, type Msg } from './data';
import { usePhaseColors } from './VotingList';

/**
 * A voting campaign: rules first, fast candidate search, profile, confirm.
 * A vote only shows as counted once the server has recorded it, and totals
 * appear only when the organiser's results setting allows.
 */
export function CampaignScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const query = useCampaign(slug);
  const cast = useCastVote(slug);
  const phaseColors = usePhaseColors();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Candidate | null>(null);
  const [confirm, setConfirm] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; number: string; at: string } | null>(null);

  const data = query.data;
  const list = useMemo(() => filterCandidates(data?.candidates ?? [], search), [data?.candidates, search]);
  const webUrl = `${WEBSITE_URL}/voting/${slug}`;
  const say = (m: Msg) => m.text ?? tr(m.key, { ...m.params, ...(m.params?.when ? { when: m.key.includes('final') ? shortDate(String(m.params.when)) : longDate(String(m.params.when)) } : {}) });
  const signedIn = status === 'signedIn';

  if (!data) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[3] }}><BackButton /></View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{query.error instanceof ApiError && query.error.status === 404 ? tr('voting.notFound') : tr('voting.loadError')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const c = data.campaign;
  const viewer = data.viewer;
  const label = resultsLabel(data.results);
  const colors = phaseColors(c.phase);
  const shareCampaign = () => void Share.share({ message: `${tr('voting.shareText', { title: c.title })}\n${webUrl}`, url: webUrl, title: c.title });

  const submit = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await cast(confirm.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setDone({ name: r.candidate.name, number: r.candidate.number, at: r.at });
      setConfirm(null);
      setOpen(null);
    } catch (e) {
      setError(e instanceof ApiError && !e.isNetwork ? e.message : tr('voting.notRecorded'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="voting-campaign">
      <OfflineBanner />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: t.space[10] }}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={t.colors.primary} />}
      >
        <View style={{ aspectRatio: 16 / 9, backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center' }}>
          {c.coverImage ? <Image source={{ uri: c.coverImage }} style={{ position: 'absolute', inset: 0 }} contentFit="cover" transition={200} accessibilityIgnoresInvertColors /> : <Text style={{ fontSize: 64 }}>🗳️</Text>}
          <View style={{ position: 'absolute', top: t.space[2], left: t.space[3], right: t.space[3], flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.9)' }}><BackButton /></View>
            <Pressable onPress={shareCampaign} accessibilityRole="button" accessibilityLabel={tr('common.share')} testID="voting-share" style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.9)' }}>
              <Ionicons name="share-outline" size={20} color="#0b1f3a" />
            </Pressable>
          </View>
        </View>

        <View style={{ padding: t.space[4], gap: t.space[3] }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Pill bg={colors.bg} fg={colors.fg} text={tr(`voting.phase.${c.phase}`)} testID="voting-phase" />
            <Pill bg={t.colors.surfaceRaised} fg={t.colors.text} text={c.category} />
            {c.country ? <Pill bg={t.colors.surfaceRaised} fg={t.colors.textMuted} text={c.country.name} /> : null}
          </View>
          <Text variant="title" accessibilityRole="header">{c.title}</Text>
          <Text tone="muted">{tr('voting.by', { name: c.organiserName })}</Text>
          {c.summary ? <Text>{c.summary}</Text> : null}

          <View style={{ gap: t.space[2], padding: t.space[3], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
            <Fact label={tr('voting.opensLabel')} value={longDate(c.opensAt)} />
            <Fact label={tr('voting.closesLabel')} value={longDate(c.closesAt)} />
            <Fact label={tr('voting.howItWorks')} value={c.ruleText} testID="voting-rule" />
            <Fact label={tr('voting.whoCanVote')} value={c.eligibility.join(' · ')} />
          </View>

          {viewer && c.phase === 'OPEN' ? (
            <View testID="voting-viewer" style={{ padding: t.space[3], borderRadius: 14, backgroundColor: viewer.eligible ? t.colors.successSurface : t.colors.dangerSurface }}>
              <Text weight="semibold" style={{ color: viewer.eligible ? t.colors.success : t.colors.danger }}>{say(viewerLine(c, viewer))}</Text>
            </View>
          ) : null}
          {!signedIn && c.phase === 'OPEN' ? <Text tone="muted" weight="semibold">{tr('voting.signInToVote')}</Text> : null}

          <Text variant="heading" style={{ marginTop: t.space[2] }}>{tr('voting.candidatesTitle', { count: data.candidates.length })}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 999, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4] }}>
            <Ionicons name="search" size={18} color={t.colors.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={tr('voting.searchCandidates')}
              placeholderTextColor={t.colors.textFaint}
              returnKeyType="search"
              accessibilityLabel={tr('voting.searchCandidates')}
              testID="voting-candidate-search"
              style={{ flex: 1, minHeight: 48, marginLeft: t.space[2], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
            />
          </View>

          {label ? (
            <View testID="voting-results-label" style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surfaceInverse }}>
              <Text variant="caption" style={{ color: t.colors.background }}>{say(label)}</Text>
            </View>
          ) : null}

          <View testID="voting-candidates">
            {list.map((x) => {
              const s = shareOf(data.results, x.id);
              const mine = viewer?.votedFor.includes(x.id);
              return (
                <Pressable key={x.id} onPress={() => setOpen(x)} accessibilityRole="button" accessibilityLabel={`${x.name}, ${tr('voting.number', { number: x.number })}`} testID="voting-candidate" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                  <Avatar c={x} size={56} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" numberOfLines={1}>{x.name}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{[tr('voting.number', { number: x.number }), x.category, mine ? `✓ ${tr('voting.yourVote')}` : ''].filter(Boolean).join(' · ')}</Text>
                    {s && data.results.state !== 'HIDDEN' && data.results.total > 0 ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: t.colors.surfaceRaised, overflow: 'hidden' }}>
                          <View style={{ width: `${s.pct}%`, height: '100%', backgroundColor: t.colors.primary }} />
                        </View>
                        <Text variant="caption" weight="bold">{s.votes}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} />
                </Pressable>
              );
            })}
            {list.length === 0 ? <Text tone="muted" style={{ paddingVertical: t.space[5], textAlign: 'center' }}>{tr('voting.noMatch', { q: search })}</Text> : null}
          </View>

          {data.results.state === 'HIDDEN' ? <Text variant="caption" tone="muted" testID="voting-results-hidden">{`🔒 ${data.results.reason}`}</Text> : null}

          <Text variant="heading" style={{ marginTop: t.space[3] }}>{tr('voting.about')}</Text>
          <Text tone="muted">{c.description}</Text>
          <Text variant="heading">{tr('voting.rules')}</Text>
          <Text tone="muted">{c.rules}</Text>
          <Text variant="heading">{tr('voting.howTo')}</Text>
          {[1, 2, 3, 4].map((n) => <Text key={n} tone="muted">{`${n}. ${tr(`voting.step${n}`)}`}</Text>)}
          <View style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surfaceRaised }}>
            <Text variant="caption" tone="muted" testID="voting-disclaimer">{c.disclaimer}</Text>
          </View>
        </View>
      </ScrollView>

      <Sheet visible={!!open && !confirm} title={open?.name ?? ''} onClose={() => setOpen(null)} testID="voting-candidate-sheet">
        {open ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Avatar c={open} size={80} />
              <View style={{ flex: 1 }}>
                <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase' }}>{[tr('voting.number', { number: open.number }), open.category].filter(Boolean).join(' · ')}</Text>
                <Text variant="title">{open.name}</Text>
              </View>
            </View>
            {open.bio ? <Text tone="muted">{open.bio}</Text> : null}
            {Object.entries(open.details).length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {Object.entries(open.details).map(([k, v]) => (
                  <View key={k} style={{ width: '48%', padding: t.space[2], borderRadius: 12, backgroundColor: t.colors.surfaceRaised }}>
                    <Text variant="caption" tone="muted" weight="bold">{k}</Text>
                    <Text weight="semibold">{v}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {(() => {
              const block = voteBlock(c, viewer, open.id);
              if (block) {
                return (
                  <View testID="voting-blocked" style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surfaceRaised }}>
                    <Text weight="semibold" style={{ textAlign: 'center' }}>{say(block)}</Text>
                  </View>
                );
              }
              return signedIn ? (
                <Button label={tr('voting.voteFor', { name: open.name })} onPress={() => { setError(null); setConfirm(open); }} testID="voting-vote" />
              ) : (
                <Button label={tr('voting.signInButton')} onPress={() => router.push('/' as never)} testID="voting-vote" />
              );
            })()}
          </>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!confirm}
        title={tr('voting.confirmTitle')}
        onClose={() => !busy && setConfirm(null)}
        testID="voting-confirm-sheet"
        footer={
          <View style={{ flexDirection: 'row', gap: t.space[2] }}>
            <View style={{ flex: 1 }}><Button label={tr('common.cancel')} variant="secondary" onPress={() => setConfirm(null)} disabled={busy} /></View>
            <View style={{ flex: 1 }}><Button label={busy ? tr('voting.submitting') : tr('voting.confirm')} onPress={() => void submit()} loading={busy} testID="voting-confirm" /></View>
          </View>
        }
      >
        {confirm ? (
          <>
            <Text>{tr('voting.confirmBody', { name: confirm.name, number: confirm.number, title: c.title })}</Text>
            <Text variant="caption" tone="muted">{`${c.ruleText} ${tr('voting.final')}`}</Text>
            {error ? <View testID="voting-error" style={{ padding: t.space[3], borderRadius: 12, backgroundColor: t.colors.dangerSurface }}><Text tone="danger" weight="semibold" accessibilityRole="alert">{error}</Text></View> : null}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={!!done} title={tr('voting.doneShort')} onClose={() => setDone(null)} testID="voting-done" footer={<View style={{ flexDirection: 'row', gap: t.space[2] }}><View style={{ flex: 1 }}><Button label={tr('voting.shareCampaign')} variant="secondary" onPress={shareCampaign} /></View><View style={{ flex: 1 }}><Button label={tr('host.done')} onPress={() => setDone(null)} /></View></View>}>
        {done ? (
          <View style={{ alignItems: 'center', gap: t.space[2], paddingVertical: t.space[4] }}>
            <View style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.successSurface }}>
              <Ionicons name="checkmark" size={34} color={t.colors.success} />
            </View>
            <Text variant="heading" style={{ textAlign: 'center' }}>{tr('voting.doneTitle')}</Text>
            <Text tone="muted" style={{ textAlign: 'center' }}>{`${done.name} · ${tr('voting.number', { number: done.number })} · ${shortDate(done.at)}`}</Text>
          </View>
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}

function Pill({ bg, fg, text, testID }: { bg: string; fg: string; text: string; testID?: string }) {
  return (
    <View testID={testID} style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: bg }}>
      <Text variant="caption" weight="bold" style={{ color: fg }}>{text}</Text>
    </View>
  );
}

function Fact({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View>
      <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>{label}</Text>
      <Text weight="semibold" testID={testID}>{value}</Text>
    </View>
  );
}

function Avatar({ c, size }: { c: Candidate; size: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 4, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
      {c.photo ? <Image source={{ uri: sized(c.photo, size) }} style={{ width: size, height: size }} contentFit="cover" recyclingKey={c.id} /> : <Text weight="bold" tone="muted" style={{ fontSize: size / 2.6 }}>{c.name.slice(0, 1)}</Text>}
    </View>
  );
}
