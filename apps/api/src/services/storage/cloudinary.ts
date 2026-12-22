import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../../env';
import { ApiError } from '../../lib/http';
import { isStoredHere, kindOfAsset, localStorage } from './local';
import { UPLOAD_RULES, resourceTypeOf, type FileStorage, type RemoveHint, type RemoveResult, type UploadClaim, type UploadKind, type UploadTicket } from './index';

/**
 * Cloudinary, used through signed direct uploads.
 *
 * The browser sends the file to Cloudinary itself. Our server only signs what
 * is allowed — which id, which folder, public or private — and afterwards
 * checks Cloudinary's own signature on the result. A browser cannot invent an
 * upload, change where it lands, or claim a file it did not send.
 */

const API_BASE = 'https://api.cloudinary.com/v1_1';

function config() {
  const settings = env.storage.cloudinary;
  if (!settings) throw new Error('Cloudinary is not configured.');
  return settings;
}

/**
 * Cloudinary's signature: every signed parameter, sorted by name, joined as a
 * query string, with the API secret appended, then hashed.
 */
function sign(params: Record<string, string | number>, apiSecret: string): string {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${canonical}${apiSecret}`).digest('hex');
}

/**
 * Images and PDFs are different resource types to Cloudinary. `auto` lets it
 * decide, which is what the documents folder needs since it takes both.
 */
function resourceType(kind: UploadKind): 'image' | 'video' | 'auto' {
  return resourceTypeOf(kind);
}

export function cloudinaryStorage(): FileStorage {
  const { cloudName, apiKey, apiSecret } = config();
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

  return {
    name: 'cloudinary',
    isDurable: true,

    ticket(kind: UploadKind, assetId: string, _baseUrl: string): UploadTicket {
      const rule = UPLOAD_RULES[kind];
      const timestamp = Math.floor(Date.now() / 1000);

      // Signed parameters. `type: authenticated` means the stored file has no
      // working public address — only a signed link reaches it.
      const signed: Record<string, string | number> = { public_id: assetId, timestamp };
      if (rule.visibility === 'private') signed.type = 'authenticated';

      return {
        provider: 'cloudinary',
        kind,
        uploadUrl: `${API_BASE}/${cloudName}/${resourceType(kind)}/upload`,
        fields: {
          api_key: apiKey,
          timestamp: String(timestamp),
          public_id: assetId,
          signature: sign(signed, apiSecret),
          ...(rule.visibility === 'private' ? { type: 'authenticated' } : {}),
        },
        assetId,
        maxBytes: rule.maxBytes,
        accept: rule.accept,
      };
    },

    async verify(kind: UploadKind, claim: UploadClaim, _baseUrl?: string) {
      // Cloudinary signs the id and version of what it stored. Recomputing that
      // signature proves the file exists and is the one we asked for — without
      // spending an API call.
      const expected = sign({ public_id: claim.assetId, version: claim.version }, apiSecret);
      const given = Buffer.from(claim.signature ?? '', 'utf8');
      const ours = Buffer.from(expected, 'utf8');
      if (given.length !== ours.length || !crypto.timingSafeEqual(given, ours)) {
        throw ApiError.unprocessable('That upload could not be verified.', 'upload_unverified');
      }

      const rule = UPLOAD_RULES[kind];
      const format = (claim.format ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
      return {
        assetId: claim.assetId,
        url:
          rule.visibility === 'public' && kind === 'CHAT_MEDIA' && /^(mp4|webm|mov|ogg|oga|weba|m4a|mp3|aac|wav)$/.test(format)
            ? // Voice notes and short videos: delivered as uploaded (audio sits under Cloudinary's video type).
              cloudinary.url(claim.assetId, { resource_type: 'video', version: claim.version, secure: true, format })
            : rule.visibility === 'public' && (kind === 'MEDIA_VIDEO' || (kind === 'RECAP_MEDIA' && /^(mp4|webm|mov)$/.test(format)))
            ? cloudinary.url(claim.assetId, {
                resource_type: 'video',
                version: claim.version,
                secure: true,
                // Re-encoded at a sensible quality so a phone video plays on a slow connection.
                transformation: [{ width: 1280, crop: 'limit', quality: 'auto' }],
                format: 'mp4',
              })
            : rule.visibility === 'public'
            ? cloudinary.url(claim.assetId, {
                resource_type: 'image',
                version: claim.version,
                secure: true,
                // Delivered no wider than needed and in whatever modern format
                // the viewer's browser accepts, so a phone photo does not
                // arrive as six megabytes.
                transformation: [{ width: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
              })
            : null,
        format,
        bytes: Math.max(0, Math.round(claim.bytes ?? 0)),
      };
    },

    async privateUrl(assetId: string, format: string, baseUrl: string) {
      // Files uploaded before Cloudinary was connected are still held by this
      // API, so they keep their API link rather than a Cloudinary one.
      if (await isStoredHere(kindOfAsset(assetId), assetId, format)) {
        return localStorage().privateUrl(assetId, format, baseUrl);
      }
      // A link that stops working after ten minutes. Long enough to open a
      // document, short enough that a copied link is not a lasting key.
      return cloudinary.utils.private_download_url(assetId, format, {
        resource_type: 'image',
        type: 'authenticated',
        expires_at: Math.floor(Date.now() / 1000) + 600,
      });
    },

    async remove(kind: UploadKind, assetId: string, hint?: RemoveHint): Promise<RemoveResult> {
      // A file stored by this API before Cloudinary was connected is removed
      // from here, exactly as it was before.
      const local = await localStorage().remove(kind, assetId);
      // Cloudinary keeps pictures and videos (audio included) apart, and a
      // delete only looks in the type it is given. The type the file's address
      // names is tried first; when it is not known, every type the kind allows.
      const known = resourceTypeOf(kind);
      const candidates: Array<'image' | 'video' | 'raw'> =
        known === 'image' ? ['image'] : known === 'video' ? ['video'] : ['image', 'video', 'raw'];
      const order = hint?.resourceType ? [hint.resourceType, ...candidates.filter((t) => t !== hint.resourceType)] : candidates;
      for (const resource_type of order) {
        const response = (await cloudinary.uploader.destroy(assetId, {
          resource_type,
          type: UPLOAD_RULES[kind].visibility === 'private' ? 'authenticated' : 'upload',
          invalidate: true,
        })) as { result?: string } | undefined;
        const result = response?.result;
        if (result === 'ok') return 'deleted';
        if (result === 'not found') continue;
        // Anything else (an error answer, a refusal) is a failure: say so, so
        // the file is tried again later rather than assumed gone.
        throw new Error(`Cloudinary did not delete the file (${typeof result === 'string' ? result.slice(0, 40) : 'no answer'}).`);
      }
      return local;
    },
  };
}
