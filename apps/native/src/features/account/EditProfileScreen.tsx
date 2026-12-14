import Ionicons from '@expo/vector-icons/Ionicons';
import { COUNTRIES, SUGGESTED_INTERESTS, type PublicUser } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Switch, View } from 'react-native';
import { api, client } from '@/core/api';
import { errorMessage, fieldErrors } from '@/core/errors';
import { sized } from '@/core/images';
import { useSession } from '@/core/session/SessionProvider';
import { uploadFile } from '@/core/upload';
import { Banner, Button, Card, Screen, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { Avatar } from '../chats/Avatar';
import { Input, Pill, Sheet, tap } from '../host/parts';
import { absolute } from '../impact/data';
import { DobCorrection } from './DobCorrection';
import { USERNAME, changesOf, extrasChanges, extrasFrom, formFrom, formatDobInput, interestChoices, toggleInterest, validDob, type ProfileExtras, type ProfileForm } from './data';

type Check = { state: 'idle' | 'checking' | 'free' | 'taken' | 'invalid'; reason?: string | null };
type Picture = 'avatarUrl' | 'coverImage';

/** Picks a photo, crops it to the shape it is shown in, makes it a light JPEG and uploads it. */
async function pickPicture(which: Picture, onProgress: (p: number) => void): Promise<string | null> {
  const ImagePicker = await import('expo-image-picker');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: which === 'avatarUrl' ? [1, 1] : [3, 1], quality: 1 });
  const asset = result.canceled ? null : result.assets?.[0];
  if (!asset) return null;
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const width = which === 'avatarUrl' ? 512 : 1500;
  const out = await manipulateAsync(asset.uri, asset.width > width ? [{ resize: { width } }] : [], { compress: 0.85, format: SaveFormat.JPEG });
  const done = await uploadFile('AVATAR', { uri: out.uri, type: 'image/jpeg', name: `${which === 'avatarUrl' ? 'avatar' : 'cover'}.jpg`, size: 0 }, onProgress);
  return done.url;
}

/**
 * Edit profile: the website's profile form in the app. Photo and cover,
 * name, username, headline, introduction, country and city, date of birth,
 * private phone, interests and whether other members can find the profile.
 * Who sees each part is on the Privacy screen.
 */
export function EditProfileScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { user, setUser } = useSession();
  const [form, setForm] = useState<ProfileForm>(() => formFrom(user));
  const [extras, setExtras] = useState<ProfileExtras>(() => extrasFrom(user));
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState<{ which: Picture; progress: number } | null>(null);
  const [sheet, setSheet] = useState<'country' | 'interests' | null>(null);
  const [countryQuery, setCountryQuery] = useState('');
  const [custom, setCustom] = useState('');
  const patch = { ...changesOf(user, form), ...extrasChanges(user, extras) };
  const dirty = Object.keys(patch).length > 0;

  const set = (key: keyof ProfileForm) => (value: string | boolean) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const setExtra = <K extends keyof ProfileExtras>(key: K, value: ProfileExtras[K]) => {
    setSaved(false);
    setExtras((f) => ({ ...f, [key]: value }));
  };

  // Username: check as the member types, the same rule and endpoint as the website.
  const wanted = form.username.trim().toLowerCase();
  useEffect(() => {
    if (!wanted || wanted === (user?.username ?? '')) return setCheck({ state: 'idle' });
    if (!USERNAME.test(wanted)) return setCheck({ state: 'invalid' });
    setCheck({ state: 'checking' });
    let live = true;
    const timer = setTimeout(() => {
      api.me
        .usernameAvailable(wanted)
        .then((r) => live && setCheck({ state: r.available ? 'free' : 'taken', reason: r.reason }))
        .catch(() => live && setCheck({ state: 'idle' }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [wanted, user?.username]);

  // City suggestions for the chosen country: its biggest towns, narrowed as the member types.
  const code = COUNTRIES.find((c) => c.name === extras.country)?.code ?? '';
  const cities = useQuery({
    queryKey: ['geo', 'cities', code],
    queryFn: () => client.get<{ items: { geonameId: number; name: string }[] }>(`/public/geo/cities?country=${code}&q=`, { token: null }).then((r) => r.items),
    enabled: !!code,
    staleTime: 86_400_000,
  });
  const cityTyped = form.city.trim().toLowerCase();
  const citySuggestions = (cities.data ?? []).filter((c) => c.name.toLowerCase() !== cityTyped && (!cityTyped || c.name.toLowerCase().startsWith(cityTyped))).slice(0, 8);
  const countryMatches = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    return COUNTRIES.filter((c) => !q || c.name.toLowerCase().includes(q)).slice(0, 60);
  }, [countryQuery]);

  const pick = async (which: Picture) => {
    setProblem(null);
    try {
      const url = await pickPicture(which, (p) => setUploading({ which, progress: p }));
      if (url) setExtra(which, url);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    setProblem(null);
    setErrors({});
    if (form.name.trim().length < 2) return setErrors({ name: t('profile.nameTooShort') });
    if (form.dob.trim() && patch.dateOfBirth && !validDob(form.dob.trim())) return setErrors({ dateOfBirth: t('profile.dobInvalid') });
    if (check.state === 'invalid' || check.state === 'taken') return;
    setSaving(true);
    try {
      const next = await client.patch<PublicUser>('/me', patch);
      const merged = { ...user, ...next } as PublicUser;
      setUser(merged);
      setForm(formFrom(merged));
      setExtras(extrasFrom(merged));
      setSaved(true);
    } catch (error) {
      setErrors(fieldErrors(error));
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const usernameHint =
    check.state === 'checking'
      ? t('profile.checking')
      : check.state === 'free'
        ? t('auth.usernameFree')
        : check.state === 'invalid'
          ? undefined
          : t('auth.usernameHint');
  const usernameError = check.state === 'invalid' ? t('profile.usernameRule') : check.state === 'taken' ? check.reason || t('auth.usernameTaken') : errors.username;
  const cover = absolute(extras.coverImage || null);
  const progress = (which: Picture) => (uploading?.which === which ? `${Math.round(uploading.progress * 100)}%` : null);

  return (
    <Screen edges={['top', 'bottom']} keyboard>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">
          {t('profile.title')}
        </Text>
      </View>

      {/* Cover with the profile picture over its edge, as on the public card. */}
      <View style={{ marginBottom: 36 }}>
        <Pressable onPress={() => void pick('coverImage')} disabled={!!uploading} accessibilityRole="button" accessibilityLabel={t('acct.profile.cover')} testID="profile-cover" style={{ height: 120, borderRadius: 20, overflow: 'hidden', backgroundColor: theme.colors.surfaceInverse, alignItems: 'center', justifyContent: 'center' }}>
          {cover ? <Image source={{ uri: sized(cover, 400) }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(7,9,15,0.55)' }}>
            {uploading?.which === 'coverImage' ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="image-outline" size={16} color="#fff" />}
            <Text variant="caption" weight="semibold" style={{ color: '#fff' }}>{progress('coverImage') ?? t(cover ? 'acct.profile.changeCover' : 'acct.profile.addCover')}</Text>
          </View>
        </Pressable>
        <Pressable onPress={() => void pick('avatarUrl')} disabled={!!uploading} accessibilityRole="button" accessibilityLabel={t('acct.profile.photo')} testID="profile-avatar" style={{ position: 'absolute', left: 16, bottom: -36, borderRadius: 48, borderWidth: 4, borderColor: theme.colors.background }}>
          <Avatar name={form.name || user?.name || ''} uri={absolute(extras.avatarUrl || null)} size={80} />
          <View style={{ position: 'absolute', right: -2, bottom: -2, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.highlight, borderWidth: 2, borderColor: theme.colors.background }}>
            {uploading?.which === 'avatarUrl' ? <ActivityIndicator color={theme.colors.onHighlight} size="small" /> : <Ionicons name="camera" size={15} color={theme.colors.onHighlight} />}
          </View>
        </Pressable>
        {extras.avatarUrl ? (
          <Pressable onPress={() => setExtra('avatarUrl', '')} accessibilityRole="button" hitSlop={8} style={{ position: 'absolute', left: 112, bottom: -30 }}>
            <Text variant="caption" tone="muted" style={{ textDecorationLine: 'underline' }}>{t('acct.profile.removePhoto')}</Text>
          </Pressable>
        ) : null}
      </View>

      <TextField label={t('auth.name')} value={form.name} onChangeText={set('name')} maxLength={80} autoComplete="name" error={errors.name} hint={t('acct.profile.nameHint')} />
      <TextField
        label={t('auth.username')}
        value={form.username}
        onChangeText={(v) => set('username')(v.replace(/\s/g, '').toLowerCase())}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={20}
        hint={usernameHint}
        error={usernameError}
      />
      <TextField label={t('profile.headline')} value={form.headline} onChangeText={set('headline')} maxLength={120} hint={t('profile.headlineHint')} error={errors.headline} />
      <TextField
        label={t('profile.bio')}
        value={form.bio}
        onChangeText={set('bio')}
        maxLength={600}
        multiline
        style={{ minHeight: 96, textAlignVertical: 'top' }}
        hint={t('profile.bioCount', { count: form.bio.length })}
        error={errors.bio}
      />

      {/* Country (a searchable sheet) then the city, with the country's towns as quick picks. */}
      <View style={{ gap: theme.space[1] }}>
        <Text variant="label" tone="muted">{t('acct.profile.country')}</Text>
        <Pressable onPress={() => { setCountryQuery(''); setSheet('country'); }} accessibilityRole="button" testID="profile-country" style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: theme.space[3], borderRadius: theme.radius.field, borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.surface }}>
          <Ionicons name="globe-outline" size={18} color={theme.colors.textMuted} />
          <Text style={{ flex: 1 }} tone={extras.country ? 'default' : 'faint'}>{extras.country || t('acct.profile.chooseCountry')}</Text>
          <Ionicons name="chevron-down" size={18} color={theme.colors.textMuted} />
        </Pressable>
      </View>
      <TextField label={t('profile.city')} value={form.city} onChangeText={set('city')} maxLength={80} error={errors.city} hint={code ? t('acct.profile.cityHint') : t('acct.profile.countryFirst')} />
      {citySuggestions.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -theme.space[2] }}>
          {citySuggestions.map((c) => (
            <Pill key={c.geonameId} label={c.name} on={false} onPress={() => set('city')(c.name)} />
          ))}
        </View>
      ) : null}

      {/* Date of birth: added once; after that it is locked and corrected only through a reviewed request. */}
      {user?.dateOfBirth ? (
        <DobCorrection saved={String(user.dateOfBirth)} />
      ) : (
        <TextField
          label={t('profile.dob')}
          value={form.dob}
          onChangeText={(v) => set('dob')(formatDobInput(v))}
          placeholder="2001-07-24"
          keyboardType="number-pad"
          maxLength={10}
          hint={`${t('profile.dobHint')} ${t('profile.dobAddOnce')}`}
          error={errors.dateOfBirth}
        />
      )}
      <TextField label={t('acct.profile.phone')} value={extras.phone} onChangeText={(v) => setExtra('phone', v)} keyboardType="phone-pad" autoComplete="tel" maxLength={40} hint={t('acct.profile.phoneHint')} error={errors.phone} />

      {/* Interests: what is chosen, and a sheet with suggestions and your own. */}
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text variant="label" style={{ flex: 1 }}>{t('acct.profile.interests')}</Text>
          <Pressable onPress={() => setSheet('interests')} accessibilityRole="button" hitSlop={8} testID="profile-interests">
            <Text variant="label" weight="bold" style={{ color: theme.colors.highlightText }}>{t(extras.interests.length ? 'acct.profile.edit' : 'acct.profile.add')}</Text>
          </Pressable>
        </View>
        {extras.interests.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {extras.interests.map((tag) => (
              <Pill key={tag} label={tag} on onPress={() => setExtra('interests', toggleInterest(extras.interests, tag))} />
            ))}
          </View>
        ) : (
          <Text variant="caption" tone="muted">{t('acct.profile.interestsEmpty')}</Text>
        )}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3] }}>
          <View style={{ flex: 1 }}>
            <Text variant="label">{t('profile.hidden')}</Text>
            <Text variant="caption" tone="muted">
              {t('profile.hiddenNote')}
            </Text>
          </View>
          <Switch value={form.hidden} onValueChange={set('hidden')} accessibilityLabel={t('profile.hidden')} />
        </View>
      </Card>
      <Pressable onPress={() => router.push('/account/privacy' as never)} accessibilityRole="button" testID="profile-privacy" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: theme.space[4], borderRadius: theme.radius.card, backgroundColor: theme.colors.surfaceRaised, borderWidth: 1, borderColor: theme.colors.border }}>
        <Ionicons name="shield-checkmark-outline" size={22} color={theme.colors.text} />
        <View style={{ flex: 1 }}>
          <Text weight="semibold">{t('me.items.privacy.label')}</Text>
          <Text variant="caption" tone="muted">{t('acct.profile.privacyBody')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.colors.textFaint} />
      </Pressable>

      {problem ? <Banner message={problem} tone="danger" /> : null}
      {saved && !dirty ? <Banner message={t('profile.saved')} /> : null}
      <Button label={t('common.save')} onPress={() => void save()} loading={saving} disabled={!dirty || saving || !!uploading || check.state === 'checking'} />
      <Button label={t('acct.profile.gaming')} variant="ghost" onPress={() => router.push('/gaming')} />

      <Sheet visible={sheet === 'country'} title={t('acct.profile.country')} onClose={() => setSheet(null)} testID="country-sheet">
        <Input value={countryQuery} onChangeText={setCountryQuery} placeholder={t('acct.profile.searchCountry')} autoCorrect={false} autoFocus accessibilityLabel={t('acct.profile.searchCountry')} />
        <View style={{ gap: 2 }}>
          {countryMatches.map((c) => {
            const on = c.name === extras.country;
            return (
              <Pressable
                key={c.code}
                onPress={() => {
                  tap();
                  if (c.name !== extras.country) {
                    setExtra('country', c.name);
                    set('city')('');
                  }
                  setSheet(null);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, borderRadius: 12, backgroundColor: on ? theme.colors.accent : 'transparent' }}
              >
                <Text style={{ flex: 1 }} weight={on ? 'bold' : 'regular'}>{c.name}</Text>
                {on ? <Ionicons name="checkmark" size={18} color={theme.colors.text} /> : null}
              </Pressable>
            );
          })}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'interests'} title={t('acct.profile.interests')} onClose={() => setSheet(null)} footer={<Button label={t('acct.profile.done')} onPress={() => setSheet(null)} />} testID="interests-sheet">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {interestChoices(SUGGESTED_INTERESTS, extras.interests).map((tag) => (
            <Pill key={tag} label={tag} on={extras.interests.includes(tag)} onPress={() => setExtra('interests', toggleInterest(extras.interests, tag))} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Input value={custom} onChangeText={setCustom} placeholder={t('acct.profile.customInterest')} maxLength={40} accessibilityLabel={t('acct.profile.customInterest')} />
          </View>
          <Button
            label={t('acct.profile.add')}
            variant="secondary"
            full={false}
            disabled={!custom.trim()}
            onPress={() => {
              const exists = extras.interests.some((x) => x.toLowerCase() === custom.trim().toLowerCase());
              if (!exists) setExtra('interests', toggleInterest(extras.interests, custom));
              setCustom('');
            }}
          />
        </View>
      </Sheet>
    </Screen>
  );
}
