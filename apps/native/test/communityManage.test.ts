import { roleChangesFor, sortMembers } from '../src/features/communities/data';

const me = (role: string | null, isStaff = false) => ({ role, isStaff, userId: 'me' });
const target = (role: string, userId = 'u1') => ({ userId, role });

describe('roleChangesFor', () => {
  it('never offers changes for the owner or yourself', () => {
    expect(roleChangesFor(me('OWNER'), target('OWNER'))).toEqual([]);
    expect(roleChangesFor(me('ADMIN'), target('ADMIN', 'me'))).toEqual([]);
  });
  it('lets the owner and staff set any other role', () => {
    expect(roleChangesFor(me('OWNER'), target('MEMBER'))).toEqual(['ADMIN', 'MODERATOR', 'REMOVE']);
    expect(roleChangesFor(me(null, true), target('ADMIN'))).toEqual(['MODERATOR', 'MEMBER', 'REMOVE']);
  });
  it('keeps admins away from other admins and from making admins', () => {
    expect(roleChangesFor(me('ADMIN'), target('ADMIN'))).toEqual([]);
    expect(roleChangesFor(me('ADMIN'), target('MODERATOR'))).toEqual(['MEMBER', 'REMOVE']);
    expect(roleChangesFor(me('ADMIN'), target('MEMBER'))).toEqual(['MODERATOR', 'REMOVE']);
  });
  it('lets moderators only remove regular members', () => {
    expect(roleChangesFor(me('MODERATOR'), target('MEMBER'))).toEqual(['REMOVE']);
    expect(roleChangesFor(me('MODERATOR'), target('MODERATOR'))).toEqual([]);
    expect(roleChangesFor(me('MEMBER'), target('MEMBER'))).toEqual([]);
  });
});

describe('sortMembers', () => {
  const rows = [
    { name: 'Zawadi', username: 'zawadi', role: 'MEMBER', status: 'ACTIVE' },
    { name: 'Baraka', username: 'b', role: 'ADMIN', status: 'ACTIVE' },
    { name: 'Asha', username: 'asha', role: 'MEMBER', status: 'ACTIVE' },
    { name: 'Neema', username: 'neema', role: 'OWNER', status: 'ACTIVE' },
    { name: 'Pending', username: 'p', role: 'MEMBER', status: 'PENDING' },
  ];
  it('lists active people, managers first, then by name', () => {
    expect(sortMembers(rows).map((r) => r.name)).toEqual(['Neema', 'Baraka', 'Asha', 'Zawadi']);
  });
  it('filters by name or username', () => {
    expect(sortMembers(rows, 'ZAW').map((r) => r.name)).toEqual(['Zawadi']);
    expect(sortMembers(rows, 'b').map((r) => r.name)).toContain('Baraka');
  });
});
