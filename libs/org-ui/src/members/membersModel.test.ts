// membersModel.test.ts: the people table's rows (specs/20261018-ui-overhaul, T061).
import type { Invitation, OrgMember } from '../api';
import type { ContactStatusItem } from '../api/contact';
import { NO_CONTACT_BADGE, PHONE_FIRST_BADGE } from '../features/contact/model';
import { INVITE_EMAIL_ERROR, INVITE_ROLES, ROLE_HELP, buildPeopleRows, contactLabel, invitationsMeta, inviteRoleOf, isPlausibleEmail, statusLabel } from './membersModel';

const member = (userId: string, displayName: string, role = 'responder'): OrgMember => ({ userId, displayName, role });
const invitation = (id: string, email: string, status: string, role = 'viewer'): Invitation => ({
  id,
  email,
  role,
  status,
  expiresAt: '2026-11-01T00:00:00.000Z',
});

describe('buildPeopleRows', () => {
  it('lists members first, by name, as Active', () => {
    const rows = buildPeopleRows([member('u2', 'Zed Example'), member('u1', 'Ada Example', 'admin')], []);
    expect(rows.map((r) => [r.name, r.role, r.status])).toEqual([
      ['Ada Example', 'admin', 'active'],
      ['Zed Example', 'responder', 'active'],
    ]);
    expect(rows[0].userId).toBe('u1');
  });

  it('merges pending invitations in after the members as Invited rows named by email', () => {
    const rows = buildPeopleRows([member('u1', 'Ada Example')], [invitation('i2', 'b@example.com', 'pending'), invitation('i1', 'a@example.com', 'pending')]);
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['Ada Example', 'active'],
      ['a@example.com', 'invited'],
      ['b@example.com', 'invited'],
    ]);
    expect(rows[1].invitationId).toBe('i1');
    expect(rows[1].userId).toBeUndefined();
  });

  it('shows an expired invitation as expired and drops accepted and revoked ones', () => {
    const rows = buildPeopleRows(
      [],
      [
        invitation('i1', 'old@example.com', 'expired'),
        invitation('i2', 'joined@example.com', 'accepted'),
        invitation('i3', 'gone@example.com', 'revoked'),
        invitation('i4', 'new@example.com', 'pending'),
      ],
    );
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['new@example.com', 'invited'],
      ['old@example.com', 'expired'],
    ]);
  });

  it('keeps every key unique even when a member and an invitation share a name', () => {
    const rows = buildPeopleRows([member('u1', 'a@example.com')], [invitation('i1', 'a@example.com', 'pending')]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });

  it('is empty when there is nothing', () => {
    expect(buildPeopleRows([], [])).toEqual([]);
  });
});

describe('invitationsMeta', () => {
  const rows = (members: OrgMember[], invitations: Invitation[]) => buildPeopleRows(members, invitations);

  it('says how many are invited, which the Members count leaves out', () => {
    expect(invitationsMeta(rows([member('u1', 'Ada Example')], [invitation('i1', 'a@example.com', 'pending'), invitation('i2', 'b@example.com', 'pending')]))).toBe('2 invited');
    expect(invitationsMeta(rows([], [invitation('i1', 'a@example.com', 'pending')]))).toBe('1 invited');
  });

  it('says how many invites have run out, singular and plural, and both when both are there', () => {
    expect(invitationsMeta(rows([], [invitation('i1', 'a@example.com', 'expired')]))).toBe('1 invite expired');
    expect(invitationsMeta(rows([], [invitation('i1', 'a@example.com', 'expired'), invitation('i2', 'b@example.com', 'expired')]))).toBe('2 invites expired');
    expect(invitationsMeta(rows([], [invitation('i1', 'a@example.com', 'pending'), invitation('i2', 'b@example.com', 'expired')]))).toBe('1 invited, 1 invite expired');
  });

  it('is empty with no one invited, and leaves accepted and revoked invitations out as the table does', () => {
    expect(invitationsMeta(rows([member('u1', 'Ada Example')], []))).toBe('');
    expect(invitationsMeta(rows([], [invitation('i1', 'a@example.com', 'accepted'), invitation('i2', 'b@example.com', 'revoked')]))).toBe('');
  });
});

describe('statusLabel', () => {
  it('says Active, Invited and Invite expired', () => {
    expect(statusLabel('active')).toBe('Active');
    expect(statusLabel('invited')).toBe('Invited');
    expect(statusLabel('expired')).toBe('Invite expired');
  });
});

describe('contactLabel', () => {
  const status = new Map<string, ContactStatusItem>([
    ['u1', { userId: 'u1', state: 'configured', phoneFirstNoPhone: false }],
    ['u2', { userId: 'u2', state: 'skipped', phoneFirstNoPhone: false }],
    ['u3', { userId: 'u3', state: 'none', phoneFirstNoPhone: false }],
    ['u4', { userId: 'u4', state: 'configured', phoneFirstNoPhone: true }],
  ]);
  const row = (userId?: string) => ({ key: 'k', name: 'n', role: 'viewer', status: 'active' as const, userId });

  it('says Set for a person with details', () => {
    expect(contactLabel(row('u1'), status)).toBe('Set');
  });

  it('flags a person without details, whether they skipped or never saw the step', () => {
    expect(contactLabel(row('u2'), status)).toBe(NO_CONTACT_BADGE);
    expect(contactLabel(row('u3'), status)).toBe(NO_CONTACT_BADGE);
  });

  it('flags phone first with no number', () => {
    expect(contactLabel(row('u4'), status)).toBe(PHONE_FIRST_BADGE);
  });

  it('says nothing for an invited row or a person the status does not know', () => {
    expect(contactLabel(row(undefined), status)).toBe('');
    expect(contactLabel(row('u9'), status)).toBe('');
    expect(contactLabel(row('u1'), new Map())).toBe('');
  });
});

describe('the invite form copy', () => {
  it('offers the three roles an invitation can carry', () => {
    expect(INVITE_ROLES).toEqual(['admin', 'responder', 'viewer']);
  });

  it('explains the roles in the words the review asked for', () => {
    expect(ROLE_HELP).toBe('Admin manages settings. Responder joins incidents. Viewer reads.');
  });
});

describe('isPlausibleEmail', () => {
  it('accepts an address with a name, an @ and a dotted domain, around spaces', () => {
    for (const ok of ['teammate@company.com', ' a.b+c@sub.example.co.uk ', 'x@y.z']) expect(isPlausibleEmail(ok)).toBe(true);
  });

  it('refuses what cannot be one, so a typo is not sent', () => {
    for (const bad of ['', '   ', 'teammate', 'teammate@', '@company.com', 'teammate@company', 'team mate@company.com', 'a@@b.com']) {
      expect(isPlausibleEmail(bad)).toBe(false);
    }
  });

  it('has an error sentence that shows the shape and carries no dash', () => {
    expect(INVITE_EMAIL_ERROR).toBe('Enter a full email address, like teammate@company.com.');
  });
});

describe('inviteRoleOf', () => {
  it('keeps a role the form offers and falls back to Responder for any other', () => {
    expect(inviteRoleOf('admin')).toBe('admin');
    expect(inviteRoleOf('viewer')).toBe('viewer');
    expect(inviteRoleOf('owner')).toBe('responder');
    expect(inviteRoleOf('')).toBe('responder');
  });
});
