'use client';

import Image, { type ImageLoader, type ImageProps } from 'next/image';

/** Widths our API offers for its own uploads (`/uploads/…?w=`). */
const API_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920];

/** Asks the API for a copy close to the width the browser needs, not the 2000px original. */
const apiUploadLoader: ImageLoader = ({ src, width }) => `${src}?w=${API_WIDTHS.find((w) => w >= width) ?? API_WIDTHS[API_WIDTHS.length - 1]}`;

/** A photo uploaded to our API, served at the size it is shown. */
export function ApiImage(props: ImageProps) {
  // eslint-disable-next-line jsx-a11y/alt-text
  return <Image {...props} loader={apiUploadLoader} />;
}
