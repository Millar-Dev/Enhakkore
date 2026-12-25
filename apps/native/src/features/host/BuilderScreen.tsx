import Ionicons from '@expo/vector-icons/Ionicons';
import { ApiError } from '@enhakkore/api-client';
import { formatMoney, missingDetails, type Money } from '@enhakkore/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, AppState, Pressable, ScrollView, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { uploadFile } from '@/core/upload';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { createDraft, hostKeys, readLocalCopy, updateDraft, useCities, useHostConfig, useHostCountries, useHostDrafts, writeLocalCopy } from './data';
import {
  EMPTY,
  chooseKind,
  completion,
  decisionFor,
  draftBody,
  fieldSummary,
  firstGap,
  formFromDraft,
  paidRefusal as paidRefusalFor,
  priceMinor,
  publishBody,
  sessionPreview,
  sheetForError,
  startIso,
  type ConfigOption,
  type Form,
  type GapSheet,
  type Published,
} from './form';
import { Row, Sheet, ToggleRow, niceDate, tap } from './parts';
import { FieldSheet, GalleryStrip, HostSheet, JoinSheet, KindSheet, MoreSheet, TripSheet, WhenSheet, WhereSheet } from './sheets';

type SheetId = 'kind' | 'when' | 'where' | 'join' | 'host' | 'more' | 'trip' | 'preview' | `field:${string}`;

/** A picked photo as a small JPEG (2048 px on the long side), then uploaded. */
async function pickAndUpload(onProgress: (p: number) => void, multiple = false): Promise<string[]> {
  const ImagePicker = await import('expo-image-picker');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: multiple, selectionLimit: multiple ? 6 : 1, quality: 1 });
  if (result.canceled || !result.assets?.length) return [];
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const out: string[] = [];
  for (const asset of result.assets) {
    const long = Math.max(asset.width ?? 0, asset.height ?? 0);
    const resize = long > 2048 ? ((asset.width ?? 0) >= (asset.height ?? 0) ? { width: 2048 } : { height: 2048 }) : null;
    const small = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], { compress: 0.82, format: SaveFormat.JPEG });
    const done = await uploadFile('TRIP_IMAGE', { uri: small.uri, type: 'image/jpeg', name: 'photo.jpg', size: asset.fileSize ?? 0 }, onProgress);
    out.push(done.url);
  }
  return out;
}

/**
 * The hosting builder: one canvas for activities, events and trips, the same
 * as the website's. Every change is kept on the phone at once and saved to
 * the account a moment later, so nothing is lost when the app closes.
 */
export function BuilderScreen({ kind, draftId: startDraft, resumeLocal }: { kind?: string; draftId?: string; resumeLocal?: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const { user } = useSession();
  const config = useHostConfig();
  const drafts = useHostDrafts();
  const countries = useHostCountries();

  const [f, setF] = useState<Form>(EMPTY);
  const [draftId, setDraftId] = useState<string | null>(startDraft ?? null);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [sheet, setSheet] = useState<SheetId | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [upload, setUpload] = useState<{ target: 'cover' | 'gallery'; progress: number } | null>(null);

  const dirty = useRef(false);
  const fRef = useRef(f);
  fRef.current = f;
  const draftRef = useRef(draftId);
  draftRef.current = draftId;
  const saving = useRef<Promise<void> | null>(null);
  const descRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const titleRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const options = config.data?.options ?? [];
  const option: ConfigOption | null = useMemo(() => options.find((o) => o.key === f.optionKey) ?? null, [options, f.optionKey]);
  const isTrip = option?.destination === 'TRAVEL';
  const isEvent = option?.destination === 'EVENT';
  const country = countries.data?.find((c) => c.id === f.countryId);
  const cities = useCities(country?.slug);
  const city = cities.data?.find((c) => c.id === f.cityId);
  const zone = city?.timezone || country?.timezone || 'UTC';

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200);
  }, []);
  const set = useCallback(<K extends keyof Form>(key: K, value: Form[K]) => {
    dirty.current = true;
    setF((cur) => ({ ...cur, [key]: value }));
  }, []);
  const patch = useCallback((next: Partial<Form>) => {
    dirty.current = true;
    setF((cur) => ({ ...cur, ...next }));
  }, []);

  /* ------------------------------ Starting point ------------------------------ */
  useEffect(() => {
    if (ready || !config.data) return;
    if (startDraft) {
      const fromList = drafts.data?.find((d) => d.id === startDraft);
      const apply = (d: { id: string; updatedAt: string } & Parameters<typeof formFromDraft>[0]) => {
        const local = readLocalCopy();
        const newer = local && local.draftId === d.id && local.savedAt > new Date(d.updatedAt).getTime();
        setF(newer ? { ...EMPTY, ...local.f, acceptedRules: false } : formFromDraft(d));
        dirty.current = !!newer;
        setSaved(newer ? 'idle' : 'saved');
        setReady(true);
      };
      if (fromList) apply(fromList);
      else if (!drafts.isLoading) {
        client
          .get<Parameters<typeof formFromDraft>[0]>(`/host/builder/drafts/${encodeURIComponent(startDraft)}`)
          .then(apply)
          .catch(() => {
            say(tr('host.draftMissing'), true);
            setDraftId(null);
            setReady(true);
          });
      }
      return;
    }
    const local = resumeLocal ? readLocalCopy() : null;
    if (local?.f.optionKey) {
      setF({ ...EMPTY, ...local.f, acceptedRules: false });
      dirty.current = true;
      setReady(true);
      return;
    }
    const opt = kind ? config.data.options.find((o) => o.key === kind) : undefined;
    if (opt) {
      // Nothing is saved until the member types or changes something.
      setF(chooseKind(EMPTY, opt, config.data.options));
      dirty.current = false;
    }
    setReady(true);
  }, [ready, config.data, drafts.data, drafts.isLoading, startDraft, kind, resumeLocal, say, tr]);

  // Default country: the member's own when known.
  useEffect(() => {
    if (!ready || f.countryId || !countries.data?.length) return;
    const mine = user?.country ? countries.data.find((c) => c.name === user.country || c.code === user.country) : null;
    if (mine) setF((cur) => ({ ...cur, countryId: mine.id, currency: mine.currency || cur.currency }));
  }, [ready, countries.data, user?.country, f.countryId]);

  // The team's visibility setting for this kind keeps the join choice within it.
  useEffect(() => {
    if (!option || option.destination === 'TRAVEL') return;
    if (option.visibility === 'PRIVATE' && f.joinMode !== 'INVITE') set('joinMode', 'INVITE');
    else if (option.visibility === 'PUBLIC' && f.joinMode === 'INVITE') set('joinMode', 'OPEN');
    // Repair 5 (J-7): events register instantly; a draft saved earlier with approval moves to Anyone.
    else if (option.destination === 'EVENT' && f.joinMode === 'APPROVAL') set('joinMode', 'OPEN');
  }, [option, f.joinMode, set]);

  /* --------------------------------- Saving --------------------------------- */
  const persist = useCallback(async () => {
    if (saving.current) await saving.current;
    const cur = fRef.current;
    if (!cur.optionKey || !dirty.current) return;
    const opt = config.data?.options.find((o) => o.key === cur.optionKey);
    dirty.current = false;
    setSaved('saving');
    const body = draftBody(cur, opt?.destination ?? 'ACTIVITY');
    const job = (async () => {
      try {
        if (draftRef.current) await updateDraft(draftRef.current, body);
        else {
          const made = await createDraft(body);
          draftRef.current = made.id;
          setDraftId(made.id);
        }
        setSaved('saved');
        writeLocalCopy({ f: fRef.current, draftId: draftRef.current, savedAt: Date.now() });
        void qc.invalidateQueries({ queryKey: hostKeys.drafts });
      } catch {
        dirty.current = true;
        setSaved('error');
      }
    })();
    saving.current = job;
    await job;
    saving.current = null;
  }, [config.data, qc]);

  useEffect(() => {
    if (!ready || !f.optionKey || published) return;
    if (dirty.current) writeLocalCopy({ f, draftId, savedAt: Date.now() });
    if (!dirty.current) return;
    const timer = setTimeout(() => void persist(), 1200);
    return () => clearTimeout(timer);
  }, [f, draftId, published, persist, ready]);

  // Save when the app goes to the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') void persist();
    });
    return () => sub.remove();
  }, [persist]);

  /* ------------------------------- Live checks ------------------------------- */
  const decision = useMemo(() => decisionFor(option, config.data?.context, f), [option, config.data?.context, f]);
  const refusal = useMemo(() => paidRefusalFor(option, config.data?.context), [option, config.data?.context]);
  const parts = completion(f, option);
  const partList = (isTrip ? (['basics', 'cover', 'trip', 'where', 'join', 'details'] as const) : (['basics', 'when', 'where', 'join', 'details'] as const)).filter((p) => p !== 'details' || (option?.fields.some((x) => x.required) ?? false));
  const doneCount = partList.filter((p) => parts[p] && (p !== 'trip' || f.departures.length > 0)).length;
  const sessions = useMemo(() => sessionPreview(f), [f]);
  const missing = option ? missingDetails(option.fields, f.details) : [];

  const openGap = (sheetId: GapSheet | 'host', text: string) => {
    say(text, true);
    if (sheetId === 'basics') (f.title.trim().length < 4 ? titleRef : descRef).current?.focus();
    else if (sheetId === 'media') void pickCover();
    else setSheet(sheetId as SheetId);
  };

  const startPublish = () => {
    if (decision && !decision.allowed) return say(decision.reason, true);
    const gap = firstGap(f, option);
    if (gap) return openGap(gap.sheet, tr(`host.gaps.${gap.key}`, { field: gap.field ?? '' }));
    setErrors({});
    setSheet('preview');
  };

  const publish = async () => {
    if (busy || !option) return;
    if (!f.acceptedRules) return setErrors({ acceptedRules: tr('host.preview.tickRules') });
    setBusy(true);
    setErrors({});
    try {
      await persist();
      const result = await client.post<Published>('/host/builder/publish', publishBody(f, option, zone, draftRef.current));
      dirty.current = false;
      writeLocalCopy(null);
      setSheet(null);
      setPublished(result);
      void qc.invalidateQueries({ queryKey: hostKeys.drafts });
      void qc.invalidateQueries({ queryKey: hostKeys.mine });
      void qc.invalidateQueries({ queryKey: ['explore'] });
    } catch (caught) {
      if (caught instanceof ApiError) {
        const fields = caught.fields ?? {};
        setErrors(fields);
        const [key, message] = Object.entries(fields)[0] ?? ['', caught.message];
        const target = sheetForError(key, isTrip);
        setSheet(null);
        if (target) setTimeout(() => openGap(target, message), 350);
        else say(message || tr('host.publishFailed'), true);
      } else say(tr('host.publishOffline'), true);
    } finally {
      setBusy(false);
    }
  };

  /* --------------------------------- Photos --------------------------------- */
  async function pickCover() {
    try {
      setUpload({ target: 'cover', progress: 0 });
      const [url] = await pickAndUpload((p) => setUpload({ target: 'cover', progress: p }));
      if (url) set('coverImage', url);
    } catch (e) {
      say(errorMessage(e), true);
    } finally {
      setUpload(null);
    }
  }
  async function pickGallery() {
    try {
      setUpload({ target: 'gallery', progress: 0 });
      const urls = await pickAndUpload((p) => setUpload({ target: 'gallery', progress: p }), true);
      if (urls.length) set('gallery', [...fRef.current.gallery, ...urls].slice(0, 12));
    } catch (e) {
      say(errorMessage(e), true);
    } finally {
      setUpload(null);
    }
  }

  const leave = async () => {
    await persist();
    if (router.canGoBack()) router.back();
    else router.replace('/host' as never);
  };

  /* -------------------------------- Screens -------------------------------- */
  if (config.isError && !config.data) {
    return (
      <Shell onBack={() => router.back()} title={tr('host.title')}>
        <Card style={{ margin: t.space[4] }}>
          <Text>{tr('host.loadError')}</Text>
          <Button label={tr('common.retry')} variant="secondary" onPress={() => void config.refetch()} />
        </Card>
      </Shell>
    );
  }
  if (!config.data || !ready) {
    return (
      <Shell onBack={() => router.back()} title={tr('host.title')}>
        <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
      </Shell>
    );
  }
  if (published) return <DoneView result={published} title={f.title} />;

  if (!option) {
    return (
      <Shell onBack={() => router.back()} title={tr('host.title')}>
        <ScrollView contentContainerStyle={{ padding: t.space[4], gap: t.space[4] }}>
          <Text tone="muted">{tr('host.pickKind')}</Text>
          <KindPicker options={options} onPick={(o) => { setF(chooseKind(fRef.current, o, options)); dirty.current = true; }} />
        </ScrollView>
      </Shell>
    );
  }

  const where = f.mode === 'ONLINE' && !isTrip ? tr('host.where.online') : [f.venue || f.meetingPoint, f.cityName || city?.name, country?.name].filter(Boolean).join(', ');
  const whenText = f.startDate
    ? `${niceDate(f.startDate)} · ${f.startTime}${f.scheduleType === 'MULTI_DAY' && f.endDate ? ` → ${niceDate(f.endDate)}` : ''}${f.scheduleType === 'RECURRING' && sessions.length ? ` · ${tr('host.when.sessions', { count: sessions.length })}` : ''}${f.scheduleType === 'ONGOING' ? ` · ${tr('host.when.ongoing')}` : ''}`
    : '';
  const money = priceMinor(f);
  const joinText = [money ? formatMoney({ amount: money, currency: f.currency } as Money) : tr('host.join.free'), f.capacity ? tr('host.join.placesCount', { count: Number(f.capacity) }) : tr('host.join.noLimit'), tr(`host.join.short.${f.joinMode}`)].join(' · ');
  const hostText = f.hostType === 'INDIVIDUAL' ? user?.name ?? tr('host.hostBy.me') : f.displayName || tr(`host.hostBy.short.${f.hostType}`);
  const savedText = saved === 'saving' ? tr('host.saving') : saved === 'saved' ? tr('host.saved') : saved === 'error' ? tr('host.savedPhone') : '';
  const fieldSheet = sheet?.startsWith('field:') ? option.fields.find((x) => `field:${x.key}` === sheet) ?? null : null;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="host-builder">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton onPress={() => void leave()} />
        <Pressable onPress={() => setSheet('kind')} accessibilityRole="button" accessibilityLabel={tr('host.changeKind')} testID="host-kind-chip" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: t.colors.surfaceRaised, flexShrink: 1 }}>
          <Text>{option.icon}</Text>
          <Text weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{option.label}</Text>
          <Ionicons name="chevron-down" size={14} color={t.colors.text} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <Text variant="caption" tone={saved === 'error' ? 'danger' : 'muted'} testID="host-saved">{savedText}</Text>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 120 }}>
          {/* Cover */}
          <Pressable onPress={() => void pickCover()} accessibilityRole="button" accessibilityLabel={f.coverImage ? tr('host.changeCover') : tr('host.addCover')} testID="host-cover" style={{ marginHorizontal: t.space[4], aspectRatio: 16 / 9, borderRadius: 24, overflow: 'hidden', backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center' }}>
            {f.coverImage ? <Image source={{ uri: f.coverImage }} style={{ position: 'absolute', inset: 0 }} contentFit="cover" transition={200} accessibilityIgnoresInvertColors /> : null}
            {upload?.target === 'cover' ? (
              <View style={{ alignItems: 'center', gap: 6 }}>
                <ActivityIndicator color="#fff" />
                <Text weight="bold" style={{ color: '#fff' }}>{`${Math.round(upload.progress * 100)}%`}</Text>
              </View>
            ) : f.coverImage ? (
              <View style={{ position: 'absolute', right: 10, bottom: 10, flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, minHeight: 34, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.55)' }}>
                <Ionicons name="camera" size={14} color="#fff" />
                <Text variant="caption" weight="semibold" style={{ color: '#fff' }}>{tr('host.changeCover')}</Text>
              </View>
            ) : (
              <View style={{ alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 40 }}>{option.icon}</Text>
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 14, minHeight: 36, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)' }}>
                  <Ionicons name="image-outline" size={16} color="#fff" />
                  <Text weight="semibold" style={{ color: '#fff' }}>{isTrip ? tr('host.addCoverRequired') : tr('host.addCover')}</Text>
                </View>
              </View>
            )}
          </Pressable>

          {/* Title and description, typed in place */}
          <View style={{ paddingHorizontal: t.space[4], paddingTop: t.space[4], gap: t.space[2] }}>
            <TextInput
              ref={titleRef}
              value={f.title}
              onChangeText={(v) => set('title', v)}
              placeholder={tr('host.titlePlaceholder', { kind: option.label.toLowerCase() })}
              placeholderTextColor={t.colors.textFaint}
              maxLength={160}
              multiline
              accessibilityLabel={tr('host.titleLabel')}
              testID="host-title"
              style={{ fontFamily: t.fonts.display, fontSize: 28, lineHeight: 34, color: t.colors.text, paddingVertical: 4 }}
            />
            <TextInput
              ref={descRef}
              value={f.description}
              onChangeText={(v) => set('description', v)}
              placeholder={tr('host.descriptionPlaceholder')}
              placeholderTextColor={t.colors.textFaint}
              maxLength={8000}
              multiline
              accessibilityLabel={tr('host.descriptionLabel')}
              testID="host-description"
              style={{ fontFamily: t.fonts.body, fontSize: 16, lineHeight: 23, color: t.colors.text, minHeight: 72, textAlignVertical: 'top' }}
            />
            {errors.title || errors.description ? <Text tone="danger" variant="caption" weight="semibold">{errors.title || errors.description}</Text> : null}
          </View>

          {/* What will happen when they publish */}
          {decision ? (
            <View testID="host-decision" style={{ marginHorizontal: t.space[4], marginTop: t.space[2], flexDirection: 'row', gap: 10, padding: t.space[3], borderRadius: 16, backgroundColor: !decision.allowed ? t.colors.dangerSurface : t.colors.surfaceRaised }}>
              <Ionicons name={!decision.allowed ? 'lock-closed' : decision.review ? 'shield-checkmark-outline' : 'flash-outline'} size={18} color={!decision.allowed ? t.colors.danger : t.colors.text} />
              <Text variant="caption" style={{ flex: 1 }} tone={!decision.allowed ? 'danger' : 'default'}>
                {!decision.allowed ? decision.reason : decision.review ? decision.why ?? tr('host.reviewed') : tr('host.liveNow', { where: tr(`host.where.dest.${option.destination}`) })}
              </Text>
            </View>
          ) : null}

          {/* Rows */}
          <View style={{ marginHorizontal: t.space[4], marginTop: t.space[4], borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border }}>
            {isTrip ? (
              <Row icon="airplane-outline" label={tr('host.rows.trip')} value={f.departures.length ? f.departures.map((d) => niceDate(d.startDate)).join(' · ') : ''} done={parts.trip && f.departures.length > 0} required onPress={() => setSheet('trip')} testID="host-row-trip" />
            ) : (
              <Row icon="calendar-outline" label={tr('host.rows.when')} value={whenText} done={parts.when} required onPress={() => setSheet('when')} testID="host-row-when" />
            )}
            <Divider />
            <Row icon="location-outline" label={tr('host.rows.where')} value={where} done={parts.where} required onPress={() => setSheet('where')} testID="host-row-where" />
            <Divider />
            <Row icon="people-outline" label={tr('host.rows.join')} value={joinText} done={parts.join && (f.paid || f.capacity !== '' || f.joinMode !== 'OPEN')} onPress={() => setSheet('join')} testID="host-row-join" />
            <Divider />
            <Row icon="person-circle-outline" label={tr('host.rows.host')} value={[hostText, f.coHosts.length ? tr('host.hostBy.coHostCount', { count: f.coHosts.length }) : ''].filter(Boolean).join(' · ')} onPress={() => setSheet('host')} testID="host-row-host" />
          </View>

          {option.fields.length ? (
            <View style={{ marginHorizontal: t.space[4], marginTop: t.space[4], gap: t.space[2] }}>
              <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 0.8 }}>{tr('host.forThis', { kind: option.label })}</Text>
              <View style={{ borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border }}>
                {option.fields.map((fd, i) => (
                  <View key={fd.key}>
                    {i ? <Divider /> : null}
                    <Row icon={fd.type === 'list' ? 'list-outline' : fd.type === 'number' ? 'speedometer-outline' : fd.type === 'toggle' ? 'toggle-outline' : fd.type === 'chips' || fd.type === 'select' ? 'pricetags-outline' : 'create-outline'} label={fd.label} value={fieldSummary(fd, f.details[fd.key])} done={!!fieldSummary(fd, f.details[fd.key])} required={fd.required} onPress={() => setSheet(`field:${fd.key}`)} testID={`host-row-field-${fd.key}`} />
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <View style={{ marginHorizontal: t.space[4], marginTop: t.space[4], gap: t.space[3] }}>
            <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 0.8 }}>{tr('host.photos')}</Text>
            <GalleryStrip urls={f.gallery} busy={upload?.target === 'gallery'} onAdd={() => void pickGallery()} onRemove={(u) => set('gallery', f.gallery.filter((x) => x !== u))} />
            <View style={{ borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border }}>
              <Row icon="options-outline" label={tr('host.rows.more')} value={[f.requirements ? tr('host.more.requirements') : '', f.tags.length ? f.tags.map((x) => `#${x}`).join(' ') : '', f.chatEnabled ? tr('host.more.chatOn') : ''].filter(Boolean).join(' · ')} onPress={() => setSheet('more')} testID="host-row-more" />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Progress and the next step */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: t.space[4], paddingTop: t.space[3], paddingBottom: t.space[6], backgroundColor: t.colors.background, borderTopWidth: 1, borderTopColor: t.colors.border, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text variant="caption" weight="semibold" testID="host-progress">{tr('host.progress', { done: doneCount, total: partList.length })}</Text>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: t.colors.surfaceRaised, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round((doneCount / Math.max(1, partList.length)) * 100)}%`, height: '100%', backgroundColor: t.colors.primary }} />
          </View>
        </View>
        <Button label={tr('host.preview.button')} full={false} onPress={startPublish} testID="host-preview" />
      </View>

      {toast ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: t.space[4], right: t.space[4], bottom: 104, padding: t.space[3], borderRadius: 16, backgroundColor: toast.bad ? t.colors.danger : t.colors.surfaceInverse }} testID="host-toast">
          <Text weight="semibold" style={{ color: toast.bad ? t.colors.onStatus : t.colors.background }} accessibilityLiveRegion="polite">{toast.text}</Text>
        </View>
      ) : null}

      <KindSheet visible={sheet === 'kind'} options={options} current={f.optionKey} onClose={() => setSheet(null)} onPick={(o) => { setF(chooseKind(fRef.current, o, options)); dirty.current = true; setSheet(null); }} />
      <WhenSheet visible={sheet === 'when'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} isEvent={isEvent} zone={zone} sessions={sessions} />
      <WhereSheet visible={sheet === 'where'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} isTrip={isTrip} countries={countries.data ?? []} cities={cities.data ?? []} country={country} />
      <JoinSheet visible={sheet === 'join'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} isTrip={isTrip} option={option} paidRefusal={refusal} reviewed={!!decision?.allowed && decision.review} />
      <HostSheet visible={sheet === 'host'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} isTrip={isTrip} />
      <MoreSheet visible={sheet === 'more'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} isTrip={isTrip} />
      {isTrip ? <TripSheet visible={sheet === 'trip'} f={f} set={set} patch={patch} errors={errors} onClose={() => setSheet(null)} config={config.data} /> : null}
      <FieldSheet visible={!!fieldSheet} field={fieldSheet} value={fieldSheet ? f.details[fieldSheet.key] : undefined} missing={!!fieldSheet && missing.some((m) => m.key === fieldSheet.key)} onChange={(v) => fieldSheet && set('details', { ...fRef.current.details, [fieldSheet.key]: v })} onClose={() => setSheet(null)} />
      <PreviewSheet visible={sheet === 'preview'} f={f} option={option} where={where} whenIso={startIso(f, zone)} zone={zone} sessions={sessions.length} host={hostText} joinText={joinText} decision={decision} busy={busy} error={errors.acceptedRules} onRules={(v) => set('acceptedRules', v)} onPublish={() => void publish()} onClose={() => setSheet(null)} />
    </SafeAreaView>
  );
}

function Divider() {
  const t = useTheme();
  return <View style={{ height: 1, backgroundColor: t.colors.border, marginLeft: 64 }} />;
}

function Shell({ children, onBack, title }: { children: React.ReactNode; onBack: () => void; title: string }) {
  const t = useTheme();
  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton onPress={onBack} />
        <Text variant="heading" accessibilityRole="header">{title}</Text>
      </View>
      {children}
    </SafeAreaView>
  );
}

export function KindPicker({ options, onPick }: { options: ConfigOption[]; onPick: (o: ConfigOption) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {options.map((o) => (
        <Pressable key={o.key} onPress={() => { tap(); onPick(o); }} accessibilityRole="button" accessibilityLabel={o.label} testID={`host-kind-${o.key}`} style={({ pressed }) => ({ width: '47.5%', minHeight: 100, padding: t.space[3], borderRadius: 20, justifyContent: 'space-between', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
          <Text style={{ fontSize: 26 }}>{o.icon}</Text>
          <View>
            <Text weight="bold" numberOfLines={1}>{o.label}</Text>
            {o.blurb ? <Text variant="caption" tone="muted" numberOfLines={2}>{o.blurb}</Text> : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/* --------------------------------- Preview --------------------------------- */

function PreviewSheet({ visible, f, option, where, whenIso, zone, sessions, host, joinText, decision, busy, error, onRules, onPublish, onClose }: {
  visible: boolean; f: Form; option: ConfigOption; where: string; whenIso: string; zone: string; sessions: number; host: string; joinText: string;
  decision: ReturnType<typeof decisionFor>; busy: boolean; error?: string; onRules: (v: boolean) => void; onPublish: () => void; onClose: () => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const isTrip = option.destination === 'TRAVEL';
  let when = '';
  try {
    when = isTrip
      ? f.departures.map((d) => `${niceDate(d.startDate)} → ${niceDate(d.endDate)}`).join(' · ')
      : whenIso
        ? new Date(whenIso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: zone })
        : '';
  } catch {
    when = f.startDate;
  }
  const review = !!decision?.allowed && decision.review;
  const privateListing = f.joinMode === 'INVITE';
  return (
    <Sheet
      visible={visible}
      title={tr('host.preview.title')}
      onClose={onClose}
      testID="host-preview-sheet"
      footer={<Button label={busy ? tr('host.preview.publishing') : review ? tr('host.preview.submit') : tr('host.preview.publish')} loading={busy} onPress={onPublish} testID="host-publish" />}
    >
      <View style={{ borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
        <View style={{ aspectRatio: 16 / 9, backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center' }}>
          {f.coverImage ? <Image source={{ uri: f.coverImage }} style={{ position: 'absolute', inset: 0 }} contentFit="cover" accessibilityIgnoresInvertColors /> : <Text style={{ fontSize: 44 }}>{option.icon}</Text>}
        </View>
        <View style={{ padding: t.space[4], gap: t.space[2] }}>
          <Text variant="caption" weight="bold" style={{ color: t.colors.highlightText ?? t.colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.8 }}>{option.label}{option.adultsOnly ? ' · 18+' : ''}</Text>
          <Text variant="title">{f.title || tr('host.untitled')}</Text>
          <View style={{ gap: 6, marginTop: 4 }}>
            {when ? <Line icon="calendar-outline" text={`${when}${sessions > 1 ? ` · ${tr('host.when.sessions', { count: sessions })}` : ''}`} /> : null}
            {where ? <Line icon="location-outline" text={where} /> : null}
            <Line icon="people-outline" text={joinText} />
            <Line icon="person-circle-outline" text={tr('host.preview.hostedBy', { name: host })} />
          </View>
          <Text tone="muted" numberOfLines={6} style={{ marginTop: 6 }}>{f.description}</Text>
        </View>
      </View>

      <View style={{ gap: 6, padding: t.space[4], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
        <Text weight="semibold">{tr('host.preview.whereTitle')}</Text>
        <Text variant="caption" tone="muted" testID="host-preview-where">
          {privateListing ? tr('host.preview.private') : review ? tr('host.preview.review', { where: tr(`host.where.dest.${option.destination}`) }) : tr('host.preview.live', { where: tr(`host.where.dest.${option.destination}`) })}
        </Text>
        {review && decision?.allowed && decision.why ? <Text variant="caption" tone="muted">{decision.why}</Text> : null}
      </View>

      <ToggleRow label={tr('host.preview.rules')} hint={tr('host.preview.rulesHint')} value={f.acceptedRules} onChange={onRules} testID="host-rules" />
      {error ? <Text tone="danger" weight="semibold" variant="caption">{error}</Text> : null}
    </Sheet>
  );
}

function Line({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={16} color={t.colors.textMuted} style={{ marginTop: 2 }} />
      <Text style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

/* ---------------------------------- Done ---------------------------------- */

function DoneView({ result, title }: { result: Published; title: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const live = !result.review;
  const path = result.type === 'TRAVEL' ? `/travel/${result.slug}` : result.type === 'EVENT' ? `/events/${result.slug}` : `/activities/${result.slug}`;
  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="host-done">
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: t.space[6], gap: t.space[4] }}>
        <View style={{ alignSelf: 'center', width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: live ? t.colors.success : t.colors.surfaceRaised }}>
          <Ionicons name={live ? 'checkmark' : 'hourglass-outline'} size={40} color={live ? t.colors.onStatus : t.colors.text} />
        </View>
        <Text variant="title" center>{live ? (result.visibility === 'PRIVATE' ? tr('host.finish.private') : tr('host.finish.live')) : tr('host.finish.review')}</Text>
        <Text center weight="semibold">{title}</Text>
        <Text center tone="muted">{result.message}</Text>
        {result.why ? <Text center variant="caption" tone="muted">{result.why}</Text> : null}
        <View style={{ gap: t.space[2], marginTop: t.space[2] }}>
          {live ? <Button label={tr('host.finish.open')} onPress={() => router.replace(path as never)} testID="host-done-open" /> : null}
          <Button label={tr('host.finish.mine')} variant={live ? 'secondary' : 'primary'} onPress={() => router.replace('/host' as never)} testID="host-done-mine" />
          <Button label={tr('host.finish.explore')} variant="ghost" onPress={() => router.replace('/' as never)} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
