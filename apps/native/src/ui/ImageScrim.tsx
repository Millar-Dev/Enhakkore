import { useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from './theme';

/** One colour stop: where it sits (0 at the start, 1 at the end), a theme colour, and how much of it shows. */
export interface GradientStop {
  offset: number;
  color: string;
  /** 0 to 1, on top of the colour's own alpha. Default 1. */
  opacity?: number;
}

const RGBA = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i;
const HEX_ALPHA = /^#([0-9a-f]{6})([0-9a-f]{2})$/i;

/**
 * A colour as an opaque colour plus its alpha. Gradient stops on Android and iOS
 * drop a colour's own alpha (only the stop opacity counts), while browsers
 * multiply the two, so every stop gets the opaque colour and the alpha as its
 * opacity: the same veil on every platform.
 */
export function splitAlpha(color: string): { color: string; alpha: number } {
  const rgba = RGBA.exec(color.trim());
  if (rgba) return { color: `rgb(${rgba[1]},${rgba[2]},${rgba[3]})`, alpha: rgba[4] === undefined ? 1 : Math.min(1, Number(rgba[4])) };
  const hex = HEX_ALPHA.exec(color.trim());
  if (hex) return { color: `#${hex[1]}`, alpha: parseInt(hex[2]!, 16) / 255 };
  return { color, alpha: 1 };
}

export interface GradientFillProps {
  stops: GradientStop[];
  /** 'down' (top to bottom, the default) or 'diagonal' (top left to bottom right). */
  direction?: 'down' | 'diagonal';
  /** Default: fills its parent. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A gradient filling its box. Decorative: screen readers skip it and touches go through it. */
export function GradientFill({ stops, direction = 'down', style, testID }: GradientFillProps) {
  // One id per drawing: on the web every gradient lives in the same page.
  const id = `gradient${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  return (
    <View testID={testID} aria-hidden style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }, style]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2={direction === 'diagonal' ? '1' : '0'} y2="1">
            {stops.map((stop, i) => {
              const { color, alpha } = splitAlpha(stop.color);
              return <Stop key={i} offset={stop.offset} stopColor={color} stopOpacity={alpha * (stop.opacity ?? 1)} />;
            })}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

export interface ImageScrimProps {
  /**
   * 'bottom' (default): the photo stays clear at the top and darkens to the full
   * scrim towards the bottom. 'full': the whole photo is dimmed (the soft scrim
   * at the top), darkening to the full scrim the same way.
   */
  variant?: 'bottom' | 'full';
  /**
   * The share of the height, measured from the bottom, under the full scrim
   * (0 to 1, default 0.5). Text over the photo goes in this part: it reads there
   * even over a white photo. 1 veils the whole photo evenly; 0 is a pure fade
   * that reaches the full scrim at the bottom edge.
   */
  solid?: number;
  /** Default: fills its parent. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Where the fade sits inside the part above the solid scrim, and how dark it is there (an ease-in curve). */
const FADE: ReadonlyArray<readonly [at: number, opacity: number]> = [
  [0, 0],
  [0.45, 0.18],
  [0.75, 0.55],
];

/** The gradient stops of a scrim, top to bottom, from the theme's two scrim colours. */
export function scrimStops(colors: { scrim: string; scrimSoft: string }, variant: 'bottom' | 'full' = 'bottom', solid = 0.5): GradientStop[] {
  const top = 1 - Math.min(1, Math.max(0, Number.isFinite(solid) ? solid : 0.5));
  if (variant === 'full') {
    return [
      { offset: 0, color: colors.scrimSoft },
      { offset: top, color: colors.scrim },
      { offset: 1, color: colors.scrim },
    ];
  }
  return [
    ...FADE.map(([at, opacity]) => ({ offset: at * top, color: colors.scrim, opacity })),
    { offset: top, color: colors.scrim },
    { offset: 1, color: colors.scrim },
  ];
}

/** A dark veil over a photo so the text on it reads, drawn from the theme's scrim colours. */
export function ImageScrim({ variant = 'bottom', solid = 0.5, style, testID }: ImageScrimProps) {
  const t = useTheme();
  return <GradientFill stops={scrimStops(t.colors, variant, solid)} style={style} testID={testID} />;
}
