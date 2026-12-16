'use client';

import { useRouter } from 'next/navigation';
import { requestDirections } from './navigation';
import { directionsUrl, isNativeApp } from '@/lib/native';

/**
 * "Directions" on a place card. On Explore it hands the place to the hero
 * globe, which scrolls into view and guides the visitor; anywhere else it
 * opens Explore with the directions ready. In the phone app it opens the
 * phone's own maps app.
 */
export function DirectionsButton({ name, slug, latitude, longitude, address, className = '' }: { name: string; slug: string; latitude: number; longitude: number; address?: string | null; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        // In the phone app: straight to Apple Maps (iPhone) or Google Maps (Android) for turn-by-turn directions.
        if (isNativeApp()) { window.location.assign(directionsUrl(latitude, longitude, name)); return; }
        if (!requestDirections({ name, slug, latitude, longitude, address })) router.push(`/explore?go=${encodeURIComponent(slug)}`);
      }}
      className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-ds-primary px-3 text-xs font-bold text-ds-primary-ink hover:bg-ds-primary-hover md:text-sm ${className}`}
    >
      🧭 Directions
    </button>
  );
}
