/**
 * The photo at the top of Explore and Experiences. The picture comes from
 * Admin → Website settings → Page pictures; until the team picks another one,
 * the Enhakkore photos are shown (also when the old built-in default is still
 * stored).
 */
const OLD_DEFAULTS: Record<'explore' | 'experiences', string> = {
  explore: '/packages/arusha/arusha-city.webp',
  experiences: '/packages/arusha/chemka-2.webp',
};
const OURS: Record<'explore' | 'experiences', { src: string; alt: string; focus: string }> = {
  explore: { src: '/media/pages/explore-hero.webp', alt: 'A member looking out over the savanna from a lodge', focus: '50% 40%' },
  experiences: { src: '/media/pages/experiences-hero.webp', alt: 'A woven lamp glowing at dusk in a lodge overlooking the bush', focus: '50% 38%' },
};

export function PageHero({ page, image }: { page: 'explore' | 'experiences'; image?: string | null }) {
  const ours = OURS[page];
  const custom = image && image !== OLD_DEFAULTS[page] && image !== ours.src ? image : null;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-3" data-testid={`page-hero-${page}`}>
      <div className="relative h-40 overflow-hidden rounded-[1.4rem] bg-[#1b1b22] shadow-[0_10px_28px_-14px_rgba(0,0,0,0.45)] sm:h-52 md:h-64">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={custom ?? ours.src} alt={custom ? '' : ours.alt} fetchPriority="high" decoding="async" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: custom ? '50% 50%' : ours.focus }} />
      </div>
    </div>
  );
}
