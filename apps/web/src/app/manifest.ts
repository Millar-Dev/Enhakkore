import type { MetadataRoute } from 'next';

/** Lets members add Enhakkore to their Home Screen (needed for push on iPhone). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Enhakkore',
    short_name: 'Enhakkore',
    description: 'Activities, communities, events, experiences, travel and impact.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#082b45',
    theme_color: '#082b45',
    icons: [
      { src: '/brand/refined/enhakkore-icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/refined/enhakkore-icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/brand/refined/enhakkore-emblem-square-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
