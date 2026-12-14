import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Button, Text, useTheme } from '@/ui';
import { ChoiceChips, Note, Sheet } from '../happenings/kit';
import { inviteToken, joinPrivate } from './data';

/**
 * Joining a private community or group in the app, as on the website: with
 * the group password, or with an invitation link a member shared (pasted
 * whole, or the code from it). The server checks both.
 */
export function PrivateJoinSheet({ visible, slug, name, initialInvite, onClose, onJoined }: { visible: boolean; slug: string; name: string; initialInvite?: string | null; onClose: () => void; onJoined: (r: { joined: boolean; message?: string; chatId?: string | null }) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [mode, setMode] = useState<'password' | 'invite'>(initialInvite ? 'invite' : 'password');
  const [value, setValue] = useState(initialInvite ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (visible) setProblem(null);
  }, [visible]);

  const submit = async () => {
    const invite = mode === 'invite' ? inviteToken(value) : null;
    if (mode === 'invite' && !invite) return setProblem(tr('listing.private.badInvite'));
    if (mode === 'password' && !value) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await joinPrivate(slug, invite ? { invite } : { password: value });
      setValue('');
      onJoined(r);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      title={tr('listing.private.title')}
      subtitle={name}
      onClose={onClose}
      testID="private-join-sheet"
      footer={<Button label={tr(mode === 'invite' ? 'listing.private.joinInvite' : 'listing.private.joinPassword')} onPress={() => void submit()} loading={busy} disabled={!value.trim()} testID="private-join-submit" />}
    >
      <Text tone="muted">{tr('listing.private.body')}</Text>
      <ChoiceChips
        value={mode}
        options={[['password', `🔑 ${tr('listing.private.password')}`], ['invite', `🔗 ${tr('listing.private.invite')}`]]}
        onPick={(m) => {
          setMode(m);
          setValue('');
          setProblem(null);
        }}
      />
      <TextInput
        value={value}
        onChangeText={setValue}
        secureTextEntry={mode === 'password'}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        maxLength={mode === 'password' ? 100 : 400}
        placeholder={tr(mode === 'password' ? 'listing.private.passwordPlaceholder' : 'listing.private.invitePlaceholder')}
        placeholderTextColor={t.colors.textFaint}
        accessibilityLabel={tr(mode === 'password' ? 'listing.private.password' : 'listing.private.invite')}
        onSubmitEditing={() => void submit()}
        style={{ minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: t.colors.borderStrong, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4], color: t.colors.text, fontSize: 16 }}
      />
      {problem ? <Note tone="danger">{problem}</Note> : null}
    </Sheet>
  );
}
