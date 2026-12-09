import Svg, { Circle, Path } from 'react-native-svg';

/**
 * The website's six bottom-bar icons (apps/web MobileTabBar and Icon), drawn
 * from the same paths so the app and the site look the same.
 */
type P = { color: string; size?: number };
const base = (color: string, size: number, width: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: color,
  strokeWidth: width,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
});

export function CompassIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.7)}>
      <Circle cx="12" cy="12" r="9" />
      <Path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </Svg>
  );
}

export function PinIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.8)}>
      <Path d="M12 21s7-5.5 7-11a7 7 0 10-14 0c0 5.5 7 11 7 11z" />
      <Circle cx="12" cy="10" r="2.5" />
    </Svg>
  );
}

export function ChatsIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.9)}>
      <Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5Z" />
      <Path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" strokeWidth={2.6} />
    </Svg>
  );
}

export function PlaneIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.9)}>
      <Path d="M10.5 13.5 3 11l1.5-1.5 7.5 1L16.5 6a2.1 2.1 0 0 1 3 3l-4.5 4.5 1 7.5L14.5 22 12 14.5" />
    </Svg>
  );
}

export function HeartIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.8)}>
      <Path d="M12 20s-7-4.4-7-9.4A4.2 4.2 0 0112 7.6a4.2 4.2 0 017 3c0 5-7 9.4-7 9.4z" />
    </Svg>
  );
}

export function TargetIcon({ color, size = 22 }: P) {
  return (
    <Svg {...base(color, size, 1.9)}>
      <Circle cx="12" cy="12" r="9" />
      <Circle cx="12" cy="12" r="5" />
      <Circle cx="12" cy="12" r="1.2" fill={color} />
    </Svg>
  );
}
