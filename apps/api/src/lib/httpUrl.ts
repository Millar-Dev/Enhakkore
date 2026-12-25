import { z } from 'zod';

/**
 * A web address members or staff type in (a link, a logo, a stream). `z.string().url()`
 * also accepts `javascript:` and `data:` addresses; only http and https are kept here.
 */
export function httpUrl(max = 2000) {
  return z
    .string()
    .url()
    .max(max)
    .regex(/^https?:\/\//i, 'Enter a web address that starts with http:// or https://.');
}
