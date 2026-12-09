import { LEGAL_VERSION } from '@enhakkore/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { openLink } from '@/core/links';
import { Button, Card, Screen, Text, useTheme } from '@/ui';
import { tripWhatsApp, useSite } from '../travel/data';
import { legalGroups, legalPage } from './data';

/**
 * The Policy Centre, as on the website: the documents the owner writes and
 * edits in the control centre (Settings → Legal & policies), read from the
 * same site settings. Until a lawyer has reviewed them each page says it is a
 * draft. The documents are in English, as on the website.
 */

function Header({ title, fallback }: { title: string; fallback: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback as never))} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
        <Ionicons name="chevron-back" size={26} color={t.colors.text} />
      </Pressable>
      <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
    </View>
  );
}

export function LegalIndexScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Screen>
      <Header title={tr('legal.title')} fallback="/" />
      <Text tone="muted">{tr('legal.intro')}</Text>
      {legalGroups().map((g) => (
        <View key={g.group} style={{ gap: t.space[2] }}>
          <Text variant="label" tone="muted" accessibilityRole="header">{g.group}</Text>
          <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
            {g.pages.map((p, i) => (
              <Pressable
                key={p.key}
                onPress={() => router.push(`/legal/${p.key}`)}
                accessibilityRole="link"
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: t.space[4], gap: t.space[2], borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border, opacity: pressed ? 0.7 : 1 })}
              >
                <Text style={{ flex: 1 }}>{p.title}</Text>
                <Ionicons name="chevron-forward" size={18} color={t.colors.textMuted} />
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </Screen>
  );
}

export function LegalDocScreen({ doc }: { doc: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const site = useSite();
  const page = legalPage(doc);
  const legal = (site.data?.settings as { legal?: Record<string, unknown> } | undefined)?.legal;
  const text = page && typeof legal?.[page.key] === 'string' ? (legal[page.key] as string) : null;
  const wa = tripWhatsApp(site.data, null, 'general');

  return (
    <Screen>
      <Header title={page?.title ?? tr('legal.title')} fallback="/legal" />
      {!page ? (
        <Text>{tr('legal.notFound')}</Text>
      ) : site.isPending ? (
        <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
      ) : (
        <>
          <Text variant="caption" tone="muted">{tr('legal.version', { version: LEGAL_VERSION, group: page.group })}</Text>
          {legal && legal.reviewed !== true ? (
            <View style={{ borderRadius: 12, padding: t.space[3], gap: 4, backgroundColor: 'rgba(217,180,106,0.16)' }}>
              <Text weight="bold">{tr('legal.draftTitle')}</Text>
              <Text variant="caption">{tr('legal.draftBody')}</Text>
              {wa ? <Button label={tr('legal.ask')} variant="ghost" onPress={() => void openLink(wa, router)} /> : null}
            </View>
          ) : null}
          {text ? (
            text
              .split(/\n{2,}/)
              .map((para) => para.trim())
              .filter(Boolean)
              .map((para, i) => <Text key={i} style={{ lineHeight: 23 }} selectable>{para}</Text>)
          ) : site.isError ? (
            <Card>
              <Text>{tr('legal.error')}</Text>
              <Button label={tr('common.retry')} variant="secondary" onPress={() => void site.refetch()} />
            </Card>
          ) : (
            <Text tone="muted">{tr('legal.empty')}</Text>
          )}
        </>
      )}
    </Screen>
  );
}
