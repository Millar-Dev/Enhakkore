import { appleLinkComponents } from '@enhakkore/shared';

/**
 * App links (A7): the files that let iOS and Android open Enhakkore links in
 * the phone app. They are published only once the real identifiers are set in
 * the website's environment (Vercel) — until then the addresses answer 404,
 * so nothing invented is ever published.
 *
 *   APPLE_TEAM_ID                     10 characters, from the Apple Developer account
 *   ANDROID_SHA256_CERT_FINGERPRINTS  from Play Console → App integrity (comma-separated)
 *   APP_BUNDLE_ID                     optional; defaults to com.enhakkore.app
 *
 * None of these are secrets; Apple and Google read them publicly.
 */
const TEAM_ID = /^[A-Z0-9]{10}$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const BUNDLE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

function bundleId(): string | null {
  const id = (process.env.APP_BUNDLE_ID ?? 'com.enhakkore.app').trim();
  return BUNDLE.test(id) ? id : null;
}

export function appleAssociation(): object | null {
  const team = process.env.APPLE_TEAM_ID?.trim().toUpperCase();
  const bundle = bundleId();
  if (!team || !TEAM_ID.test(team) || !bundle) return null;
  return {
    applinks: { details: [{ appIDs: [`${team}.${bundle}`], components: appleLinkComponents() }] },
  };
}

export function androidAssetLinks(): object[] | null {
  const prints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? '')
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  const bundle = bundleId();
  if (!prints.length || !prints.every((value) => FINGERPRINT.test(value)) || !bundle) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: bundle, sha256_cert_fingerprints: prints },
    },
  ];
}
