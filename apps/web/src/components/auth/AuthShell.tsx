import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getSite } from '@/lib/site';
import { CommunityScene } from './CommunityScene';

/**
 * The account pages (sign in, create account, forgot / reset password, choose
 * interests): a clean white card in the middle, the community softly behind a
 * black fade, and a small Enhakkore mark with the name at the bottom.
 */
export async function AuthShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { settings } = await getSite();
  const background = settings.pages?.signInBackgroundImage || '';
  return (
    <div className="relative isolate min-h-[100svh] overflow-hidden bg-ds-ground">
      <div aria-hidden className="absolute inset-0 -z-10 scale-105 blur-[3px]">
        {background ? (
          <Image src={background} alt="" fill priority sizes="100vw" className="object-cover" />
        ) : (
          <CommunityScene className="h-full w-full" />
        )}
      </div>
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,rgba(0,0,0,.55),rgba(0,0,0,.45)_40%,rgba(0,0,0,.88))]" />

      <div className="flex min-h-[100svh] flex-col items-center px-4 pb-6 pt-5 sm:pt-8">
        <div className="w-full max-w-[28rem] self-center">
          <Link href="/" className="inline-flex min-h-10 items-center gap-1 text-[0.8125rem] font-medium text-white/75 hover:text-white">← Back to Enhakkore</Link>
        </div>
        <main className={`my-auto w-full ${wide ? 'max-w-[40rem]' : 'max-w-[28rem]'} py-4`}>
          <div className="rounded-[1.75rem] bg-ds-surface-raised px-5 py-7 shadow-[0_30px_80px_rgba(0,0,0,.45)] sm:px-8 sm:py-9">{children}</div>
        </main>
        <footer className="mt-4 flex flex-col items-center gap-1 text-center">
          <span className="inline-flex items-center gap-2">
            <Image src="/brand/refined/enhakkore-emblem-on-dark-96.png" alt="" width={31} height={22} className="h-[22px] w-auto" />
            <span className="text-[0.8125rem] font-semibold tracking-wide text-white/85">{settings.brand.name || 'Enhakkore'}</span>
          </span>
          <span className="text-[0.6875rem] text-white/50">Travel together · Experience more · Give back</span>
        </footer>
      </div>
    </div>
  );
}

