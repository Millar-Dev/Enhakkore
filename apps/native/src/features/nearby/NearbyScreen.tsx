import type { NearbyCard } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Linking, Pressable, Switch, View } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Avatar } from '@/features/chats/Avatar';
import { Banner, Button, Card, ReportSheet, Screen, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { REPORT_REASONS, SWITCHES, bandKey, radiusKey, statusOf } from './data';
import { NEARBY_KEY, useNearby } from './useNearby';

type Note = { tone: 'info' | 'danger'; text: string } | null;

export function NearbyScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const { query, permission, canAskAgain, save, share, setMatches } = useNearby();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const state = query.data;
  const s = state?.settings;
  const phoneDenied = permission === 'denied' && !canAskAgain;
  const status = statusOf(state, phoneDenied);

  const run = async (work: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
      if (ok) setNote({ tone: 'info', text: ok });
    } catch (error) {
      setNote({ tone: 'danger', text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const shareNow = () =>
    run(async () => {
      const result = await share();
      if (!result.ok) {
        setNote({
          tone: 'danger',
          text: result.reason === 'denied' ? t('nearby.deniedNote') : result.reason === 'unreadable' || !result.reason ? t('nearby.unreadable') : result.reason,
        });
      }
    });

  const turnOff = () =>
    Alert.alert(t('nearby.turnOffTitle'), t('nearby.turnOffConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('nearby.turnOff'),
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            await api.nearby.turnOff();
            await qc.invalidateQueries({ queryKey: NEARBY_KEY });
          }, t('nearby.turnedOff')),
      },
    ]);

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
      <BackButton />
      <Text variant="title" accessibilityRole="header">
        {t('nearby.title')}
      </Text>
    </View>
  );

  if (query.isPending) {
    return (
      <Screen edges={['top', 'bottom']}>
        {header}
        <ActivityIndicator style={{ marginTop: theme.space[6] }} />
      </Screen>
    );
  }
  if (query.isError || !state || !s) {
    return (
      <Screen edges={['top', 'bottom']}>
        {header}
        <Banner message={errorMessage(query.error)} tone="danger" />
        <Button label={t('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
      </Screen>
    );
  }

  const consented = !!s.consentedAt;
  const on = s.status === 'ACTIVE';

  return (
    <Screen edges={['top', 'bottom']}>
      {header}
      {note ? <Banner message={note.text} tone={note.tone} /> : null}
      {!state.config.enabled ? <Banner message={t('nearby.disabled')} tone="warning" /> : null}

      {state.config.enabled && !consented ? (
        <Card>
          <Text variant="heading">{t('nearby.introTitle')}</Text>
          <Text tone="muted">{t('nearby.introBody')}</Text>
          {(['only', 'distance', 'kept', 'choose', 'open', 'age'] as const).map((key) => (
            <Text key={key} variant="caption" tone="muted">
              • {t(`nearby.intro.${key}`)}
            </Text>
          ))}
          {!state.eligible && state.reason ? <Banner message={state.reason} tone="warning" /> : null}
          <Button
            label={t('nearby.turnOn')}
            loading={busy}
            disabled={busy || !state.eligible}
            onPress={() => void run(() => save({ consent: true, status: 'ACTIVE' }), t('nearby.turnedOn'))}
          />
          <Text variant="caption" tone="faint">
            {t('nearby.turnOnNote')}
          </Text>
        </Card>
      ) : null}

      {consented ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3] }}>
            <View style={{ flex: 1 }}>
              <Text variant="label" tone="muted">
                {t('nearby.statusLabel')}
              </Text>
              <Text variant="heading" testID="nearby-status">
                {t(`nearby.status.${status}`)}
                {status === 'active' && radiusKey(s.radiusM) ? ` · ${t(radiusKey(s.radiusM)!)}` : ''}
              </Text>
            </View>
            {on && !s.invisible && status === 'active' ? (
              <Button label={busy ? t('nearby.checking') : t('nearby.refresh')} variant="secondary" full={false} disabled={busy} onPress={() => void shareNow()} />
            ) : null}
          </View>

          {on && !s.invisible && status === 'needsLocation' && !phoneDenied && s.locationPermission !== 'DENIED' ? (
            <View style={{ gap: theme.space[2] }}>
              <Text>{t('nearby.shareBody')}</Text>
              <Button label={t('nearby.share')} loading={busy} disabled={busy} onPress={() => void shareNow()} />
            </View>
          ) : null}

          {on && !s.invisible && (phoneDenied || s.locationPermission === 'DENIED') ? (
            <View style={{ gap: theme.space[2] }} testID="nearby-denied">
              <Text variant="label">{t('nearby.deniedTitle')}</Text>
              <Text tone="muted">{t('nearby.deniedBody')}</Text>
              <Button label={t('nearby.openSettings')} variant="secondary" onPress={() => void Linking.openSettings()} />
              <Button label={t('nearby.tryAgain')} variant="secondary" disabled={busy} onPress={() => void shareNow()} />
            </View>
          ) : null}

          {s.status === 'PAUSED' ? <Text tone="muted">{t('nearby.pausedNote')}</Text> : null}
          {on && s.invisible ? <Text tone="muted">{t('nearby.invisibleNote')}</Text> : null}
        </Card>
      ) : null}

      {consented && status === 'active' ? <Matches cards={state.matches} onChange={setMatches} onNote={setNote} /> : null}

      {consented ? (
        <Card>
          <Text variant="heading" accessibilityRole="header">
            {t('nearby.settings')}
          </Text>
          <Text variant="label" tone="muted">
            {t('nearby.statusLabel')}
          </Text>
          <Chips
            options={(['ACTIVE', 'PAUSED', 'OFF'] as const).map((v) => ({ value: v, label: t(`nearby.set.${v}`), disabled: v === 'ACTIVE' && !state.eligible }))}
            value={s.status}
            disabled={busy}
            onPick={(v) => void run(() => save({ status: v as 'ACTIVE' | 'PAUSED' | 'OFF' }))}
          />
          <Text variant="label" tone="muted">
            {t('nearby.distance')}
          </Text>
          <Chips
            options={state.config.radiusChoices.map((r) => ({ value: String(r), label: radiusKey(r) ? t(radiusKey(r)!) : `${r} m` }))}
            value={String(s.radiusM)}
            disabled={busy}
            onPick={(v) => void run(() => save({ radiusM: Number(v) }))}
          />
          <Text variant="caption" tone="faint">
            {t('nearby.distanceNote')}
          </Text>
          {SWITCHES.map((key) => (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3], minHeight: 56 }}>
              <View style={{ flex: 1 }}>
                <Text variant="label">{t(`nearby.switch.${key}.label`)}</Text>
                <Text variant="caption" tone="muted">
                  {t(`nearby.switch.${key}.body`)}
                </Text>
              </View>
              <Switch value={!!s[key]} disabled={busy} onValueChange={(v) => void run(() => save({ [key]: v }))} accessibilityLabel={t(`nearby.switch.${key}.label`)} />
            </View>
          ))}
          <Text variant="caption" tone="faint">
            {t('nearby.nameNote')}
          </Text>
          <Button label={t('nearby.turnOffAndDelete')} variant="danger" disabled={busy} onPress={turnOff} />
        </Card>
      ) : null}
    </Screen>
  );
}

function Chips({ options, value, disabled, onPick }: { options: { value: string; label: string; disabled?: boolean }[]; value: string; disabled?: boolean; onPick: (v: string) => void }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space[2] }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: disabled || o.disabled }}
            disabled={disabled || o.disabled}
            onPress={() => !on && onPick(o.value)}
            style={{
              minHeight: 40,
              paddingHorizontal: theme.space[4],
              borderRadius: theme.radius.pill,
              borderWidth: 1,
              justifyContent: 'center',
              opacity: o.disabled ? 0.5 : 1,
              borderColor: on ? theme.colors.primary : theme.colors.borderStrong,
              backgroundColor: on ? theme.colors.primary : theme.colors.surface,
            }}
          >
            <Text variant="label" tone={on ? 'onPrimary' : 'default'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Matches({ cards, onChange, onNote }: { cards: NearbyCard[]; onChange: (cards: NearbyCard[]) => void; onNote: (n: Note) => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const drop = (card: NearbyCard) => onChange(cards.filter((c) => c.matchId !== card.matchId));
  const act = async (work: () => Promise<unknown>, text: string | null, remove: boolean, card: NearbyCard) => {
    try {
      await work();
      if (remove) drop(card);
      onNote(text ? { tone: 'info', text } : null);
    } catch (error) {
      onNote({ tone: 'danger', text: errorMessage(error) });
    }
  };
  const block = (card: NearbyCard) =>
    Alert.alert(t('nearby.block'), t('nearby.blockConfirm', { name: card.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('nearby.block'), style: 'destructive', onPress: () => void act(() => api.nearby.block(card.userId), t('nearby.blocked', { name: card.name }), true, card) },
    ]);
  // A sheet, not an alert: Android alerts show at most three buttons, which cut the reasons short.
  const [reporting, setReporting] = useState<NearbyCard | null>(null);
  const report = (card: NearbyCard) => setReporting(card);
  const reasons = REPORT_REASONS.map((r) => ({ key: r, label: t(`nearby.reason.${r}`), sendAs: t(`nearby.reason.${r}`, { lng: 'en' }) }));
  const sendReport = async (reason: string, alsoBlock: boolean) => {
    const card = reporting!;
    await api.nearby.report(card.matchId, reason, alsoBlock);
    drop(card);
    onNote({ tone: 'info', text: t('nearby.reported') });
  };

  if (!cards.length) {
    return (
      <Card>
        <Text tone="muted" testID="nearby-empty">
          {t('nearby.empty')}
        </Text>
      </Card>
    );
  }
  return (
    <View style={{ gap: theme.space[3] }} testID="nearby-list">
      <Text variant="label">{t('nearby.count', { count: cards.length })}</Text>
      {cards.map((card) => (
        <Card key={card.matchId}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3] }}>
            <Avatar name={card.name} uri={card.avatarUrl} size={48} />
            <View style={{ flex: 1 }}>
              <Text variant="label" numberOfLines={1}>
                {card.name}
              </Text>
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {card.username ? `@${card.username} · ` : ''}
                {t(bandKey(card.band))}
              </Text>
            </View>
          </View>
          {card.sharedInterests.length ? <Text>{t('nearby.shared', { list: card.sharedInterests.join(', ') })}</Text> : null}
          {!card.sharedInterests.length && card.interests.length ? (
            <Text variant="caption" tone="muted">
              {t('nearby.interests', { list: card.interests.slice(0, 5).join(', ') })}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space[2] }}>
            {card.username ? (
              <Button label={t('nearby.viewProfile')} full={false} onPress={() => void openLink(`${WEBSITE_URL}/u/${encodeURIComponent(card.username!)}`, router)} />
            ) : null}
            <Button label={t('nearby.connect')} variant="secondary" full={false} onPress={() => void act(() => api.nearby.follow(card.userId), t('nearby.following', { name: card.name }), false, card)} />
            <Button label={t('nearby.dismiss')} variant="secondary" full={false} onPress={() => void act(() => api.nearby.dismiss(card.matchId), null, true, card)} />
            <Button label={t('nearby.block')} variant="secondary" full={false} onPress={() => block(card)} />
            <Button label={t('nearby.report')} variant="secondary" full={false} onPress={() => report(card)} />
          </View>
        </Card>
      ))}
      <ReportSheet
        visible={!!reporting}
        title={t('nearby.reportTitle', { name: reporting?.name ?? '' })}
        body={t('nearby.reportBody')}
        reasons={reasons}
        blockName={reporting?.name ?? null}
        onSubmit={sendReport}
        onClose={() => setReporting(null)}
      />
    </View>
  );
}
