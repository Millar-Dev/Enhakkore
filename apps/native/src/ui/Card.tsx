import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import { useTheme } from './theme';

export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.colors.surface,
          borderRadius: t.radius.card,
          borderWidth: 1,
          borderColor: t.colors.border,
          padding: t.space[4],
          gap: t.space[3],
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}
