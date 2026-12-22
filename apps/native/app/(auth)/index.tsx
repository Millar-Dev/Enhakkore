import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from '@/core/session/SessionProvider';
import { signInFailure } from '@/features/auth/signInFlow';
import { Button, OfflineBanner, Text, TextField, useTheme } from '@/ui';
import { Aurora } from '@/ui/Aurora';
import { BrandMark, Wordmark } from '@/ui/Logo';
import { timing, useReducedMotion, useRiseIn } from '@/ui/motion';
import type { TextFieldHandle } from '@/ui/TextField';

/** How long each promise stays before the next one takes its place. */
const HEADLINE_HOLD_MS = 3200;
/** The paging dots: the current one stretches into a pill. */
const DOT = 6;
const DOT_ON = 22;

/** One paging dot under the headline. */
function Dot({ on }: { on: boolean }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const width = useSharedValue(on ? DOT_ON : DOT);
  useEffect(() => {
    width.value = reduce ? (on ? DOT_ON : DOT) : withTiming(on ? DOT_ON : DOT, timing.card);
  }, [on, reduce, width]);
  const stretch = useAnimatedStyle(() => ({ width: width.value }));
  return <Reanimated.View style={[{ height: DOT, borderRadius: DOT / 2, backgroundColor: on ? t.colors.gold : t.colors.borderControl }, stretch]} />;
}

/**
 * Three short promises, each shown once: one fades away, the next rises into
 * its place, and the last one stays. Paging dots underneath show which one it
 * is. With reduced motion the last one is there from the start.
 */
function RotatingHeadline({ lines }: { lines: string[] }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const last = Math.max(0, lines.length - 1);
  const [index, setIndex] = useState(0);
  const current = reduce ? last : Math.min(index, last);
  const shown = useSharedValue(1);
  // The next line takes over once the old one has faded away.
  const swapAt = HEADLINE_HOLD_MS + (timing.exit.duration ?? t.motion.duration.micro);
  useEffect(() => {
    if (reduce) {
      shown.value = 1;
      return;
    }
    if (index >= last) return;
    // Hold this line, fade it away, then bring the next one up into its place.
    const fade = setTimeout(() => {
      shown.value = withTiming(0, timing.exit);
    }, HEADLINE_HOLD_MS);
    const next = setTimeout(() => {
      setIndex(index + 1);
      shown.value = withTiming(1, timing.page);
    }, swapAt);
    return () => {
      clearTimeout(fade);
      clearTimeout(next);
    };
  }, [index, last, reduce, shown, swapAt]);
  const rise = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: t.space[3] * (1 - shown.value) }] }));
  return (
    <View style={{ gap: t.space[3] }}>
      <View style={{ minHeight: t.type.display.lineHeight * 2, justifyContent: 'flex-end' }}>
        <Reanimated.View style={rise}>
          <Text variant="display" accessibilityRole="header" accessibilityLiveRegion="none" testID="sign-in-headline">
            {lines[current] ?? ''}
          </Text>
        </Reanimated.View>
      </View>
      {lines.length > 1 ? (
        <View style={{ flexDirection: 'row', gap: DOT }} accessible={false}>
          {lines.map((_, i) => (
            <Dot key={i} on={i === current} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export default function SignInScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextFieldHandle>(null);
  const heroIn = useRiseIn(0);
  const cardIn = useRiseIn(3);
  const footIn = useRiseIn(5);
  const raw = t('auth.heroLines', { returnObjects: true }) as unknown;
  const lines = Array.isArray(raw) ? (raw as string[]) : [t('auth.welcomeTitle')];

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password, needsCode ? code.trim() : undefined);
    } catch (e) {
      const outcome = signInFailure(e, needsCode);
      if (outcome.kind === 'needsCode') setNeedsCode(true);
      else setError(outcome.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Aurora />
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }}>
        <OfflineBanner />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ flexGrow: 1, padding: theme.space[5], gap: theme.space[5] }}
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
              accessible
              accessibilityRole="image"
              accessibilityLabel={t('common.appName')}
            >
              <BrandMark size={30} id="signin-mark" />
              <Wordmark size={15} />
            </View>

            <Animated.View style={[{ flexGrow: 1, justifyContent: 'flex-end', gap: theme.space[3], paddingTop: theme.space[6] }, heroIn]}>
              <Text variant="micro" tone="gold" weight="bold" style={{ letterSpacing: 2.4 }}>
                {t('auth.kicker')}
              </Text>
              <RotatingHeadline lines={lines} />
              <Text tone="muted">{t('auth.welcomeBody')}</Text>
            </Animated.View>

            <Animated.View
              style={[
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: theme.radius.card,
                  padding: theme.space[5],
                  gap: theme.space[4],
                },
                cardIn,
              ]}
            >
              <TextField
                testID="sign-in-email"
                label={t('auth.email')}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="username"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
              />
              <TextField
                ref={passwordRef}
                testID="sign-in-password"
                label={t('auth.password')}
                value={password}
                onChangeText={setPassword}
                secret
                showLabel={t('auth.showPassword')}
                hideLabel={t('auth.hidePassword')}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType={needsCode ? 'next' : 'go'}
                onSubmitEditing={needsCode ? undefined : submit}
              />
              {needsCode ? (
                <View style={{ gap: theme.space[2] }}>
                  <Text variant="heading">{t('auth.twoFactorTitle')}</Text>
                  <Text tone="muted">{t('auth.twoFactorBody')}</Text>
                  <TextField
                    label={t('auth.code')}
                    testID="two-factor-code"
                    value={code}
                    onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    autoFocus
                    returnKeyType="go"
                    onSubmitEditing={submit}
                  />
                </View>
              ) : null}
              {error ? (
                <Text tone="danger" accessibilityLiveRegion="polite" testID="sign-in-error">
                  {error}
                </Text>
              ) : null}
              <Button label={t('auth.signIn')} onPress={submit} loading={busy} disabled={!email || !password || (needsCode && code.length !== 6)} />
              <Link href="/forgot" asChild>
                <Button label={t('auth.forgot')} variant="ghost" />
              </Link>
            </Animated.View>

            <Animated.View style={[{ gap: theme.space[3], alignItems: 'center' }, footIn]}>
              <Text tone="muted">{t('auth.noAccount')}</Text>
              <View style={{ alignSelf: 'stretch' }}>
                <Link href="/sign-up" asChild>
                  <Button label={t('auth.signUp')} variant="secondary" />
                </Link>
              </View>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}
