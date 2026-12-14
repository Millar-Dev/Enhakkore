import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Switch, View } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage, fieldErrors } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Card, Screen, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { USERNAME, changesOf, formFrom, formatDobInput, validDob, type ProfileForm } from './data';

type Check = { state: 'idle' | 'checking' | 'free' | 'taken' | 'invalid'; reason?: string | null };

/**
 * Edit profile: name, username, headline, introduction, city, date of birth
 * and whether other members can find the profile. Photo, cover, interests and per-field
 * privacy stay on the website for now (linked below).
 */
export function EditProfileScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { user, setUser } = useSession();
  const [form, setForm] = useState<ProfileForm>(() => formFrom(user));
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const patch = changesOf(user, form);
  const dirty = Object.keys(patch).length > 0;

  const set = (key: keyof ProfileForm) => (value: string | boolean) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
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

  const save = async () => {
    setProblem(null);
    setErrors({});
    if (form.name.trim().length < 2) return setErrors({ name: t('profile.nameTooShort') });
    if (form.dob.trim() && patch.dateOfBirth && !validDob(form.dob.trim())) return setErrors({ dateOfBirth: t('profile.dobInvalid') });
    if (check.state === 'invalid' || check.state === 'taken') return;
    setSaving(true);
    try {
      const next = await api.me.update(patch);
      setUser(next);
      setForm(formFrom(next));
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

  return (
    <Screen edges={['top', 'bottom']} keyboard>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">
          {t('profile.title')}
        </Text>
      </View>
      <TextField label={t('auth.name')} value={form.name} onChangeText={set('name')} maxLength={80} autoComplete="name" error={errors.name} />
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
      <TextField label={t('profile.city')} value={form.city} onChangeText={set('city')} maxLength={80} error={errors.city} />
      <TextField
        label={t('profile.dob')}
        value={form.dob}
        onChangeText={(v) => set('dob')(formatDobInput(v))}
        placeholder="2001-07-24"
        keyboardType="number-pad"
        maxLength={10}
        hint={t('profile.dobHint')}
        error={errors.dateOfBirth}
      />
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
      {problem ? <Banner message={problem} tone="danger" /> : null}
      {saved && !dirty ? <Banner message={t('profile.saved')} /> : null}
      <Button label={t('common.save')} onPress={() => void save()} loading={saving} disabled={!dirty || saving || check.state === 'checking'} />
      <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${WEBSITE_URL}/account/profile`)} accessibilityRole="link">
        <Text variant="caption" tone="muted" center style={{ textDecorationLine: 'underline' }}>
          {t('profile.moreOnWebsite')}
        </Text>
      </Pressable>
    </Screen>
  );
}
