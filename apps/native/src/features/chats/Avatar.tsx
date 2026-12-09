import { Image } from 'expo-image';
import { View } from 'react-native';
import { Text, useTheme } from '@/ui';
import { initialsOf } from './format';

export function Avatar({ name, uri, size = 48 }: { name: string; uri: string | null; size?: number }) {
  const t = useTheme();
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.surfaceRaised }} contentFit="cover" accessibilityIgnoresInvertColors />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.header, borderWidth: t.name === 'dark' ? 1 : 0, borderColor: t.colors.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
      <Text weight="bold" style={{ color: t.colors.highlight, fontSize: size * 0.36 }}>
        {initialsOf(name)}
      </Text>
    </View>
  );
}
