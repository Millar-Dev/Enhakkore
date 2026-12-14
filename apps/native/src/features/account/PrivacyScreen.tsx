import type { PrivacySwitches } from '@enhakkore/api-client';
import { PROFILE_FIELDS, type PublicUser } from '@enhakkore/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api, client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Text, useTheme } from '@/ui';
import { Segment, ToggleRow } from '../host/parts';
import { VISIBILITIES, visibilityOf, type ProfileField, type Visibility } from './records';
import { AccountPage, SectionTitle } from './ui';

/**
 * Privacy: who sees each part of the profile (Everyone, Members, Only me),
 * hiding the profile from search, and the privacy switches from Settings.
 * The same fields as the website's profile page (#privacy). Each change is
 * saved at once; phone and email are never shown to anyone.
 */
export function PrivacyScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const { user, setUser } = useSession();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const levels = visibilityOf(user);
  const switches = useQuery({ queryKey: ['settings', 'privacy'], queryFn: api.settings.privacy });

  const save = async (patch: { profileFields?: Record<string, string>; profileVisibility?: 'MEMBERS' | 'HIDDEN' }) => {
    if (!user) return;
    setProblem(null);
    setSaving(true);
    const before = user;
    // Show the choice at once; put it back if the server refuses.
    setUser({ ...user, ...patch } as PublicUser);
    try {
      const next = await client.patch<PublicUser>('/me', patch);
      setUser({ ...before, ...next });
    } catch (error) {
      setUser(before);
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const setLevel = (field: ProfileField, level: Visibility) => void save({ profileFields: { ...levels, [field]: level } });

  const toggle = useMutation({
    mutationFn: (patch: Partial<PrivacySwitches>) => api.settings.setPrivacy(patch),
    onMutate: async (patch) => {
      const prev = qc.getQueryData<PrivacySwitches>(['settings', 'privacy']);
      if (prev) qc.setQueryData(['settings', 'privacy'], { ...prev, ...patch });
      return { prev };
    },
    onError: (error, _patch, ctx) => {
      if (ctx?.prev) qc.setQueryData(['settings', 'privacy'], ctx.prev);
      setProblem(errorMessage(error));
    },
  });

  return (
    <AccountPage title={tr('me.items.privacy.label')} testID="privacy-screen" refresh={switches.refetch}>
      {problem ? <Banner tone="danger" message={problem} /> : null}
      <Text tone="muted">{tr('acct.privacy.intro', { username: user?.username || 'username' })}</Text>

      <SectionTitle>{tr('acct.privacy.whoSees')}</SectionTitle>
      <View style={{ gap: t.space[4], padding: t.space[4], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
        {PROFILE_FIELDS.map((field) => (
          <View key={field} style={{ gap: 8 }} testID={`privacy-${field}`}>
            <Text weight="semibold">{tr(`acct.privacy.field.${field}`)}</Text>
            <Segment label={tr(`acct.privacy.field.${field}`)} items={VISIBILITIES.map((v) => [v, tr(`acct.privacy.level.${v}`)] as [Visibility, string])} value={levels[field]} onChange={(v) => setLevel(field, v)} />
          </View>
        ))}
      </View>

      <View style={{ padding: t.space[4], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
        <ToggleRow label={tr('profile.hidden')} hint={tr('acct.privacy.hiddenHint')} value={user?.profileVisibility === 'HIDDEN'} onChange={(on) => void save({ profileVisibility: on ? 'HIDDEN' : 'MEMBERS' })} testID="privacy-hidden" />
      </View>

      <SectionTitle>{tr('settings.privacy')}</SectionTitle>
      <View style={{ gap: t.space[4], padding: t.space[4], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
        {(['readReceipts', 'friendLocation'] as const).map((key) => (
          <ToggleRow key={key} label={tr(`settings.${key}.label`)} hint={tr(`settings.${key}.body`)} value={!!switches.data?.[key]} onChange={(on) => toggle.mutate({ [key]: on })} testID={`privacy-switch-${key}`} />
        ))}
      </View>

      <Text variant="caption" tone="faint">{saving ? tr('acct.privacy.saving') : tr('acct.privacy.savedNote')}</Text>
      {user?.username ? <Button label={tr('acct.privacy.seeCard')} variant="secondary" onPress={() => router.push(`/members/${encodeURIComponent(user.username!)}` as never)} /> : null}
      <Button label={tr('acct.privacy.blocked')} variant="ghost" onPress={() => router.push('/account/settings')} />
    </AccountPage>
  );
}
