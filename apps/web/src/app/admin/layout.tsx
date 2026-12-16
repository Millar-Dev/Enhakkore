import type { ReactNode } from 'react';
import { AdminLightTheme } from '@/components/admin/AdminLightTheme';

/**
 * The control centre keeps its own light look (ivory, ink, champagne) while the
 * public website is navy and gold. The inline script pins the light tokens
 * before the first paint; AdminLightTheme keeps them pinned during client-side
 * navigation and hands the visitor's own choice back on the way out.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: "document.documentElement.setAttribute('data-theme','light')" }} />
      <AdminLightTheme />
      <div data-theme="light" className="contents">{children}</div>
    </>
  );
}
