import { COUNTRIES } from '@enhakkore/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { router } from 'expo-router';
import { client } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, Pills } from '../host/parts';
import { FilterChip, GamingPage, Hero, HeroText, Kicker, Notice, PickSheet, SignInNote, failMessage } from '../gaming/ui';
import { SUGGEST_SECTIONS, initialSuggest, suggestBody, suggestProblems, type SuggestForm } from './logic';

/** Ask the team for a community that does not exist yet (any section, Gaming included). */
export function SuggestScreen({ section, scope, interest }: { section?: string; scope?: string; interest?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const [form, setForm] = useState<SuggestForm>(() => initialSuggest(section, scope, interest));
  const [where, setWhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState<{ text: string; exists: boolean } | null>(null);
  const gaming = form.section === 'GAMING';
  const problems = suggestProblems(form);
  const set = (patch: Partial<SuggestForm>) => setForm((f) => ({ ...f, ...patch }));
  const countryLabel = form.countryCode === 'WORLD' ? tr('suggest.worldwide') : COUNTRIES.find((c) => c.code === form.countryCode)?.name ?? form.countryCode;

  async function send() {
    setTried(true);
    if (problems.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await client.post<{ message: string }>('/community/xp/suggestions', suggestBody(form));
      setDone(r.message || tr('suggest.sent'));
    } catch (e) {
      setError({ text: failMessage(e), exists: (e as { code?: string }).code === 'community_exists' });
    } finally {
      setBusy(false);
    }
  }

  const findExisting = () => router.push((gaming ? `/gaming/communities?q=${encodeURIComponent(form.name.trim())}` : '/experiences') as never);

  return (
    <GamingPage title={tr('suggest.title')} testID="suggest">
      <Hero>
        <Kicker>{tr('suggest.kicker')}</Kicker>
        <HeroText variant="heading" weight="bold">{tr('suggest.heading')}</HeroText>
        <HeroText muted>{tr('suggest.intro')}</HeroText>
      </Hero>
      {status === 'signedOut' ? (
        <SignInNote text={tr('suggest.signIn')} />
      ) : done ? (
        <Card style={{ gap: t.space[3] }} testID="suggest-done">
          <Text variant="heading" weight="bold">{tr('suggest.thanks')}</Text>
          <Text>{done}</Text>
          <Button label={tr('suggest.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/' as never))} testID="suggest-back" />
        </Card>
      ) : (
        <View style={{ gap: t.space[4] }}>
          <Field label={tr('suggest.section')}>
            <Pills items={SUGGEST_SECTIONS.map((s) => [s.key, tr(`suggest.sections.${s.key}`, { defaultValue: s.label })] as [string, string])} value={form.section} onChange={(k) => set({ section: k, countryCode: k === 'GAMING' ? 'WORLD' : form.countryCode })} testPrefix="suggest-section" />
          </Field>
          <Field label={gaming ? tr('suggest.game') : tr('suggest.interest')} error={tried && problems.includes('interest') ? tr('suggest.tooShort', { count: 2 }) : undefined}>
            <Input value={form.interest} onChangeText={(v) => set({ interest: v })} maxLength={80} placeholder={gaming ? tr('suggest.gameHint') : tr('suggest.interestHint')} testID="suggest-interest" />
          </Field>
          <Field label={tr('suggest.name')} error={tried && problems.includes('name') ? tr('suggest.tooShort', { count: 3 }) : undefined}>
            <Input value={form.name} onChangeText={(v) => set({ name: v })} maxLength={100} placeholder={gaming ? tr('suggest.nameHintGaming') : tr('suggest.nameHint')} testID="suggest-name" />
          </Field>
          <Field label={tr('suggest.where')}>
            <View style={{ flexDirection: 'row' }}>
              <FilterChip label={tr('suggest.where')} value={countryLabel} onPress={() => setWhere(true)} testID="suggest-where" />
            </View>
          </Field>
          <Field label={tr('suggest.reason')} error={tried && problems.includes('reason') ? tr('suggest.tooShort', { count: 10 }) : undefined}>
            <Input multiline value={form.reason} onChangeText={(v) => set({ reason: v })} maxLength={1000} placeholder={tr('suggest.reasonHint')} testID="suggest-reason" />
          </Field>
          <Field label={tr('suggest.details')}>
            <Input multiline value={form.details} onChangeText={(v) => set({ details: v })} maxLength={2000} testID="suggest-details" />
          </Field>
          {error ? (
            <View style={{ gap: t.space[2] }}>
              <Notice text={error.text} tone="error" />
              {error.exists ? <Button variant="secondary" label={tr('suggest.findIt')} onPress={findExisting} testID="suggest-find" /> : null}
            </View>
          ) : null}
          <Button label={busy ? tr('suggest.sending') : tr('suggest.send')} onPress={send} disabled={busy || status !== 'signedIn'} testID="suggest-send" />
          <Text variant="caption" tone="muted">{tr('suggest.review')}</Text>
        </View>
      )}
      <PickSheet
        visible={where}
        title={tr('suggest.where')}
        search={tr('suggest.searchCountry')}
        value={form.countryCode}
        items={[{ key: 'WORLD', label: tr('suggest.worldwide') }, ...COUNTRIES.map((c) => ({ key: c.code, label: c.name }))]}
        onPick={(k) => {
          set({ countryCode: k });
          setWhere(false);
        }}
        onClose={() => setWhere(false)}
      />
    </GamingPage>
  );
}
