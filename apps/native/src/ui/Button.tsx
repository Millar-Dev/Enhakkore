import { useEffect, useState } from 'react';
import { ActivityIndicator, type GestureResponderEvent, type PressableProps } from 'react-native';
import { Icon, type IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme, type Theme } from './theme';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'dangerOutline';
export type ButtonSize = 'lg' | 'md' | 'sm';
export type ButtonShape = 'rounded' | 'pill';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  /**
   * 'primary' (default): gold, the screen's main action. 'secondary': slate with an outline.
   * 'outline': a gold outline with gold words ("Get involved"). 'ghost': words only. 'danger': red, for
   * deleting and signing out. 'dangerOutline': the same, quieter, where it repeats in a list.
   */
  variant?: ButtonVariant;
  /** Height: lg 52, md 48 (default), sm 40. A small button's touch area still reaches 48. */
  size?: ButtonSize;
  /** An icon beside the label. While loading, the spinner takes its place. */
  icon?: IconName;
  /** Which side of the label the icon sits on. Default 'start'. */
  iconPosition?: 'start' | 'end';
  /** 'rounded' (default, 16-point corners) or 'pill' (fully rounded). */
  shape?: ButtonShape;
  /** Shows a spinner, takes no presses and is announced as busy. */
  loading?: boolean;
  /** Default true: as wide as its container. False: as wide as its label. */
  full?: boolean;
}

/** The colours of a button in one state. */
export interface ButtonLook {
  fill: string;
  ink: string;
  border: string;
  borderWidth: number;
}

/** A gold outline is a little heavier than a hairline, so it reads as a button and not a box. */
const OUTLINE_WIDTH = 1.5;

/** The fill, label and outline of a variant, pressed or not, available or not (all theme roles). */
export function buttonLook(t: Theme, variant: ButtonVariant, state: { pressed?: boolean; disabled?: boolean } = {}): ButtonLook {
  const c = t.colors;
  if (state.disabled) {
    // Every variant rests quietly on slate with faint words; a ghost keeps no fill.
    return variant === 'ghost'
      ? { fill: 'transparent', ink: c.textFaint, border: 'transparent', borderWidth: 1 }
      : { fill: c.surfaceRaised, ink: c.textFaint, border: c.border, borderWidth: 1 };
  }
  const pressed = !!state.pressed;
  switch (variant) {
    case 'primary':
      return { fill: pressed ? c.goldPressed : c.gold, ink: c.onGold, border: pressed ? c.goldPressed : c.gold, borderWidth: 1 };
    case 'secondary':
      return { fill: c.surfaceRaised, ink: c.text, border: c.borderControl, borderWidth: 1 };
    case 'outline':
      return { fill: pressed ? c.goldSoft : 'transparent', ink: c.highlightText, border: c.highlightText, borderWidth: OUTLINE_WIDTH };
    case 'ghost':
      return { fill: 'transparent', ink: c.text, border: 'transparent', borderWidth: 1 };
    case 'danger':
      return { fill: c.danger, ink: c.onStatus, border: c.danger, borderWidth: 1 };
    case 'dangerOutline':
      return { fill: pressed ? c.dangerSurface : 'transparent', ink: c.danger, border: c.danger, borderWidth: 1 };
  }
}

/** Height, side padding, label size and icon size of each size. */
function sizeOf(t: Theme, size: ButtonSize) {
  if (size === 'lg') return { height: 52, padding: t.space[6], text: t.type.input, icon: t.layout.icon.md };
  if (size === 'sm') return { height: 40, padding: t.space[4], text: t.type.label, icon: t.layout.icon.sm };
  return { height: t.touchTarget, padding: t.space[6], text: t.type.body, icon: 18 };
}

/**
 * The app's button. Primary is champagne gold with an obsidian label; it gives a little
 * under the finger (only dims when the phone asks for less motion) and the main and
 * danger actions tap back lightly. Disabled buttons rest on slate with faint words.
 */
export function Button({
  label,
  variant = 'primary',
  size = 'md',
  icon,
  iconPosition = 'start',
  shape = 'rounded',
  loading,
  disabled,
  full = true,
  accessibilityState,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: ButtonProps) {
  const t = useTheme();
  const inactive = !!disabled || !!loading;
  const [pressed, setPressed] = useState(false);
  // A press that turns into loading or disabled may never see its release.
  useEffect(() => {
    if (inactive) setPressed(false);
  }, [inactive]);

  // Loading keeps the button's own colours (only the spinner shows it is working).
  const look = buttonLook(t, variant, { pressed: pressed && !inactive, disabled: !!disabled && !loading });
  const box = sizeOf(t, size);
  const glyph = loading ? (
    <ActivityIndicator size="small" color={look.ink} />
  ) : icon ? (
    <Icon name={icon} size={box.icon} color={look.ink} strokeWidth={t.layout.icon.strokeActive} />
  ) : null;
  const glyphAtEnd = !!icon && iconPosition === 'end';

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ ...accessibilityState, disabled: inactive, busy: !!loading }}
      disabled={inactive}
      haptic={variant === 'primary' || variant === 'danger' || variant === 'dangerOutline' ? 'light' : false}
      hitSlop={box.height < t.touchTarget ? (t.touchTarget - box.height) / 2 : undefined}
      onPressIn={(e: GestureResponderEvent) => {
        setPressed(true);
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        setPressed(false);
        onPressOut?.(e);
      }}
      onPress={onPress}
      containerStyle={{ alignSelf: full ? 'stretch' : 'flex-start' }}
      style={{
        minHeight: box.height,
        paddingHorizontal: box.padding,
        paddingVertical: t.space[1],
        borderRadius: shape === 'pill' ? t.radius.pill : t.radius.button,
        backgroundColor: look.fill,
        borderWidth: look.borderWidth,
        borderColor: look.border,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: t.space[2],
      }}
      {...rest}
    >
      {glyphAtEnd ? null : glyph}
      <Text
        variant="label"
        weight="semibold"
        center
        style={{ color: look.ink, fontSize: box.text.size, lineHeight: box.text.lineHeight, flexShrink: 1 }}
      >
        {label}
      </Text>
      {glyphAtEnd ? glyph : null}
    </PressableScale>
  );
}
