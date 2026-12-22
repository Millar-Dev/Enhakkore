import { corner, onPhoto } from '@enhakkore/design-tokens/redesign';
import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { sized } from '@/core/images';
import { GradientFill } from '@/ui/ImageScrim';
import { useReducedMotion } from '@/ui/motion';
import { Icon, Press, Text, type RedesignIcon } from './base';
import { GroundProvider, useColors } from './theme';

/** A photo that fades in. Missing or broken: a calm panel with the subject's icon, never a blank hole. */
export function Photo({ src, width, alt, icon = 'image', style }: { src?: string | null; width: number; alt?: string; icon?: RedesignIcon; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const less = useReducedMotion();
  const [broken, setBroken] = useState<string | null>(null);
  const none = !src || broken === src;
  return (
    <View accessible={!!alt} accessibilityRole={alt ? 'image' : undefined} accessibilityLabel={alt} style={[{ overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill }, style]}>
      {none ? <Icon name={icon} size={34} color={c.textHelper} /> : <Image source={{ uri: sized(src, width) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={less ? 0 : 240} recyclingKey={src} onError={() => setBroken(src)} />}
    </View>
  );
}

export type Tone = 'plain' | 'good' | 'warn' | 'bad' | 'info';
export function useTone(tone: Tone): { ink: string; tint: string } {
  const c = useColors();
  return { plain: { ink: c.text, tint: c.fill }, good: { ink: c.success, tint: c.successTint }, warn: { ink: c.warning, tint: c.warningTint }, bad: { ink: c.error, tint: c.errorTint }, info: { ink: c.info, tint: c.infoTint } }[tone];
}
/** A short status: "Confirmed", "3 places left". Always words, never colour alone. */
export function Tag({ tone = 'plain', icon, children }: { tone?: Tone; icon?: RedesignIcon; children: string }) {
  const { ink, tint } = useTone(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 7, backgroundColor: tint }}>
      {icon && <Icon name={icon} size={15} color={ink} />}
      <Text role="small" color={ink} style={{ fontFamily: 'MonaSans-SemiBold' }}>{children}</Text>
    </View>
  );
}

export interface CardProps {
  title: string;
  onPress: () => void;
  photo?: string | null;
  icon?: RedesignIcon;
  /** Short facts under the title: when, where, price. Leave out what is not known. */
  facts?: readonly (string | null | undefined)[];
  /** A Tag. Say the same in `status`, for screen readers. */
  tag?: ReactNode;
  status?: string;
  /** An AvatarStack. */
  people?: ReactNode;
  /** A ToggleButton for saving, or similar. It works by itself. */
  action?: ReactNode;
  /** tall: in a rail or grid. side: photo beside the words, in a list. feature: words on a large photo. */
  shape?: 'tall' | 'side' | 'feature';
  width: number;
  testID?: string;
}

/** An activity, event, community, place or trip. The whole card opens it; the buttons on it still work by themselves. */
export function Card({ title, onPress, photo, icon, facts = [], tag, status, people, action, shape = 'tall', width, testID }: CardProps) {
  const c = useColors();
  const known = facts.filter(Boolean) as string[];
  const label = [title, status, ...known].filter(Boolean).join(', ');
  const over = shape === 'feature';
  const words = (
    <View style={[{ gap: 2, alignSelf: 'stretch' }, shape === 'side' && { flex: 1 }, over && { padding: 16 }]}>
      {tag && <View style={{ marginBottom: 5 }}>{tag}</View>}
      <Text role={over ? 'screenTitle' : 'cardTitle'} color={over ? onPhoto.text : undefined}>{title}</Text>
      {known.map((f) => <Text key={f} role="supporting" color={over ? onPhoto.text : c.textSecondary}>{f}</Text>)}
      {people && <View style={{ marginTop: 6 }}>{people}</View>}
    </View>
  );
  const press = { testID, accessibilityLabel: label, onPress, shrink: 0.985 } as const;
  if (over) return (
    <View style={{ width }}>
      <Press {...press} style={{ borderRadius: corner.media, overflow: 'hidden' }}>
        <View style={{ width, minHeight: Math.min(400, width * 1.05), justifyContent: 'flex-end' }}>
          <Photo src={photo} icon={icon} width={width} style={StyleSheet.absoluteFill} />
          <GradientFill stops={[{ offset: 0, color: onPhoto.shade, opacity: 0.3 }, { offset: 0.28, color: onPhoto.shade, opacity: 0.12 }, { offset: 0.62, color: onPhoto.shade, opacity: 0.62 }, { offset: 1, color: onPhoto.shade, opacity: 0.86 }]} />
          {words}
        </View>
      </Press>
      {action && <View style={{ position: 'absolute', top: 10, right: 10 }}><View style={[StyleSheet.absoluteFill, { borderRadius: 22, backgroundColor: onPhoto.shade, opacity: 0.55 }]} />{action}</View>}
    </View>
  );
  if (shape === 'side') return (
    <View style={{ width, flexDirection: 'row', alignItems: 'center' }}>
      <Press {...press} style={{ flex: 1, borderRadius: corner.media }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 }}><Photo src={photo} icon={icon} width={104} style={{ width: 104, height: 104, borderRadius: corner.photo }} />{words}</View>
      </Press>
      {action}
    </View>
  );
  return (
    <View style={{ width }}>
      <Press {...press} style={{ borderRadius: corner.media }}>
        <View style={{ flex: 1, gap: 10 }}><Photo src={photo} icon={icon} width={width} style={{ width, height: Math.round(width * 0.75), borderRadius: corner.media }} />{words}</View>
      </Press>
      {action && <View style={{ position: 'absolute', top: 6, right: 6, borderRadius: 22, backgroundColor: c.background }}>{action}</View>}
    </View>
  );
}

/** Groups content that belongs together. Not for every block: space usually separates well enough. */
export function Surface({ children, quiet }: { children: ReactNode; quiet?: boolean }) {
  const c = useColors();
  const ground = quiet ? c.quiet : c.surface;
  return <GroundProvider value={ground}><View style={{ padding: 16, borderRadius: corner.media, backgroundColor: ground, borderWidth: quiet ? 0 : 1, borderColor: c.hairline }}>{children}</View></GroundProvider>;
}
