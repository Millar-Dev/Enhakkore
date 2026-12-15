import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesignReference } from './DesignReference';

/**
 * Design reference (website redesign). A working sheet for designers and
 * developers: tokens with live contrast, type, primitives and nav states in
 * light and dark. Never part of the public site: it renders only outside
 * production, or when ENABLE_DESIGN_REFERENCE=1 is set on the server.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Design reference', robots: { index: false, follow: false } };

export default function DesignSystemPage() {
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DESIGN_REFERENCE !== '1') notFound();
  return <DesignReference />;
}
