'use client';

import Image, { type ImageProps } from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { ImageFallback } from '@/components/ds/SmartImage';
import { imageStrategy } from '@/components/ds/imageUtils';

/**
 * next/image, but safe for any link the owner pastes in the control centre:
 * images from our own site and image service are resized and converted; any
 * other address is shown as-is rather than breaking the page.
 *
 * If the photo fails (a 404, a disabled Google photo, a dead hotlink) it is
 * replaced by a quiet placeholder of the same size instead of the browser's
 * broken-image box — including failures that happen before hydration. Layout
 * is unchanged: with `fill` the placeholder fills the same box; otherwise it
 * takes the given width and height.
 *
 * The richer card image (shimmer, fade-in, category placeholder) is
 * components/ds/SmartImage.
 */
export function SmartImage(props: ImageProps) {
  const src = typeof props.src === 'string' ? props.src : '';
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement | null>(null);
  useEffect(() => setFailed(false), [src]);
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0 && img.currentSrc) setFailed(true);
  }, [src]);

  if (failed || (typeof props.src === 'string' && !props.src)) {
    if (props.fill) return <ImageFallback className={typeof props.className === 'string' ? props.className.replace(/\bobject-\S+/g, '') : undefined} />;
    return (
      <span className={`relative inline-block overflow-hidden ${props.className ?? ''}`} style={{ width: props.width as number | undefined, height: props.height as number | undefined, ...props.style }}>
        <ImageFallback />
      </span>
    );
  }

  const strategy = props.loader || props.unoptimized !== undefined || !src ? null : imageStrategy(src);
  const { onError, ...rest } = props;
  return (
    // eslint-disable-next-line jsx-a11y/alt-text
    <Image
      ref={ref}
      {...rest}
      loader={props.loader ?? strategy?.loader}
      unoptimized={props.unoptimized ?? strategy?.unoptimized}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}
