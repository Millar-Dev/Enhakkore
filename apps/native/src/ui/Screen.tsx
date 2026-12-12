import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { OfflineBanner } from './Banner';
import { useTheme } from './theme';

export interface ScreenProps {
  children: ReactNode;
  scroll?: boolean;
  /** Safe-area edges to pad; tab screens leave the bottom to the tab bar. */
  edges?: Edge[];
  keyboard?: boolean;
}

export function Screen({ children, scroll = true, edges = ['top', 'bottom'], keyboard }: ScreenProps) {
  const t = useTheme();
  const body = scroll ? (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: t.space[5], gap: t.space[4], flexGrow: 1 }}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, padding: t.space[5], gap: t.space[4] }}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      {keyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}
