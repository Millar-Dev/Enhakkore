import type { ReactNode } from 'react';
import { SmartImage } from '@/components/ds/SmartImage';
import type { ImageCategory } from '@/components/ds/imageUtils';
import { cx } from '@/components/ui';

/**
 * Building blocks shared by the trip and impact detail pages.
 */

/** Label-over-value facts, only those with a value. Grouped by hairlines, not boxes. */
export function FactList({ items, columns = 2 }: { items: { label: string; value: ReactNode | null | undefined; icon?: ReactNode }[]; columns?: 2 | 3 }) {
  const shown = items.filter((item) => item.value !== null && item.value !== undefined && item.value !== '');
  if (shown.length === 0) return null;
  return (
    <dl className={cx('grid gap-x-8 border-t border-ds-line sm:grid-cols-2', columns === 3 && 'lg:grid-cols-3')}>
      {shown.map((item) => (
        <div key={item.label} className="flex gap-3 border-b border-ds-line py-3.5">
          {item.icon && <span className="mt-0.5 text-ds-ink-muted" aria-hidden>{item.icon}</span>}
          <div className="min-w-0">
            <dt className="text-[0.75rem] font-semibold text-ds-ink-muted">{item.label}</dt>
            <dd className="mt-0.5 text-[0.9375rem] leading-snug text-ds-ink [overflow-wrap:anywhere]">{item.value}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

/** Paragraphs from plain text (blank lines separate paragraphs). */
export function Paragraphs({ text, className }: { text?: string | null; className?: string }) {
  if (!text?.trim()) return null;
  return (
    <div className={cx('space-y-4 text-[1rem] leading-[1.7] text-ds-ink', className)}>
      {text.split(/\n{2,}/).map((block, index) => <p key={index} className="whitespace-pre-line">{block.trim()}</p>)}
    </div>
  );
}

export interface GalleryImage { src: string; alt?: string; credit?: string | null; licence?: string | null; source?: string | null }

function Credit({ image }: { image: GalleryImage }) {
  if (!image.credit) return null;
  return (
    <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-1.5 pt-6 text-[0.625rem] text-white/90">
      {image.source ? (
        <a href={image.source} target="_blank" rel="noreferrer noopener" className="underline-offset-2 hover:underline">
          © {image.credit}{image.licence ? ` · ${image.licence}` : ''}
        </a>
      ) : <>© {image.credit}{image.licence ? ` · ${image.licence}` : ''}</>}
    </figcaption>
  );
}

/**
 * A photo gallery: a swipeable strip on phones, an editorial mosaic from
 * tablets up. Credits and licences stay on each photo.
 */
export function PhotoGallery({ images, alt = '', category = 'travel' }: { images: GalleryImage[]; alt?: string; category?: ImageCategory }) {
  if (images.length === 0) return null;
  return (
    <>
      <ul aria-label="Photos" className="no-scrollbar -mx-[var(--ds-gutter)] flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-[var(--ds-gutter)] md:hidden">
        {images.map((image, index) => (
          <li key={`${image.src}-${index}`} className="w-[82%] shrink-0 snap-start">
            <figure className="relative aspect-[4/3] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
              <SmartImage src={image.src} alt={image.alt ?? alt} category={category} sizes="82vw" />
              <Credit image={image} />
            </figure>
          </li>
        ))}
      </ul>
      <ul aria-label="Photos" className="hidden grid-flow-dense grid-cols-3 gap-2.5 md:grid">
        {images.map((image, index) => (
          <li key={`${image.src}-${index}`} className={cx(index % 7 === 0 && images.length > 2 ? 'col-span-2 row-span-2' : '')}>
            <figure className="relative h-full min-h-[10rem] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
              <div className={cx('relative h-full', index % 7 === 0 && images.length > 2 ? 'aspect-auto' : 'aspect-[4/3]')}>
                <SmartImage src={image.src} alt={image.alt ?? alt} category={category} sizes={index % 7 === 0 ? '(max-width: 1280px) 60vw, 760px' : '(max-width: 1280px) 30vw, 380px'} />
              </div>
              <Credit image={image} />
            </figure>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A titled block in a detail page's main column. */
export function DetailSection({ id, eyebrow, title, children, className }: { id?: string; eyebrow?: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className={cx('scroll-mt-32', className)}>
      {eyebrow && <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-primary-strong">{eyebrow}</p>}
      <h2 id={id ? `${id}-h` : undefined} className="mt-1 font-display text-[1.5rem] leading-tight text-ds-ink md:text-[1.75rem]">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** In-page jump links (Overview, Itinerary…). */
export function JumpNav({ items }: { items: { href: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="-mx-[var(--ds-gutter)] border-b border-ds-line px-[var(--ds-gutter)] md:mx-0 md:px-0">
      <ul className="no-scrollbar flex gap-5 overflow-x-auto">
        {items.map((item) => (
          <li key={item.href}>
            <a href={item.href} className="inline-flex min-h-11 items-center whitespace-nowrap text-[0.8125rem] font-semibold text-ds-ink-muted hover:text-ds-ink focus-visible:outline-2 focus-visible:outline-ds-focus">{item.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
