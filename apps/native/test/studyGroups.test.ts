import type { StudyGroupDetail } from '@enhakkore/api-client';
import { canManage, cleanUrl, joinAction, modeKey, sessionWhen, subjectLine } from '../src/features/studyGroups/data';

const detail = (community: Partial<StudyGroupDetail['community']>, viewer: StudyGroupDetail['viewer'] = null) => ({
  community: { id: 'c1', slug: 'calc', name: 'Calculus', ...community },
  viewer,
});

describe('study groups', () => {
  it('chooses the join action from access type and membership', () => {
    expect(joinAction(detail({ accessType: 'FREE' }))).toBe('join');
    expect(joinAction(detail({ accessType: 'APPROVAL' }))).toBe('request');
    expect(joinAction(detail({ accessType: 'PRIVATE', hasPassword: true }))).toBe('password');
    expect(joinAction(detail({ accessType: 'PRIVATE', hasPassword: false }))).toBe('closed');
    expect(joinAction(detail({ accessType: 'FREE', restricted: true }))).toBe('closed');
    expect(joinAction(detail({ accessType: 'APPROVAL' }, { isMember: false, status: 'PENDING', role: null }))).toBe('pending');
    expect(joinAction(detail({ accessType: 'PRIVATE' }, { isMember: true, status: 'ACTIVE', role: 'MEMBER' }))).toBe('member');
  });

  it('lets admins and moderators manage', () => {
    expect(canManage('ADMIN')).toBe(true);
    expect(canManage('MODERATOR')).toBe(true);
    expect(canManage('MEMBER')).toBe(false);
    expect(canManage(null)).toBe(false);
  });

  it('describes mode and subject', () => {
    expect(modeKey('IN_PERSON')).toBe('studyGroups.mode.inPerson');
    expect(modeKey('BOTH')).toBe('studyGroups.mode.both');
    expect(modeKey(null)).toBeNull();
    expect(subjectLine({ subject: 'Maths', topic: 'Calculus' })).toBe('Maths · Calculus');
    expect(subjectLine({ subject: 'Maths', topic: null })).toBe('Maths');
  });

  it('formats a session time with its end', () => {
    const s = sessionWhen({ startsAt: '2026-12-15T15:00:00Z', endsAt: '2026-12-15T16:30:00Z' }, 'en-GB');
    expect(s).toMatch(/–/);
    expect(sessionWhen({ startsAt: '2026-12-15T15:00:00Z', endsAt: null }, 'en-GB')).not.toMatch(/–/);
  });

  it('accepts only real web links', () => {
    expect(cleanUrl('example.com/notes')).toBe('https://example.com/notes');
    expect(cleanUrl('http://a.org')).toBe('http://a.org/');
    expect(cleanUrl('notalink')).toBeNull();
    expect(cleanUrl('  ')).toBeNull();
  });
});
