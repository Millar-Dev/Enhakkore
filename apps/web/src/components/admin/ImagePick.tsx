'use client';

import { useRef, useState } from 'react';
import { btn } from '@/components/admin/AdminShell';
import { tell } from '@/components/ui/AskSheet';
import { ApiError } from '@/lib/api';
import { uploadFile } from '@/lib/upload';

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** Uploads one image through Enhakkore (any common format) and gives back its address. */
export function ImagePick({ value, onChange, label = 'Image (optional)' }: { value: string; onChange: (url: string) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div>
      <input ref={ref} type="file" hidden accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) return void tell('Choose an image file.');
        if (file.size > 10 * 1024 * 1024) return void tell('The image is larger than 10 MB.');
        try { const r = await uploadFile('PREDICTION_IMAGE', file, (f) => setBusy(`${Math.round(f * 100)}%`)); if (r.url) onChange(r.url); } catch (err) { void tell(errorText(err, 'Could not upload the image.')); } finally { setBusy(null); }
      }} />
      <div className="flex items-center gap-2">
        {value && <img src={value} alt="" className="h-14 w-14 rounded-lg object-cover" />}
        <button type="button" className={btn.small} onClick={() => ref.current?.click()} disabled={!!busy}>{busy ? `Uploading ${busy}` : value ? 'Replace image' : label}</button>
        {value && <button type="button" className={btn.smallDanger} onClick={() => onChange('')}>Remove</button>}
      </div>
    </div>
  );
}
