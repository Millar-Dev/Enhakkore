import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from '@/ui';

/**
 * A trip photo filling its frame or, when there is no photo or it cannot be
 * loaded, a plain panel with the destination: never a blank box and never an
 * unrelated photograph. A failed address is reported in development so the
 * file can be fixed where it is stored.
 */
export function TripCover({ uri, slug, label, accessibilityLabel }: { uri: string | null; slug: string; label?: string | null; accessibilityLabel?: string }) {
  const t = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  if (uri && failedUri !== uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: '100%', height: '100%' }}
        contentFit="cover"
        transition={150}
        accessibilityLabel={accessibilityLabel}
        testID="trip-cover"
        onError={(event) => {
          setFailedUri(uri);
          if (__DEV__) console.warn(`[travel] photo for "${slug}" did not load: ${uri}`, event.error);
        }}
      />
    );
  }
  return (
    <View testID="trip-cover-fallback" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: t.colors.surfaceRaised }}>
      <Ionicons name="image-outline" size={28} color={t.colors.textMuted} />
      {label ? <Text variant="caption" tone="muted">{label}</Text> : null}
    </View>
  );
}
