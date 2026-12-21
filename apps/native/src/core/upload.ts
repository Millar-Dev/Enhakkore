import { ApiError, type StoredUpload, type UploadTicket } from '@enhakkore/api-client';
import { api } from './api';
import { tokenStore } from './session/tokenStore';

/**
 * Uploading one file from the phone, the same three steps as the website:
 *
 * 1. Ask the API for a ticket. It names where the file goes and what it is
 *    stored as; the phone chooses neither.
 * 2. Send the file straight to that address (Cloudinary in production), so it
 *    never passes through our own server.
 * 3. Report back. The API checks the provider's signature and returns the
 *    address to use.
 */

export interface LocalFile {
  uri: string;
  /** e.g. image/jpeg, video/mp4 */
  type: string;
  name: string;
  /** Size in bytes, when known. */
  size: number;
}

export interface Uploaded {
  url: string;
  bytes: number;
}

/** Sends the file with the ticket's fields, reporting progress from 0 to 1. */
async function send(ticket: UploadTicket, file: LocalFile, onProgress?: (fraction: number) => void) {
  // Only when the file goes to our own API (no Cloudinary account): it checks the
  // sign-in and the ticket before taking any of the file. The sign-in is never
  // sent to an outside provider.
  const headers: Record<string, string> = {};
  if (ticket.provider === 'local') {
    Object.assign(headers, ticket.headers ?? {});
    const token = await tokenStore.get();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(ticket.fields)) form.append(name, value);
    // React Native sends a { uri, type, name } object as the file itself.
    form.append('file', { uri: file.uri, type: file.type, name: file.name } as unknown as Blob);

    // XMLHttpRequest rather than fetch: it reports upload progress, which matters on mobile data.
    const request = new XMLHttpRequest();
    request.open('POST', ticket.uploadUrl);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.timeout = 10 * 60 * 1000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(request.responseText) as Record<string, unknown>;
      } catch {
        // Handled below.
      }
      if (request.status >= 200 && request.status < 300 && Object.keys(body).length) return resolve(body);
      const error = body.error as { message?: string } | undefined;
      reject(new ApiError(request.status || 0, 'upload_failed', error?.message ?? 'That upload was refused.'));
    };
    request.onerror = () => reject(new ApiError(0, 'network', 'The upload could not reach the server. Check your connection.'));
    request.ontimeout = () => reject(new ApiError(0, 'timeout', 'The upload took too long. Try again on a better connection.'));
    request.send(form);
  });
}

/** Uploads a file and returns what the API stored. Private files (receipts) come back with no public address. */
export async function storeFile(kind: string, file: LocalFile, onProgress?: (fraction: number) => void): Promise<StoredUpload> {
  const ticket = await api.uploads.ticket(kind, file.type, file.size);
  const result = await send(ticket, file, onProgress);
  return api.uploads.confirm({
    kind,
    assetId: String(result.public_id ?? ticket.assetId),
    version: String(result.version ?? ''),
    signature: String(result.signature ?? ''),
    format: typeof result.format === 'string' ? result.format : undefined,
    bytes: typeof result.bytes === 'number' ? result.bytes : file.size,
  });
}

/** Uploads a public file (recap photos and videos) and returns its address. */
export async function uploadFile(kind: string, file: LocalFile, onProgress?: (fraction: number) => void): Promise<Uploaded> {
  const stored = await storeFile(kind, file, onProgress);
  if (!stored.url) throw new ApiError(0, 'upload_failed', 'That upload did not return an address. Try again.');
  return { url: stored.url, bytes: stored.bytes };
}
