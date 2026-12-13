import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { palette } from '@enhakkore/design-tokens';
import { useSession } from '@/core/session/SessionProvider';
import { signInFailure } from '@/features/auth/signInFlow';
import { Button, OfflineBanner, Text, TextField, useTheme } from '@/ui';
import { Aurora } from '@/ui/Aurora';
import { BrandMark, Wordmark } from '@/ui/Logo';
import { useReducedMotion, useRiseIn } from '@/ui/motion';
import type { TextFieldHandle } from '@/ui/TextField';

/**
 * Three short promises that take turns, each sliding up as the last one fades —
 * with paging dots underneath where the current one stretches into a pill.
 */
function RotatingHeadline({ lines }: { lines: string[] }) {
  const t = useTheme();
  const still = useReducedMotion();
  const [index, setIndex] = useState(0);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (still || lines.length < 2) return;
    const timer = setInterval(() => {
      Animated.timing(fade, { toValue: 0, duration: 260, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => {
        setIndex((i) => (i + 1) % lines.length);
        Animated.timing(fade, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      });
    }, 3200);
    return () => clearInterval(timer);
  }, [fade, lines.length, still]);
  const line = lines[index] ?? '';
  return (
    <View style={{ gap: t.space[3] }}>
      <View style={{ minHeight: 92, justifyContent: 'flex-end' }}>
        <Animated.Text
          accessibilityRole="header"
          accessibilityLiveRegion="none"
          style={{
            fontFamily: t.fonts.display,
            fontSize: 44,
            lineHeight: 48,
            color: palette.ivory100,
            opacity: fade,
            transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
          }}
        >
          {line}
        </Animated.Text>
      </View>
      {lines.length > 1 ? (
        <View style={{ flexDirection: 'row', gap: 6 }} accessible={false}>
          {lines.map((_, i) => (
            <View
              key={i}
              style={{
                width: i === index ? 22 : 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: i === index ? palette.champagne300 : 'rgba(255,255,255,0.18)',
              }}
            />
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
    <View style={{ flex: 1, backgroundColor: palette.night950 }}>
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
              <Text style={{ color: palette.champagne300, letterSpacing: 2.4, fontSize: 12 }} weight="bold">
                {t('auth.kicker')}
              </Text>
              <RotatingHeadline lines={lines} />
              <Text tone="muted">{t('auth.welcomeBody')}</Text>
            </Animated.View>

            <Animated.View
              style={[
                {
                  backgroundColor: 'rgba(17,21,33,0.78)',
                  borderColor: 'rgba(255,255,255,0.06)',
                  borderWidth: 1,
                  borderRadius: 28,
                  padding: theme.space[5],
                  gap: theme.space[4],
                },
                cardIn,
              ]}
            >
              <TextField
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
