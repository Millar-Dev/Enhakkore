import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
// The core encoder only: no canvas or Node code, so it runs on the phone.
import { create } from 'qrcode/lib/core/qrcode';

/** The dark modules of a QR code as one SVG path, with a quiet zone of `margin` modules. */
export function qrPath(value: string, margin = 4): { path: string; size: number } {
  const { modules } = create(value, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  let path = '';
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (modules.get(y, x)) path += `M${x + margin} ${y + margin}h1v1h-1z`;
    }
  }
  return { path, size: n + margin * 2 };
}

/** A QR code, always black on white so any scanner can read it, in light or dark mode. */
export function QrCode({ value, size, label }: { value: string; size: number; label: string }) {
  const { path, size: cells } = useMemo(() => qrPath(value), [value]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} accessible accessibilityLabel={label} testID="pass-qr">
      <Rect x={0} y={0} width={cells} height={cells} fill="#ffffff" />
      <Path d={path} fill="#000000" />
    </Svg>
  );
}
