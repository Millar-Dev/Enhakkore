import type { OfflineBundle, QueuedScan, ScannableListing, ScannedPass, ScanResult } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Switch, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { passWhen } from '../bookings/data';
import { bundleUsable, isRepeat, offlineCheck, saveBundle, saveQueue, savedBundle, savedQueue, toBase64Url, toneForResult } from './logic';

interface Shown {
  result: ScanResult;
  pass: ScannedPass | null;
  provisional: boolean;
}

const sha = async (token: string, salt: string) =>
  toBase64Url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${token}`, { encoding: Crypto.CryptoEncoding.BASE64 }));

function buzz(result: ScanResult) {
  const tone = toneForResult(result);
  const type = tone === 'success' ? Haptics.NotificationFeedbackType.Success : tone === 'warning' ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Error;
  void Haptics.notificationAsync(type).catch(() => undefined);
}

/**
 * Check-in at the entrance, for staff and for approved organisers of their own
 * listings: the same rules and endpoints as the website's scanner. Choose the
 * listing, then scan pass QR codes with the camera, type a reference, or find
 * someone by name. Offline mode keeps a signed 12-hour list on the phone and
 * marks results provisional until they are synced.
 */
export function ScannerScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [listing, setListing] = useState<ScannableListing | null>(null);
  const listings = useQuery({ queryKey: ['scanner', 'listings'], queryFn: () => api.scanner.listings(), staleTime: 60_000 });
  const pull = usePullRefresh(listings.refetch);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="scanner-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        {listing ? (
          <Pressable onPress={() => setListing(null)} accessibilityRole="button" accessibilityLabel={tr('scanner.change')} hitSlop={12} style={{ minHeight: 44, justifyContent: 'center', paddingRight: t.space[2] }}>
            <Text weight="semibold" style={{ color: t.colors.primary }}>{`‹ ${tr('scanner.change')}`}</Text>
          </Pressable>
        ) : (
          <BackButton />
        )}
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
          {listing ? listing.title : tr('scanner.title')}
        </Text>
      </View>
      {listing ? (
        <ScanView listing={listing} />
      ) : (
        <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ padding: t.space[4], gap: t.space[3], paddingBottom: t.space[8] }}>
          <Text tone="muted">{tr('scanner.choose')}</Text>
          {listings.isPending ? (
            <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
          ) : listings.isError && !listings.data ? (
            <Card>
              <Text>{errorMessage(listings.error)}</Text>
              <Button label={tr('common.retry')} variant="secondary" onPress={() => void listings.refetch()} />
            </Card>
          ) : (listings.data?.items ?? []).length === 0 ? (
            <Card testID="scanner-empty">
              <Text tone="muted">{tr('scanner.empty')}</Text>
            </Card>
          ) : (
            (listings.data?.items ?? []).map((item) => (
              <Pressable key={`${item.type}-${item.id}`} onPress={() => setListing(item)} accessibilityRole="button" testID={`scan-listing-${item.id}`}>
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="semibold">{item.title}</Text>
                    <Text variant="caption" tone="muted">
                      {[tr(`scanner.kind.${item.type}`, { defaultValue: item.type }), passWhen(item.startsAt, i18n.language)].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Text tone="muted">›</Text>
                </Card>
              </Pressable>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function ScanView({ listing }: { listing: ScannableListing }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [offline, setOffline] = useState(false);
  const [bundle, setBundle] = useState<OfflineBundle | null>(() => savedBundle(listing));
  const [queue, setQueue] = useState<QueuedScan[]>(() => savedQueue(listing));
  const [code, setCode] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ total: number; checkedIn: number } | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<ScannedPass[]>([]);
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  const lastCode = useRef<{ code: string; at: number } | null>(null);

  const refreshCounts = useCallback(async () => {
    try {
      const data = await api.scanner.attendees(listing.type, listing.id);
      setCounts(data.counts);
    } catch {
      // No signal: the counts stay as they were.
    }
  }, [listing]);

  useEffect(() => {
    void refreshCounts();
  }, [refreshCounts]);

  const check = useCallback(
    async (raw: string) => {
      const value = raw.trim();
      if (!value || busy.current) return;
      busy.current = true;
      setNote(null);
      try {
        if (offline) {
          if (!bundleUsable(bundle)) throw new Error(tr('scanner.offline.needList'));
          const { result, entry } = await offlineCheck(value, bundle, queue, sha);
          if (result === 'VALID') {
            const next = [...queue, { code: value, scannedAt: new Date().toISOString() }];
            setQueue(next);
            saveQueue(listing, next);
          }
          setShown({
            result,
            provisional: true,
            pass: entry ? { id: '', reference: entry.ref, holderName: entry.name, username: null, title: listing.title, startsAt: listing.startsAt, status: entry.status, checkedInAt: null } : null,
          });
          buzz(result);
        } else {
          const data = await api.scanner.verify({ listingType: listing.type, listingId: listing.id, code: value });
          setShown({ ...data, provisional: false });
          buzz(data.result);
          void refreshCounts();
        }
      } catch (caught) {
        setNote(errorMessage(caught));
      } finally {
        busy.current = false;
        setCode('');
      }
    },
    [offline, bundle, queue, listing, refreshCounts, tr],
  );

  const onScanned = useCallback(
    ({ data }: BarcodeScanningResult) => {
      const now = Date.now();
      if (!data || isRepeat(lastCode.current, data, now)) return;
      lastCode.current = { code: data, at: now };
      void check(data);
    },
    [check],
  );

  async function startCamera() {
    const granted = permission?.granted || (await requestPermission()).granted;
    setCamera(granted);
    if (!granted) setNote(tr('scanner.camera.denied'));
  }

  async function download() {
    setWorking(true);
    try {
      const data = await api.scanner.offline(listing.type, listing.id);
      setBundle(data);
      saveBundle(listing, data);
      setNote(null);
    } catch (caught) {
      setNote(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }

  async function sync() {
    if (!queue.length) return;
    setWorking(true);
    try {
      const data = await api.scanner.sync({ listingType: listing.type, listingId: listing.id, scans: queue });
      const conflicts = data.results.filter((item) => item.result !== 'VALID').length;
      setQueue([]);
      saveQueue(listing, []);
      setNote(conflicts ? tr('scanner.offline.syncedConflicts', { count: data.results.length, conflicts }) : tr('scanner.offline.synced', { count: data.results.length }));
      void refreshCounts();
    } catch (caught) {
      setNote(`${tr('scanner.offline.syncFailed')} ${errorMessage(caught)}`);
    } finally {
      setWorking(false);
    }
  }

  async function lookup() {
    if (search.trim().length < 2) return setFound([]);
    try {
      const data = await api.scanner.attendees(listing.type, listing.id, search.trim());
      setFound(data.items.slice(0, 20));
    } catch (caught) {
      setFound([]);
      setNote(errorMessage(caught));
    }
  }

  async function manual(pass: ScannedPass) {
    try {
      const data = await api.scanner.checkIn(pass.id);
      setShown({ ...data, provisional: false });
      buzz(data.result);
      void lookup();
      void refreshCounts();
    } catch (caught) {
      setNote(errorMessage(caught));
    }
  }

  const tone = shown ? toneForResult(shown.result) : null;
  const fill = tone === 'success' ? t.colors.success : tone === 'warning' ? t.colors.warning : t.colors.danger;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }} keyboardShouldPersistTaps="handled" testID="scan-view">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space[3] }}>
          <Text tone="muted" style={{ flex: 1 }} testID="scan-counts">
            {counts ? tr('scanner.counts', { done: counts.checkedIn, total: counts.total }) : ' '}
            {queue.length ? ` · ${tr('scanner.waiting', { count: queue.length })}` : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <Text weight="semibold">{tr('scanner.offline.toggle')}</Text>
            <Switch value={offline} onValueChange={setOffline} accessibilityLabel={tr('scanner.offline.toggle')} testID="scan-offline" />
          </View>
        </View>

        {offline ? (
          <Card style={{ gap: t.space[3], borderColor: t.colors.warning }}>
            <Text>{tr('scanner.offline.explain')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
              <Button label={bundle ? tr('scanner.offline.refresh') : tr('scanner.offline.download')} onPress={download} loading={working} full={false} />
              <Button label={queue.length ? tr('scanner.offline.syncCount', { count: queue.length }) : tr('scanner.offline.sync')} variant="secondary" onPress={sync} disabled={!queue.length || working} full={false} />
            </View>
            {bundle ? (
              <Text variant="caption" tone="muted">
                {tr('scanner.offline.listInfo', { count: bundle.entries.length, from: passWhen(bundle.issuedAt, i18n.language), until: passWhen(bundle.expiresAt, i18n.language) })}
              </Text>
            ) : null}
          </Card>
        ) : null}

        <View style={{ borderRadius: t.radius.card, overflow: 'hidden', backgroundColor: '#000' }}>
          {camera ? (
            <CameraView
              style={{ width: '100%', aspectRatio: 3 / 4 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScanned}
              testID="scan-camera"
            />
          ) : null}
          <View style={{ padding: t.space[3], alignItems: 'center', gap: t.space[2] }}>
            {camera ? (
              <Button label={tr('scanner.camera.stop')} variant="secondary" onPress={() => setCamera(false)} />
            ) : (
              <Button label={tr('scanner.camera.start')} onPress={startCamera} testID="scan-start" />
            )}
            {permission && !permission.granted && !permission.canAskAgain ? (
              <Button label={tr('scanner.camera.settings')} variant="ghost" onPress={() => void Linking.openSettings()} />
            ) : null}
          </View>
        </View>

        <View style={{ gap: t.space[2] }}>
          <TextField
            label={tr('scanner.reference')}
            value={code}
            onChangeText={setCode}
            placeholder="PASS-AB12CD34"
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => void check(code)}
            testID="scan-code"
          />
          <Button label={tr('scanner.check')} onPress={() => void check(code)} disabled={!code.trim()} full />
        </View>

        {note ? (
          <Card accessibilityRole="alert">
            <Text>{note}</Text>
          </Card>
        ) : null}

        {shown ? (
          <View style={{ borderRadius: t.radius.card, padding: t.space[4], gap: t.space[1], backgroundColor: fill }} accessibilityLiveRegion="assertive" testID="scan-result">
            <Text variant="heading" style={{ color: t.colors.onStatus }}>
              {tr(`scanner.result.${shown.result}`, { defaultValue: shown.result })}
              {shown.provisional ? ` ${tr('scanner.provisional')}` : ''}
            </Text>
            {shown.pass ? (
              <Text style={{ color: t.colors.onStatus }}>
                {[shown.pass.holderName, shown.pass.username ? `@${shown.pass.username}` : null, shown.pass.reference].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            {shown.result === 'ALREADY_CHECKED_IN' && shown.pass?.checkedInAt ? (
              <Text variant="caption" style={{ color: t.colors.onStatus }}>{tr('scanner.firstIn', { when: passWhen(shown.pass.checkedInAt, i18n.language) })}</Text>
            ) : null}
            {shown.result === 'REVIEW' && !shown.provisional && shown.pass ? (
              <View style={{ gap: t.space[2], marginTop: t.space[2] }}>
                <Text variant="caption" style={{ color: t.colors.onStatus }}>{tr('scanner.review')}</Text>
                <Button label={tr('scanner.confirmIdentity')} variant="secondary" onPress={() => shown.pass && void manual(shown.pass)} />
              </View>
            ) : null}
          </View>
        ) : null}

        {!offline ? (
          <Card style={{ gap: t.space[2] }}>
            <Text weight="semibold">{tr('scanner.find')}</Text>
            <TextField
              label={tr('scanner.findLabel')}
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              onSubmitEditing={() => void lookup()}
              testID="scan-search"
            />
            <Button label={tr('scanner.search')} variant="secondary" onPress={() => void lookup()} />
            {found.map((pass) => (
              <View key={pass.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingVertical: t.space[2], borderTopWidth: 1, borderTopColor: t.colors.border }}>
                <View style={{ flex: 1 }}>
                  <Text weight="semibold">{pass.holderName}{pass.username ? ` · @${pass.username}` : ''}</Text>
                  <Text variant="caption" tone="muted">{`${pass.reference} · ${tr(`bookings.state.${pass.status}`, { defaultValue: pass.status })}`}</Text>
                </View>
                {pass.status === 'VALID' ? <Button label={tr("scanner.checkIn")} onPress={() => void manual(pass)} full={false} /> : null}
              </View>
            ))}
          </Card>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
