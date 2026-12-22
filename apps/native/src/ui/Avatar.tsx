import { Image } from 'expo-image';
import { useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { sized } from '@/core/images';
import { Icon } from './Icon';
import { useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

export type AvatarSize = 24 | 32 | 40 | 48 | 64 | 96;

/** Symbols in front of a word ("@kade", "(Admin)", "#run"). Letters of any script, digits and emoji are kept. */
const LEADING_SYMBOLS = /^[^0-9A-Za-z\u00C0-\uFFFF]+/;

/**
 * Capital letters for a picture-less person or group: "Amina Juma" → "AJ",
 * "@kade" → "KA", or one letter when `letters` is 1. Empty when the name has none.
 */
export function initialsOf(name: string, letters: 1 | 2 = 2): string {
  const words = (name || '')
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(LEADING_SYMBOLS, ''))
    .filter(Boolean);
  // Array.from splits by character, so a name starting with an emoji or accent stays whole.
  const first = Array.from(words[0] ?? '');
  const second = words.length > 1 ? Array.from(words[words.length - 1] ?? '') : first.slice(1);
  const picked = letters === 1 ? [first[0]] : [first[0], second[0]];
  return picked.filter(Boolean).join('').toUpperCase();
}

export interface AvatarProps {
  /** The photo (a full address or a website path). Missing or failing: the initials. */
  uri?: string | null;
  /** Whose avatar: the initials come from it. */
  name: string;
  /** Points. Default 40. */
  size?: AvatarSize;
  /** 'gold': a champagne ring with a small gap (a highlighted person or group). Default 'none'. */
  ring?: 'none' | 'gold';
  /** 'online': a small green dot. Only when the app really knows it. */
  status?: 'online';
  /**
   * The colour right behind the avatar. The online dot gets a ring of it, so it
   * looks cut out. Default the page background; pass t.colors.surface on a card.
   */
  backdrop?: string;
  /**
   * What a screen reader says, from the caller (say it when the dot shows:
   * "Amina Juma, online"). Without it the avatar is decorative, because the name
   * usually sits right beside it.
   */
  accessibilityLabel?: string;
  /** Keeps a recycled list row from flashing the previous photo; defaults to the photo address. */
  recyclingKey?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Initials size per avatar size: never below 12, one letter at 24. */
const INITIALS: Record<AvatarSize, number> = { 24: 12, 32: 13, 40: 15, 48: 18, 64: 24, 96: 34 };

/** A round photo of a person or group, or their initials on slate. */
export function Avatar({ uri, name, size = 40, ring = 'none', status, backdrop, accessibilityLabel, recyclingKey, testID, style }: AvatarProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const ringWidth = ring === 'gold' ? (size >= 40 ? 2 : 1.5) : 0;
  // The ring and an equal gap sit inside the avatar's size, so rows line up with or without one.
  const inner = size - 4 * ringWidth;
  const src = sized(uri, inner);
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!src && failed !== src;
  const initials = initialsOf(name, size <= 24 ? 1 : 2);
  const fontSize = Math.max(12, Math.round(((INITIALS[size] ?? size * 0.38) * inner) / size));
  // A quarter of the avatar, between 8 and 18 points.
  const dot = Math.min(18, Math.max(8, Math.round(size / 4)));
  const labelled = !!accessibilityLabel;

  return (
    <View
      testID={testID}
      accessible={labelled}
      accessibilityRole={labelled ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      aria-hidden={!labelled}
      style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <View
        testID={testID ? `${testID}-ring` : undefined}
        style={[
          { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' },
          ring === 'gold' ? { borderWidth: ringWidth, borderColor: t.colors.focus } : null,
        ]}
      >
        <View style={{ width: inner, height: inner, borderRadius: inner / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
          {showPhoto ? (
            <Image
              testID={testID ? `${testID}-photo` : undefined}
              source={{ uri: src }}
              recyclingKey={recyclingKey ?? src}
              cachePolicy="memory-disk"
              contentFit="cover"
              transition={reduce ? null : { duration: t.motion.duration.micro, effect: 'cross-dissolve', skipOnCacheHit: 'all' }}
              onError={() => setFailed(src)}
              accessible={false}
              alt=""
              accessibilityIgnoresInvertColors
              style={{ width: inner, height: inner }}
            />
          ) : initials ? (
            <Text
              testID={testID ? `${testID}-initials` : undefined}
              variant="label"
              weight="semibold"
              maxFontSizeMultiplier={1}
              style={{ color: t.colors.text, fontSize, lineHeight: Math.round(fontSize * 1.25) }}
            >
              {initials}
            </Text>
          ) : (
            <Icon name="user" size={Math.round(inner * 0.5)} color={t.colors.textMuted} />
          )}
        </View>
      </View>
      {status === 'online' ? (
        <View
          testID={testID ? `${testID}-online` : undefined}
          style={{ position: 'absolute', right: 0, bottom: 0, width: dot, height: dot, borderRadius: dot / 2, borderWidth: 2, borderColor: backdrop ?? t.colors.background, backgroundColor: t.colors.success }}
        />
      ) : null}
    </View>
  );
}
