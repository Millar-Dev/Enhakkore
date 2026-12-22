import { compactCount, initials, namePeople, onPhoto, summarisePeople, type Person, type Viewer } from '@enhakkore/design-tokens/redesign';
import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';
import Animated, { LinearTransition, ReduceMotion, ZoomIn } from 'react-native-reanimated';
import { sized } from '@/core/images';
import { Icon, Press, Text } from './base';
import { useColors, useGround } from './theme';

/** A person's photo, or their initials when there is none or it does not load. */
export function Avatar({ name, photo, size = 40, label, covered }: { name: string; photo?: string | null; size?: number; label?: string; covered?: boolean }) {
  const c = useColors();
  const [broken, setBroken] = useState<string | null>(null);
  const letters = initials(name);
  return (
    <View accessible={!!label} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label} aria-hidden={label ? undefined : true}
      style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill }}>
      {photo && broken !== photo ? <Image source={{ uri: sized(photo, size) }} style={{ width: size, height: size }} contentFit="cover" onError={() => setBroken(photo)} />
        : letters ? <Text allowFontScaling={false} color={c.text} role="cardTitle" style={{ fontSize: Math.max(13, size * 0.38), lineHeight: size, marginRight: covered ? size * 0.24 : 0 }}>{size < 40 ? Array.from(letters)[0] : letters}</Text>
          : <Icon name="user" size={Math.round(size * 0.55)} />}
    </View>
  );
}

export interface AvatarStackProps {
  /** Who is looking. A signed-out visitor only ever sees the count. */
  viewer: Viewer;
  /** Only people the SERVER allows this viewer to see. Leave out when the server sent just a count. */
  people?: readonly Person[];
  /** The server's count. */
  total: number;
  /** What the count means: "going", "members". */
  noun: string;
  /** Said when nobody has joined: "Be the first to join". */
  empty: string;
  words?: Parameters<typeof namePeople>[1];
  max?: number;
  size?: number;
  /** On a photo: white rings and words. */
  over?: boolean;
  /** Opens the list of people. Members only; a visitor's stack is never a button. */
  onOpen?: () => void;
  testID?: string;
}

/** "Who's going". Your own face slides in first when you join. */
export function AvatarStack({ viewer, people, total, noun, empty, words, max = 3, size = 28, over, onOpen, testID }: AvatarStackProps) {
  const c = useColors();
  const ground = useGround();
  const ring = over ? onPhoto.text : ground;
  const sum = summarisePeople({ people, total, viewer, max });
  const names = namePeople(sum, words);
  const count = `${compactCount(sum.total)} ${noun}`;
  const ink = over ? onPhoto.text : c.textSecondary;
  const inner = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {sum.faces.length > 0 && (
        <View aria-hidden style={{ flexDirection: 'row' }}>
          {sum.faces.map((p, i) => (
            <Animated.View key={p.id} entering={p.me ? ZoomIn.springify().stiffness(420).damping(30).reduceMotion(ReduceMotion.System) : undefined} layout={LinearTransition.duration(240).reduceMotion(ReduceMotion.System)}
              style={{ borderRadius: size, marginLeft: i ? -size * 0.3 : 0, zIndex: p.me ? 1 : 0, boxShadow: p.me ? `0 0 0 2px ${c.accent}, 0 0 0 4px ${ring}` : `0 0 0 2px ${ring}` }}>
              <Avatar name={p.name} photo={p.photo} size={size} covered={i < sum.faces.length - 1 || sum.more > 0} />
            </Animated.View>
          ))}
          {sum.more > 0 && (
            <View style={{ height: size, minWidth: size, paddingHorizontal: 6, borderRadius: size, marginLeft: -size * 0.3, alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill, boxShadow: `0 0 0 2px ${ring}` }}>
              <Text allowFontScaling={false} role="small">+{compactCount(sum.more)}</Text>
            </View>
          )}
        </View>
      )}
      <Text role="supporting" color={ink} style={{ flexShrink: 1 }}>
        {sum.total === 0 ? empty : <><Text role="supporting" color={over ? ink : c.text} style={{ fontFamily: 'MonaSans-SemiBold' }}>{compactCount(sum.total)}</Text> {noun}</>}
      </Text>
    </View>
  );
  const label = sum.total === 0 ? empty : names ? `${count}: ${names}` : count;
  return onOpen && viewer === 'member' && sum.total > 0
    ? <Press testID={testID} shrink={1} accessibilityLabel={label} onPress={onOpen} style={{ minHeight: 44, alignSelf: 'flex-start', borderRadius: 22 }}>{inner}</Press>
    : <View testID={testID} accessible accessibilityLabel={label} style={{ alignSelf: 'flex-start' }}>{inner}</View>;
}
