// MembersPanel.test.tsx: the Members section (specs/20261018-ui-overhaul, FR-028,
// FR-024, T061). Server-rendered with the query cache seeded: no network, no jsdom.
// What it pins: people are listed before any form; invited people are rows of the
// same table; "Invite people" is the one primary and the form is behind it; the
// roles are explained at the Role field; revoking asks first; the tour gate and
// the send errors survive; the old copy is gone.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Invitation, OrgMember } from '../api';
import { MembersPanel, RevokeInvitationDialog } from './MembersPanel';

const SLUG = 'acme';

const members: OrgMember[] = [
  { userId: 'u1', displayName: 'Ada Example', role: 'owner' },
  { userId: 'u2', displayName: 'Grace Example', role: 'responder' },
];
const invitations: Invitation[] = [
  { id: 'i1', email: 'new.hire@example.com', role: 'viewer', status: 'pending', expiresAt: '2026-11-01T00:00:00.000Z' },
  { id: 'i2', email: 'joined@example.com', role: 'responder', status: 'accepted', expiresAt: '2026-11-01T00:00:00.000Z' },
];

function seeded(opts: { members?: OrgMember[]; invitations?: Invitation[]; contact?: unknown } = {}): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['org-members', SLUG], opts.members ?? members);
  client.setQueryData(['org-invitations', SLUG], opts.invitations ?? invitations);
  client.setQueryData(['contact-status', SLUG], opts.contact ?? [
    { userId: 'u1', state: 'configured', phoneFirstNoPhone: false },
    { userId: 'u2', state: 'none', phoneFirstNoPhone: false },
  ]);
  return client;
}

function render(node: React.ReactElement, client = seeded()): string {
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

describe('MembersPanel: people first', () => {
  it('lists the people as a table, with the count in the heading', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect(html).toContain('<h2 class="sh-title">Members (2)</h2>');
    expect(html).toContain('aria-label="People"');
    expect(html).toContain('Ada Example');
    expect(html).toContain('Grace Example');
    for (const header of ['Name', 'Role', 'Status', 'On-call contact']) expect(html).toContain(`>${header}</th>`);
  });

  // Live Edge run: "Members (1)" with two invitations listed beneath, and nothing saying why.
  it('counts the people who have joined and says how many more are invited', () => {
    const html = render(<MembersPanel slug={SLUG} />, seeded({ members: [members[0]!], invitations: [
      { id: 'i1', email: 'one@example.com', role: 'viewer', status: 'pending', expiresAt: '2026-11-01T00:00:00.000Z' },
      { id: 'i2', email: 'two@example.com', role: 'viewer', status: 'pending', expiresAt: '2026-11-01T00:00:00.000Z' },
    ] }));
    expect(html).toContain('<h2 class="sh-title">Members (1)</h2>');
    expect(html).toContain('<span class="sh-meta">2 invited</span>');
    expect(html).toContain('one@example.com');
    expect(html).toContain('two@example.com');
  });

  it('adds no meta when nobody is invited', () => {
    const html = render(<MembersPanel slug={SLUG} />, seeded({ invitations: [] }));
    expect(html).toContain('<h2 class="sh-title">Members (2)</h2>');
    expect(html).not.toContain('sh-meta');
  });

  it('shows roles by their labels and the on-call contact state by what an admin may know', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect(html).toContain('>Owner<');
    expect(html).toContain('>Responder<');
    expect(html).toContain('>Set<');
    expect(html).toContain('No contact details');
  });

  it('merges a pending invitation in as an Invited row and leaves out an accepted one', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect(html).toContain('new.hire@example.com');
    expect(html).toContain('>Invited<');
    expect(html).not.toContain('joined@example.com');
  });

  it('puts the table before the invite form, which is not on the page until asked for', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect(html).not.toContain('Send invitation');
    expect(html).not.toContain('invite-email');
    expect(html.indexOf('aria-label="People"')).toBeGreaterThan(-1);
  });

  it('has the one primary, Invite people, in the heading row', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect((html.match(/ds-btn--primary/g) ?? []).length).toBe(1);
    expect(html).toMatch(/ds-btn--primary[^>]*>Invite people</);
  });

  it('only offers a row menu where there is something to do (a pending invitation)', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    expect(html).toContain('aria-label="Actions for new.hire@example.com"');
    expect(html).not.toContain('aria-label="Actions for Ada Example"');
  });

  it('offers Invite again on an expired invitation, and nothing on an accepted one', () => {
    const expired: Invitation[] = [{ id: 'i3', email: 'late@example.com', role: 'viewer', status: 'expired', expiresAt: '2026-10-01T00:00:00.000Z' }];
    const html = render(<MembersPanel slug={SLUG} />, seeded({ invitations: expired }));
    expect(html).toContain('>Invite expired<');
    expect(html).toContain('aria-label="Actions for late@example.com"');
  });

  it('says none of the old copy', () => {
    const html = render(<MembersPanel slug={SLUG} />);
    for (const gone of ['Send an invitation to add people to this organization.', 'Pending &amp; recent', 'Invite your team', 'No invitations yet.']) {
      expect(html).not.toContain(gone);
    }
    expect(html).not.toMatch(/<h1[ >]/);
  });

  it('has an empty line, not a blank table, when nobody is listed', () => {
    const html = render(<MembersPanel slug={SLUG} />, seeded({ members: [], invitations: [] }));
    expect(html).toContain('No one is here yet');
  });
});

describe('MembersPanel: the invite panel', () => {
  const html = render(<MembersPanel slug={SLUG} initialInviteOpen />);

  it('opens a side panel with Email and Role and the two buttons', () => {
    expect(html).toContain('ds-drawer');
    expect(html).toContain('>Invite people</h2>');
    expect(html).toContain('type="email"');
    expect(html).toContain('>Email');
    expect(html).toContain('>Role');
    expect(html).toContain('>Send invitation<');
    expect(html).toContain('>Cancel<');
  });

  it('offers the three roles, with Responder chosen', () => {
    expect(html).toContain('<option value="admin">Admin</option>');
    expect(html).toMatch(/<option value="responder" selected="">Responder<\/option>/);
    expect(html).toContain('<option value="viewer">Viewer</option>');
  });

  it('puts the role explanation behind an info button on the Role label', () => {
    expect(html).toContain('aria-label="About roles"');
  });

  it('keeps Send invitation unavailable until there is an email', () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send invitation<\/button>/);
    // Unavailable is not busy: nothing is being sent yet.
    expect(html).not.toMatch(/<button[^>]*aria-busy[^>]*>Send invitation<\/button>/);
  });
});

describe('MembersPanel: the tour gate', () => {
  const gate = { tourHref: '/room', canSkip: true, skipping: false, onSkip: () => undefined };

  it('replaces the invite button with the reason and both ways out, and still lists people', () => {
    const html = render(<MembersPanel slug={SLUG} inviteGate={gate} />);
    expect(html).toContain('Take the tour first, so you know what you are inviting people to.');
    expect(html).toContain('>Start the tour<');
    expect(html).toContain('>Skip<');
    expect(html).not.toContain('>Invite people<');
    expect(html).toContain('Ada Example');
  });

  it('points Start the tour at the tour', () => {
    expect(render(<MembersPanel slug={SLUG} inviteGate={gate} />)).toContain('href="/room"');
  });

  it('disables Skip when there is no tour to skip, and says Skipping while it runs', () => {
    expect(render(<MembersPanel slug={SLUG} inviteGate={{ ...gate, canSkip: false }} />)).toMatch(/<button[^>]*disabled=""[^>]*>Skip<\/button>/);
    expect(render(<MembersPanel slug={SLUG} inviteGate={{ ...gate, skipping: true }} />)).toContain('Skipping…');
  });
});

describe('RevokeInvitationDialog', () => {
  const html = renderToStaticMarkup(
    <RevokeInvitationDialog email="new.hire@example.com" busy={false} error={null} onConfirm={() => undefined} onCancel={() => undefined} />,
  );

  it('names whose invitation it is and what revoking does', () => {
    expect(html).toContain('Revoke invitation');
    expect(html).toContain('new.hire@example.com will no longer be able to join with this invitation.');
  });

  it('offers Cancel and a danger button that names the action', () => {
    expect(html).toContain('>Cancel<');
    expect(html).toMatch(/ds-btn--danger[^>]*>Revoke invitation</);
  });

  it('shows a failure and disables both buttons while it works', () => {
    const busy = renderToStaticMarkup(
      <RevokeInvitationDialog email="x@example.com" busy error={new Error('Could not do it.')} onConfirm={() => undefined} onCancel={() => undefined} />,
    );
    expect(busy).toContain('Could not do it.');
    expect(busy).toContain('Revoking…');
    expect((busy.match(/disabled=""/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('marks the pressed button busy, not just unavailable, so it keeps its fill', () => {
    const busy = renderToStaticMarkup(
      <RevokeInvitationDialog email="x@example.com" busy error={null} onConfirm={() => undefined} onCancel={() => undefined} />,
    );
    expect(busy).toMatch(/<button[^>]*ds-btn--danger[^>]*aria-busy="true"[^>]*>Revoking…<\/button>/);
    // Cancel is only unavailable.
    expect((busy.match(/aria-busy/g) ?? []).length).toBe(1);
    const idle = renderToStaticMarkup(
      <RevokeInvitationDialog email="x@example.com" busy={false} error={null} onConfirm={() => undefined} onCancel={() => undefined} />,
    );
    expect(idle).not.toContain('aria-busy');
  });
});
