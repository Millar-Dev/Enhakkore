import { forwardRef, useCallback, useRef, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Icon } from './Icon';
import { timing, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { useTheme } from './theme';

export type SearchFieldHandle = ComponentRef<typeof TextInput>;

export interface SearchFieldProps extends Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder' | 'style'> {
  value: string;
  onChangeText: (text: string) => void;
  /** Shown while empty, and the field's name for screen readers unless accessibilityLabel is given. */
  placeholder: string;
  /** The keyboard's search key. Gets the current text. */
  onSubmit?: (text: string) => void;
  /** After the clear button has emptied the field (it calls onChangeText('') first): reset results here. */
  onClear?: () => void;
  /** The clear button's name for screen readers. Default "Clear" in the member's language (common.clear). */
  clearLabel?: string;
  /** At the end of the field, after the clear button: an IconButton (size 'sm'), such as filters. */
  trailing?: ReactNode;
  /** 'pill' (default, fully rounded) or 'rounded' (16-point corners). */
  shape?: 'pill' | 'rounded';
  /** On the text input, so tests keep finding it (explore-search, clubs-search). The clear button gets `${testID}-clear`. */
  testID?: string;
  /** Where the field sits (margins, flex in a row). */
  style?: StyleProp<ViewStyle>;
}

/** The focus ring's width; the resting outline is 1. */
const FOCUS_RING = 1.5;
/** The clear button's circle; hitSlop brings its touch area to 48. */
const CLEAR = 36;

/**
 * The search box: a midnight field with a mist search glyph, text at 16 points
 * (so mobile browsers do not zoom in), a labelled clear button while there is
 * text, and a gold ring that fades in on focus. The ref is the TextInput.
 */
export const SearchField = forwardRef<SearchFieldHandle, SearchFieldProps>(function SearchField(
  { value, onChangeText, placeholder, onSubmit, onClear, clearLabel, trailing, shape = 'pill', testID, style, onFocus, onBlur, onSubmitEditing, ...rest },
  ref,
) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const reduce = useReducedMotion();
  const input = useRef<SearchFieldHandle | null>(null);
  const ring = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value }));

  const attach = useCallback(
    (node: SearchFieldHandle | null) => {
      input.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  // The ring fades over 150 ms; with reduced motion it simply appears.
  const showRing = (on: boolean) => {
    ring.value = reduce ? (on ? 1 : 0) : withTiming(on ? 1 : 0, timing.micro);
  };

  const radius = shape === 'pill' ? t.radius.pill : t.radius.field;
  const start = shape === 'pill' ? t.space[4] : t.space[3];
  const glyph = t.layout.icon.md;
  const hasEnd = !!value || !!trailing;
  const slop = (t.touchTarget - CLEAR) / 2;

  return (
    <View
      style={[
        {
          minHeight: t.touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.space[1],
          paddingRight: hasEnd ? t.space[1] : 0,
          borderRadius: radius,
          borderWidth: 1,
          borderColor: t.colors.borderControl,
          backgroundColor: t.colors.surfaceField,
        },
        style,
      ]}
    >
      <TextInput
        ref={attach}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={t.colors.textFaint}
        selectionColor={t.colors.gold}
        cursorColor={t.colors.gold}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="never"
        underlineColorAndroid="transparent"
        maxFontSizeMultiplier={1.6}
        accessibilityLabel={placeholder}
        testID={testID}
        {...rest}
        onFocus={(e) => {
          showRing(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          showRing(false);
          onBlur?.(e);
        }}
        onSubmitEditing={(e) => {
          onSubmit?.(value);
          onSubmitEditing?.(e);
        }}
        style={{
          flex: 1,
          // On the web an <input> will not shrink below about 20 characters; 0 keeps the
          // clear button and a trailing control inside the field on narrow phones.
          minWidth: 0,
          alignSelf: 'stretch',
          paddingVertical: 0,
          // Room for the glyph drawn over this padding: a tap on the glyph still lands in the field.
          paddingLeft: start + glyph + t.space[2],
          paddingRight: hasEnd ? 0 : start,
          color: t.colors.text,
          fontFamily: t.fonts.body,
          fontSize: t.type.input.size,
          // The gold ring is the focus mark; no second browser outline on the web. A width of 0
          // alone is not enough: Chrome still draws its "auto" focus ring, so the style is set too.
          outlineWidth: 0,
          outlineStyle: 'solid',
        }}
      />
      <View style={{ position: 'absolute', left: start, top: 0, bottom: 0, justifyContent: 'center', pointerEvents: 'none' }}>
        <Icon name="search" size={glyph} color={t.colors.textMuted} />
      </View>
      {value ? (
        <PressableScale
          testID={testID ? `${testID}-clear` : undefined}
          accessibilityLabel={clearLabel ?? tr('common.clear')}
          hitSlop={slop}
          scaleTo={t.motion.scale.tab}
          onPress={() => {
            onChangeText('');
            onClear?.();
            input.current?.focus();
          }}
          style={{ width: CLEAR, height: CLEAR, borderRadius: CLEAR / 2, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="circle-x" size={glyph} color={t.colors.textMuted} />
        </PressableScale>
      ) : null}
      {trailing}
      {/* Drawn over the 1-point outline (hence -1): 1.5 points of gold while the field has focus. */}
      <Animated.View
        aria-hidden
        testID={testID ? `${testID}-focus` : undefined}
        style={[
          { position: 'absolute', top: -1, left: -1, right: -1, bottom: -1, borderRadius: radius, borderWidth: FOCUS_RING, borderColor: t.colors.gold, pointerEvents: 'none' },
          ringStyle,
        ]}
      />
    </View>
  );
});
