import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { errorMessage, fieldErrors } from '@/core/errors';
import { sized } from '@/core/images';
import { storeFile } from '@/core/upload';
import { Button, Card, HeaderPanel, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { DayStrip, Input, Pill, Sheet, tap } from '../host/parts';
import { validTime } from '../host/form';
import { absolute } from '../impact/data';

/** Shared look for the app's Gaming Hub screens: night header tiles, gold accents, chips and sheets. */

export function Header({ title, right }: { title: string; right?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
      <BackButton />
      <Text variant="title" accessibilityRole="header" numberOfLines={1} style={{ flex: 1 }}>{title}</Text>
      {right}
    </View>
  );
}

type Q = { isError: boolean; error: unknown; data: unknown; refetch: () => Promise<unknown> };

/** Saved content shows at once; a spinner only on the very first visit. */
export function Loading({ query, children, empty }: { query: Q; children: () => ReactNode; empty?: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  if (query.data) return <>{children()}</>;
  if (query.isError)
    return (
      empty ?? (
        <Card>
          <Text>{errorMessage(query.error)}</Text>
          <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
        </Card>
      )
    );
  return <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
}

/** A gaming screen: header, offline note, pull to refresh. */
export function GamingPage({ title, testID, refresh, children, right, footer }: { title: string; testID: string; refresh?: () => Promise<unknown>; children: ReactNode; right?: ReactNode; footer?: ReactNode }) {
  const t = useTheme();
  const pull = usePullRefresh(refresh ?? (() => undefined));
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID={testID}>
      <OfflineBanner />
      <Header title={title} right={right} />
      <ScrollView
        refreshControl={refresh ? <RefreshControl {...pull} tintColor={t.colors.primary} /> : undefined}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}
      >
        {children}
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
}

/** The dark "game zone" panel used for page heroes. */
export function Hero({ children, style }: { children: ReactNode; style?: object }) {
  const t = useTheme();
  return <HeaderPanel style={[{ borderRadius: t.radius.card, padding: t.space[4], gap: t.space[2], overflow: 'hidden' }, style]}>{children}</HeaderPanel>;
}
export function HeroText({ children, variant = 'body', weight, muted, center }: { children: ReactNode; variant?: 'title' | 'heading' | 'body' | 'label' | 'caption'; weight?: 'bold' | 'semibold'; muted?: boolean; center?: boolean }) {
  return (
    <Text variant={variant} weight={weight} center={center} style={{ color: muted ? 'rgba(255,255,255,0.72)' : '#fff' }}>
      {children}
    </Text>
  );
}
export function Kicker({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <Text variant="caption" weight="bold" style={{ color: t.colors.headerAccent, letterSpacing: 1.2, textTransform: 'uppercase' }}>
      {children}
    </Text>
  );
}

/** A logo or photo in a circle; the first letters when there is none. */
export function Avatar({ uri, name, size = 44 }: { uri?: string | null; name: string; size?: number }) {
  const t = useTheme();
  const src = absolute(uri);
  if (src) return <Image source={{ uri: sized(src, size) }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" accessibilityIgnoresInvertColors />;
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: t.colors.headerAccent }}>
      <Text weight="bold" style={{ color: t.colors.headerAccent, fontSize: size * 0.36 }}>{letters}</Text>
    </View>
  );
}

export function SearchBox({ value, onChange, onSubmit, placeholder, testID }: { value: string; onChange: (v: string) => void; onSubmit?: () => void; placeholder: string; testID?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], borderRadius: 999, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[3], minHeight: 48 }}>
      <Ionicons name="search" size={18} color={t.colors.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={t.colors.textFaint}
        returnKeyType="search"
        autoCapitalize="none"
        accessibilityLabel={placeholder}
        style={{ flex: 1, color: t.colors.text, fontSize: 16, minHeight: 44 }}
        testID={testID}
      />
      {value ? (
        <Pressable onPress={() => { onChange(''); }} accessibilityRole="button" accessibilityLabel={tr('common.clear')} hitSlop={8}>
          <Ionicons name="close-circle" size={18} color={t.colors.textFaint} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Debounced copy of a value, for search-as-you-type. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** A scrolling row of pills, one selected. */
export function ChipRow<K extends string>({ items, value, onChange, label }: { items: [K, string][]; value: K; onChange: (k: K) => void; label: string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[2], paddingVertical: 2 }} accessibilityLabel={label}>
      {items.map(([k, text]) => <Pill key={k || 'all'} label={text} on={k === value} onPress={() => onChange(k)} testID={`gaming-chip-${k || 'all'}`} />)}
    </ScrollView>
  );
}

/** A filter chip that opens a sheet: shows the choice, gold when something is chosen. */
export function FilterChip({ label, value, onPress, testID }: { label: string; value?: string; onPress: () => void; testID?: string }) {
  const t = useTheme();
  const on = !!value;
  return (
    <Pressable
      onPress={() => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      testID={testID}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: on ? t.colors.highlight : t.colors.border, backgroundColor: on ? t.colors.highlight : t.colors.surface }}
    >
      <Text variant="label" weight="semibold" numberOfLines={1} style={{ color: on ? t.colors.onHighlight : t.colors.text, maxWidth: 180 }}>{value || label}</Text>
      <Ionicons name="chevron-down" size={14} color={on ? t.colors.onHighlight : t.colors.textMuted} />
    </Pressable>
  );
}

/** A sheet listing choices; tapping one picks it and closes. */
export function PickSheet({ visible, title, items, value, onPick, onClose, search }: { visible: boolean; title: string; items: { key: string; label: string; note?: string }[]; value: string; onPick: (key: string) => void; onClose: () => void; search?: string }) {
  const t = useTheme();
  const [q, setQ] = useState('');
  const shown = q ? items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())) : items;
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {search ? <SearchBox value={q} onChange={setQ} placeholder={search} /> : null}
      <View style={{ gap: t.space[2] }}>
        {shown.map((i) => {
          const on = i.key === value;
          return (
            <Pressable
              key={i.key || 'none'}
              onPress={() => { tap(); onPick(i.key); onClose(); }}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 52, paddingHorizontal: t.space[3], borderRadius: 14, borderWidth: 1.5, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.surfaceRaised : t.colors.surface }}
            >
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{i.label}</Text>
                {i.note ? <Text variant="caption" tone="muted">{i.note}</Text> : null}
              </View>
              {on ? <Ionicons name="checkmark-circle" size={22} color={t.colors.primary} /> : null}
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

/** A short message after an action. */
export function Notice({ text, tone = 'info' }: { text: string | null; tone?: 'info' | 'error' }) {
  const t = useTheme();
  if (!text) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ borderRadius: 14, padding: t.space[3], backgroundColor: tone === 'error' ? t.colors.dangerSurface : t.colors.surfaceRaised, borderWidth: 1, borderColor: tone === 'error' ? t.colors.danger : t.colors.border }}>
      <Text variant="label" style={{ color: tone === 'error' ? t.colors.danger : t.colors.text }}>{text}</Text>
    </View>
  );
}

export function Badge({ label, tone = 'plain' }: { label: string; tone?: 'plain' | 'gold' | 'live' | 'verified' }) {
  const t = useTheme();
  const bg = tone === 'gold' ? t.colors.highlight : tone === 'live' ? t.colors.success : tone === 'verified' ? t.colors.successSurface : t.colors.surfaceRaised;
  const fg = tone === 'gold' ? t.colors.onHighlight : tone === 'live' ? t.colors.onStatus : tone === 'verified' ? t.colors.success : t.colors.text;
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: bg }}>
      <Text variant="caption" weight="bold" style={{ color: fg }}>{label}</Text>
    </View>
  );
}

/** A list row with an optional chevron. */
export function ListRow({ title, verified, sub, left, right, onPress, testID }: { title: string; verified?: boolean; sub?: string | null; left?: ReactNode; right?: ReactNode; onPress?: () => void; testID?: string }) {
  const t = useTheme();
  const body = (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[3] }}>
      {left}
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="semibold" numberOfLines={2}>{title}{verified ? <Text style={{ color: t.colors.success }}> ✓</Text> : null}</Text>
        {sub ? <Text variant="caption" tone="muted" numberOfLines={2}>{sub}</Text> : null}
      </View>
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={t.colors.textMuted} /> : null}
    </Card>
  );
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} testID={testID}>{body}</Pressable> : body;
}

/** A round icon button for headers. */
export function IconButton({ icon, label, onPress, testID }: { icon: ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} hitSlop={6} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.highlight }}>
      <Ionicons name={icon} size={22} color={t.colors.onHighlight} />
    </Pressable>
  );
}

/** Step dots at the top of a step-by-step sheet. */
export function Steps({ labels, step }: { labels: string[]; step: number }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space[2], alignItems: 'center' }} accessibilityLabel={`${step}/${labels.length}: ${labels[step - 1]}`}>
      {labels.map((l, i) => {
        const on = i + 1 <= step;
        return (
          <View key={l} style={{ flex: 1, gap: 4 }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: on ? t.colors.highlight : t.colors.border }} />
            <Text variant="caption" weight={i + 1 === step ? 'bold' : undefined} tone={i + 1 === step ? 'default' : 'muted'} numberOfLines={1}>{l}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function SignInNote({ text }: { text: string }) {
  const { t: tr } = useTranslation();
  return (
    <Card>
      <Text weight="semibold">{text}</Text>
      <Text variant="caption" tone="muted">{tr('gaming.ui.oneAccount')}</Text>
      <Button label={tr('gaming.ui.signIn')} onPress={() => router.push('/(auth)' as never)} />
    </Card>
  );
}

/** Ask before something that cannot be undone. */
export function confirm(title: string, ok: string, cancel: string, destructive = false): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(title, undefined, [
      { text: cancel, style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

/** A sheet that asks for a short text (a dispute reason, a reply to the team). */
export function TextSheet({ visible, title, hint, action, onSubmit, onClose, busy }: { visible: boolean; title: string; hint?: string; action: string; onSubmit: (text: string) => void; onClose: () => void; busy?: boolean }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!visible) setText('');
  }, [visible]);
  return (
    <Sheet visible={visible} title={title} onClose={onClose} footer={<Button label={action} loading={busy} disabled={!text.trim()} onPress={() => onSubmit(text.trim())} />}>
      {hint ? <Text tone="muted">{hint}</Text> : null}
      <Input value={text} onChangeText={setText} multiline maxLength={1500} autoFocus />
    </Sheet>
  );
}

const TIMES = ['09:00', '12:00', '15:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];

/** Day tiles and time pills, plus an exact time; the phone's own time zone. */
export function WhenPicker({ day, time, onDay, onTime }: { day: string; time: string; onDay: (d: string) => void; onTime: (t: string) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [draft, setDraft] = useState(time);
  useEffect(() => setDraft(time), [time]);
  return (
    <View style={{ gap: t.space[3] }}>
      <DayStrip value={day} onPick={onDay} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {TIMES.map((x) => <Pill key={x} label={x} on={time === x} onPress={() => onTime(x)} />)}
        <Input
          value={draft}
          onChangeText={(s) => {
            const clean = s.replace(/[^0-9:]/g, '').slice(0, 5);
            const withColon = /^\d{3,4}$/.test(clean) ? `${clean.slice(0, clean.length - 2)}:${clean.slice(-2)}` : clean;
            setDraft(withColon);
            const padded = withColon.length === 4 ? `0${withColon}` : withColon;
            if (validTime(padded)) onTime(padded);
          }}
          placeholder="HH:MM"
          keyboardType="numbers-and-punctuation"
          accessibilityLabel={tr('gaming.ui.exactTime')}
          style={{ width: 96, textAlign: 'center' }}
        />
      </View>
    </View>
  );
}

export interface PickedFile {
  assetId: string;
  url: string | null;
  format: string;
  name: string;
}

/** Choose a picture from the phone, shrink it, and upload it as the given kind. */
export async function pickAndUpload(kind: 'GAMING_CARD' | 'GAMING_EVIDENCE' | 'CHAT_MEDIA', onProgress?: (f: number) => void): Promise<PickedFile | null> {
  const ImagePicker = await import('expo-image-picker');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const long = Math.max(asset.width ?? 0, asset.height ?? 0);
  const resize = long > 2048 ? ((asset.width ?? 0) >= (asset.height ?? 0) ? { width: 2048 } : { height: 2048 }) : null;
  const small = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], { compress: 0.85, format: SaveFormat.JPEG });
  const name = asset.fileName || 'screenshot.jpg';
  const stored = await storeFile(kind, { uri: small.uri, type: 'image/jpeg', name, size: asset.fileSize ?? 0 }, onProgress);
  return { assetId: stored.assetId, url: stored.url, format: stored.format, name };
}

/** An upload button that shows progress and the error, if any. */
export function UploadButton({ kind, label, onDone, testID }: { kind: 'GAMING_CARD' | 'GAMING_EVIDENCE' | 'CHAT_MEDIA'; label: string; onDone: (f: PickedFile) => void; testID?: string }) {
  const { t: tr } = useTranslation();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <View style={{ gap: 4 }}>
      <Button
        label={progress !== null ? tr('gaming.ui.uploading', { percent: Math.round(progress * 100) }) : label}
        variant="secondary"
        loading={progress !== null && progress === 0}
        disabled={progress !== null}
        testID={testID}
        onPress={async () => {
          setError(null);
          setProgress(0);
          try {
            const f = await pickAndUpload(kind, setProgress);
            if (f) onDone(f);
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setProgress(null);
          }
        }}
      />
      {error ? <Text variant="caption" tone="danger">{error}</Text> : null}
    </View>
  );
}

/** The first field problem the server named, else its message. */
export function failMessage(e: unknown): string {
  return Object.values(fieldErrors(e))[0] ?? errorMessage(e);
}

/** Runs one action at a time, keeping the outcome to show under the buttons. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  async function run<T>(fn: () => Promise<T>, done?: string | ((r: T) => string | undefined)): Promise<T | undefined> {
    setBusy(true);
    setNote(null);
    try {
      const r = await fn();
      const text = typeof done === 'function' ? done(r) : done;
      if (text) setNote({ text, tone: 'info' });
      return r;
    } catch (e) {
      setNote({ text: failMessage(e), tone: 'error' });
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, note, setNote, run };
}

export function ActionNote({ note }: { note: { text: string; tone: 'info' | 'error' } | null }) {
  return note ? <Notice text={note.text} tone={note.tone} /> : null;
}
