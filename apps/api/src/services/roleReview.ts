import { PARTNER_PERMISSIONS, PERMISSION_ACTIONS, PERMISSION_MODULES, SPECIAL_PERMISSIONS, hasPermission, rightsOfRoles } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';

/**
 * Older custom roles: read-only review for the owner (Repair 4 Part B, B14).
 *
 * Since Part A, a role limited to its own listings (scope OWN) gives only PARTNER_PERMISSIONS, and only on the
 * person's own places, experiences and events (middleware/auth.ts, rightsOfRoles). Roles saved before then can
 * still hold other permissions: the role list shows them, but they give nothing. Saving a role refuses them now
 * (assertPartnerSafe), so only roles saved earlier carry them. Permissions that no longer exist at all give
 * nothing in any role.
 *
 * This reads roles and who holds them, and changes nothing. The owner decides, and makes any change in the
 * existing role editor (password confirmation, before-and-after audit record).
 */

const VALID = new Set<string>([
  '*',
  ...PERMISSION_MODULES.flatMap((module) => [`${module.key}.*`, ...PERMISSION_ACTIONS.map((action) => `${module.key}.${action.key}`)]),
  ...SPECIAL_PERMISSIONS.map((item) => item.key),
]);

export function permissionLabel(key: string): string {
  if (key === '*') return 'Full access (everything)';
  const special = SPECIAL_PERMISSIONS.find((item) => item.key === key);
  const [moduleKey, actionKey] = key.split('.');
  const module = PERMISSION_MODULES.find((item) => item.key === moduleKey)?.label ?? moduleKey;
  if (special) return `${module}: ${special.label}`;
  if (actionKey === '*') return `${module}: everything`;
  const action = PERMISSION_ACTIONS.find((item) => item.key === actionKey)?.label ?? actionKey;
  return `${module}: ${action}`;
}

const OWN_RULE = 'A role limited to its own listings can only work on the person’s own places, experiences and events, add photos, and read enquiries about their own places.';

export interface PermissionLine { key: string; label: string }
export interface IneffectiveLine extends PermissionLine {
  why: string;
  /** For a wildcard in a limited role: the parts that still work (own listings only). */
  stillWorks: PermissionLine[];
  /** People holding this role who get this permission anyway, from another role that covers everything in its sections. */
  coveredByAnotherRole: number;
}
export interface RoleReview {
  id: string;
  name: string;
  description: string | null;
  scope: 'ALL' | 'OWN';
  people: number;
  stored: string[];
  /** Work fully (roles that see everything in their sections). */
  works: PermissionLine[];
  /** Work only on the person's own listings (limited roles). */
  ownOnly: PermissionLine[];
  ineffective: IneffectiveLine[];
  needsReview: boolean;
  summary: string;
}

const line = (key: string): PermissionLine => ({ key, label: permissionLabel(key) });

/** One role on its own: what each stored permission gives under the current rules (rightsOfRoles). */
export function reviewPermissions(role: { scope: string; permissions: string[] }) {
  const stored = [...new Set(role.permissions)];
  const works: string[] = [];
  const ownOnly = new Set<string>();
  const ineffective: { key: string; why: string; stillWorks: string[] }[] = [];
  const own = role.scope === 'OWN';
  for (const key of stored) {
    if (!VALID.has(key)) {
      ineffective.push({ key, why: 'This permission no longer exists in Enhakkore, so it gives nothing in any role.', stillWorks: [] });
      continue;
    }
    if (!own) {
      works.push(key);
      continue;
    }
    // What this one permission gives in a limited role, as the server works it out.
    const gives = rightsOfRoles([{ scope: 'OWN', permissions: [key] }]).own;
    gives.forEach((item) => ownOnly.add(item));
    // Everything this permission stands for (a wildcard stands for every permission it covers).
    const meant = [...VALID].filter((item) => item !== '*' && !item.endsWith('.*') && hasPermission([key], item));
    if (meant.every((item) => gives.includes(item))) continue;
    if (gives.length) {
      ineffective.push({ key, why: `Only the own-listing parts of this still work (listed). The rest gives nothing in a limited role. ${OWN_RULE}`, stillWorks: gives });
    } else {
      ineffective.push({ key, why: `This gives nothing: the role is limited to its own listings, and this section has no owner to check. ${OWN_RULE}`, stillWorks: [] });
    }
  }
  return { stored, works, ownOnly: PARTNER_PERMISSIONS.filter((key) => ownOnly.has(key)), ineffective };
}

/** Every role, with what its permissions give now and how many people hold it. Reads only. */
export async function reviewRoles(): Promise<RoleReview[]> {
  const roles = await prisma.adminRole.findMany({ orderBy: { name: 'asc' } });
  const parse = (raw: string): string[] => { try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []; } catch { return []; } };
  // Live team accounts only (B17): a deleted account holds no role.
  const holders = await prisma.user.findMany({
    where: { role: 'STAFF', status: { not: 'DELETED' }, OR: [{ adminRoleId: { not: null } }, { extraRoles: { some: {} } }] },
    select: { id: true, adminRole: { select: { id: true, scope: true, permissions: true } }, extraRoles: { select: { role: { select: { id: true, scope: true, permissions: true } } } } },
  });
  const rolesOf = holders.map((user) => {
    const held = [user.adminRole, ...user.extraRoles.map((item) => item.role)].filter((item): item is NonNullable<typeof item> => !!item);
    return { ids: new Set(held.map((item) => item.id)), full: rightsOfRoles(held.map((item) => ({ scope: item.scope, permissions: parse(item.permissions) }))).full };
  });
  return roles.map((role) => {
    const permissions = parse(role.permissions);
    const result = reviewPermissions({ scope: role.scope, permissions });
    const mine = rolesOf.filter((holder) => holder.ids.has(role.id));
    const ineffective: IneffectiveLine[] = result.ineffective.map((item) => ({
      ...line(item.key),
      why: item.why,
      stillWorks: item.stillWorks.map(line),
      coveredByAnotherRole: VALID.has(item.key) ? mine.filter((holder) => hasPermission(holder.full, item.key)).length : 0,
    }));
    const scope = role.scope === 'OWN' ? 'OWN' : 'ALL';
    const summary = ineffective.length
      ? `${ineffective.length} of ${result.stored.length} permission${result.stored.length === 1 ? '' : 's'} saved on this role ${ineffective.length === 1 ? 'does' : 'do'} not give what ${ineffective.length === 1 ? 'it appears' : 'they appear'} to.`
      : 'Every permission saved on this role works as shown.';
    return {
      id: role.id,
      name: role.name,
      description: role.description,
      scope,
      people: mine.length,
      stored: result.stored,
      works: result.works.map(line),
      ownOnly: result.ownOnly.map(line),
      ineffective,
      needsReview: ineffective.length > 0,
      summary,
    };
  });
}
