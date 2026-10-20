// FollowUpsSection.test.tsx — feature 20261017-120818-jira-follow-ups (T011, T014).
//
// No jsdom in this repo. The view is pure, so it is rendered to a string for
// what it shows, and for what its buttons do the element tree is expanded by
// hand (function components are called, `useState` is pinned to its initial
// value) and the `onClick` of the button with a given label is invoked.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfoTip, READ_ONLY_HINT } from '@landfall/warroom-ui';

import {
  BLOCKED_COPY,
  FOLLOW_UPS_EMPTY,
  FOLLOW_UPS_INTRO,
  UNAVAILABLE_COPY,
  checkedAtLabel,
  FollowUpsView,
  type FollowUpsViewProps,
} from './FollowUpsSection';
import type { FollowUpView, FollowUpsList } from '../../api';

const FU: FollowUpView = {
  followUpId: 'c0ffee00-1111-2222-3333-444455556666',
  description: 'Raise the connection pool limit',
  ownerName: 'Sam Rivera',
  ownerUserId: 'u-sam',
  status: 'open',
  source: { kind: 'manual' },
  createdAt: '2026-10-17T10:00:00.000Z',
  createdBy: 'Dana Ops',
  history: [],
};
const LINKED: FollowUpView = {
  ...FU,
  followUpId: 'linked-1',
  link: { system: 'jira', issueKey: 'OPS-12', issueUrl: 'https://acme.atlassian.net/browse/OPS-12', linkedBy: 'Dana Ops' },
  external: { statusName: 'In Progress', statusCategory: 'indeterminate', checkedAt: new Date(2026, 9, 17, 14, 5).toISOString() },
};
const CANDIDATE = { candidateKey: 'suggestion:7', text: 'Add a saturation alert', source: { kind: 'suggestion' as const, ref: 'suggestion:7' } };
const MEMBERS = [
  { userId: 'u-sam', displayName: 'Sam Rivera', role: 'member' },
  { userId: 'u-dana', displayName: 'Dana Ops', role: 'admin' },
];

const list = (over: Partial<FollowUpsList> = {}): FollowUpsList => ({
  followUps: [FU],
  candidates: [],
  jira: { connected: true, writeEnabled: true, projectKey: 'OPS' },
  pushAllowed: true,
  ...over,
});

function props(over: Partial<FollowUpsViewProps> = {}): FollowUpsViewProps {
  return {
    data: list(),
    members: MEMBERS,
    onStatus: jest.fn(),
    onOwner: jest.fn(),
    onDescription: jest.fn(),
    onAccept: jest.fn(),
    onDismiss: jest.fn(),
    onAdd: jest.fn(),
    onPush: jest.fn(),
    ...over,
  };
}
const html = (p: FollowUpsViewProps): string => renderToStaticMarkup(<FollowUpsView {...p} />);

// ---- a tiny element-tree walker for the clicks -------------------------------
type El = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; disabled?: boolean }>;

function expand(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!React.isValidElement(node)) return node;
  const el = node as El;
  // InfoTip holds its own state (a reducer) and has no click this walker drives; it stays opaque.
  if (el.type === InfoTip) return null;
  if (typeof el.type === 'function') {
    return expand((el.type as (p: unknown) => React.ReactNode)(el.props));
  }
  // `Button` and `IconButton` are forwardRef components (specs/20261018-ui-overhaul): an object with a `render` function, not a function.
  const fwd = el.type as unknown as { $$typeof?: symbol; render?: (p: unknown, r: unknown) => React.ReactNode };
  if (fwd && typeof fwd === 'object' && fwd.$$typeof === Symbol.for('react.forward_ref') && fwd.render) return expand(fwd.render(el.props, null));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf((node as El).props?.children);
}
function buttons(node: React.ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => buttons(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    const el = node as El;
    if (el.type === 'button') out.push(el);
    buttons(el.props.children, out);
  }
  return out;
}
function tree(p: FollowUpsViewProps): React.ReactNode {
  const spy = jest
    .spyOn(React, 'useState')
    .mockImplementation(((init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, jest.fn()]) as never);
  try {
    return expand(<FollowUpsView {...p} />);
  } finally {
    spy.mockRestore();
  }
}
function button(p: FollowUpsViewProps, label: string): El {
  const found = buttons(tree(p)).filter((b) => textOf(b) === label);
  if (found.length !== 1) throw new Error(`expected one "${label}" button, found ${found.length}`);
  return found[0];
}

describe('FollowUpsView: the list', () => {
  it('shows the description, status, owner by name and who added it, and never an id', () => {
    const out = html(props());
    expect(out).toContain('Raise the connection pool limit');
    expect(out).toContain('Added by Dana Ops');
    expect(out).toContain('Sam Rivera');
    expect(out).toContain('In progress');
    expect(out).toContain('Dropped');
    expect(out).not.toContain('c0ffee00');
    // specs/20261018-ui-overhaul T077: the intro is an InfoTip beside the title, closed by default.
    expect(out).toContain('aria-label="About follow-ups"');
    expect(out).not.toContain(FOLLOW_UPS_INTRO);
    expect(FOLLOW_UPS_INTRO).toBe('Jira reports progress here. Landfall never edits tickets.');
  });

  it('says so when there are none, and keeps the add form', () => {
    const out = html(props({ data: list({ followUps: [] }) }));
    expect(out).toContain(FOLLOW_UPS_EMPTY);
    expect(out).toContain('Add a follow-up');
  });

  it('adds with a design-system button: small, primary, a submit, off while the text is empty and busy while it saves', () => {
    const idle = html(props({ data: list({ followUps: [] }) }));
    const add = /<button[^>]*>Add<\/button>/.exec(idle)?.[0] ?? '';
    expect(add).toContain('type="submit"');
    expect(add).toContain('class="ds-btn ds-btn--primary ds-btn--sm"');
    expect(add).toContain('disabled=""');
    expect(add).not.toContain('aria-busy');
    const saving = /<button[^>]*>Add<\/button>/.exec(html(props({ data: list({ followUps: [] }), busy: true })))?.[0] ?? '';
    expect(saving).toContain('aria-busy="true"');
    expect(saving).toContain('disabled=""');
  });

  it('is text only: markup in a description is escaped', () => {
    const out = html(props({ data: list({ followUps: [{ ...FU, description: '<img src=x onerror=alert(1)>' }] }) }));
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('a dropped follow-up offers neither Drop nor Create in Jira', () => {
    const p = props({ data: list({ followUps: [{ ...FU, status: 'dropped' }] }) });
    const labels = buttons(tree(p)).map(textOf);
    expect(labels).not.toContain('Drop');
    expect(labels).not.toContain('Create in Jira');
    expect(html(p)).toContain('fu-row--dropped');
  });

  it('Drop sets the status to dropped', () => {
    const p = props();
    button(p, 'Drop').props.onClick?.();
    expect(p.onStatus).toHaveBeenCalledWith(FU.followUpId, 'dropped');
  });
});

describe('FollowUpsView: candidates', () => {
  it('lists the room suggestions', () => {
    const out = html(props({ data: list({ candidates: [CANDIDATE] }) }));
    expect(out).toContain('Suggested by the room');
    expect(out).toContain('Add a saturation alert');
  });

  it('Accept and Dismiss hand the candidate back', () => {
    const p = props({ data: list({ candidates: [CANDIDATE] }) });
    button(p, 'Accept').props.onClick?.();
    expect(p.onAccept).toHaveBeenCalledWith(CANDIDATE);
    button(p, 'Dismiss').props.onClick?.();
    expect(p.onDismiss).toHaveBeenCalledWith(CANDIDATE);
  });

  it('no candidates, no candidates block', () => {
    expect(html(props())).not.toContain('Suggested by the room');
  });
});

describe('FollowUpsView: Create in Jira (T014)', () => {
  it('is available when allowed, and a click asks for that follow-up only', () => {
    const p = props();
    const b = button(p, 'Create in Jira');
    expect(b.props.disabled).toBeFalsy();
    b.props.onClick?.();
    expect(p.onPush).toHaveBeenCalledWith(FU.followUpId);
  });

  it.each(['not-connected', 'write-disabled', 'practice-room'] as const)('blocked (%s): disabled, with the reason in words', (reason) => {
    const p = props({ data: list({ pushAllowed: false, pushBlockedReason: reason }) });
    expect(button(p, 'Create in Jira').props.disabled).toBe(true);
    expect(html(p)).toContain(BLOCKED_COPY[reason]);
  });

  it('while the ticket is being created the button says so and is disabled', () => {
    const p = props({ pushing: new Set([FU.followUpId]) });
    expect(button(p, 'Creating in Jira…').props.disabled).toBe(true);
  });

  it('a failed attempt shows its reason and the button stays available to retry', () => {
    const p = props({ errors: { [FU.followUpId]: 'The ticket could not be created: Jira said no' } });
    expect(html(p)).toContain('The ticket could not be created: Jira said no');
    expect(button(p, 'Create in Jira').props.disabled).toBeFalsy();
  });

  it('a linked follow-up shows the key as a link, the Jira status and when it was checked, and no button', () => {
    const p = props({ data: list({ followUps: [LINKED] }) });
    const out = html(p);
    expect(out).toContain('href="https://acme.atlassian.net/browse/OPS-12"');
    expect(out).toContain('>OPS-12<');
    expect(out).toContain('Jira: In Progress (checked 14:05)');
    expect(buttons(tree(p)).map(textOf)).not.toContain('Create in Jira');
  });

  it('linked but not yet checked says it was created', () => {
    const bare: FollowUpView = { ...LINKED };
    delete bare.external;
    expect(html(props({ data: list({ followUps: [bare] }) }))).toContain('Created in Jira.');
  });

  it('an unavailable ticket says so, with the reason', () => {
    const out = html(props({ data: list({ followUps: [{ ...LINKED, external: { ...LINKED.external!, unavailable: 'not-found' } }] }) }));
    expect(out).toContain(UNAVAILABLE_COPY['not-found']);
  });

  it('a link that is not http(s) is shown as text, not as a link', () => {
    const out = html(props({ data: list({ followUps: [{ ...LINKED, link: { ...LINKED.link!, issueUrl: 'javascript:alert(1)' } }] }) }));
    expect(out).not.toContain('javascript:');
    expect(out).toContain('OPS-12');
  });
});

describe('copy and helpers', () => {
  it('checkedAtLabel reads as a local HH:MM and tolerates nonsense', () => {
    expect(checkedAtLabel(new Date(2026, 9, 17, 9, 3).toISOString())).toBe('checked 09:03');
    expect(checkedAtLabel('not a date')).toBe('');
  });

  it('no em dashes in any shown copy', () => {
    const all = [FOLLOW_UPS_INTRO, FOLLOW_UPS_EMPTY, ...Object.values(BLOCKED_COPY), ...Object.values(UNAVAILABLE_COPY)].join(' ');
    expect(all).not.toMatch(/[—–]/);
  });

  it('a section notice appears', () => {
    expect(html(props({ notice: 'The follow-up could not be added: boom' }))).toContain('The follow-up could not be added: boom');
  });
});

// landfalls-ai/landfall#2408: the server refuses every follow-up write for a viewer. The list and the room's
// suggestions read the same; status, owner and Create in Jira stay in view, disabled with the reason; Edit, Drop,
// Accept, Dismiss and the add form are not drawn.
describe('FollowUpsView for a viewer', () => {
  const withBoth = (over: Partial<FollowUpsViewProps> = {}): FollowUpsViewProps =>
    props({ data: list({ candidates: [CANDIDATE] }), ...over });
  const tags = (markup: string, tag: string): string[] => markup.match(new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'g')) ?? [];

  it('keeps the list and the suggestions readable, disables what stays, and draws no write control', () => {
    const viewer = html(withBoth({ readOnly: true }));
    expect(viewer).toContain('Raise the connection pool limit');
    expect(viewer).toContain('Added by Dana Ops');
    expect(viewer).toContain('Sam Rivera');
    expect(viewer).toContain('Suggested by the room');
    expect(viewer).toContain('Add a saturation alert');
    for (const gone of ['>Edit<', '>Drop<', '>Accept<', '>Dismiss<', 'Add a follow-up', 'type="submit"']) {
      expect(viewer).not.toContain(gone);
    }
    // Status and Owner: in view, disabled, with the reason.
    const selects = tags(viewer, 'select');
    expect(selects).toHaveLength(2);
    for (const select of selects) {
      expect(select).toContain('disabled=""');
      expect(select).toContain(`title="${READ_ONLY_HINT}"`);
    }
    // Create in Jira: in view, disabled, with the reason, even though pushing is otherwise allowed.
    const jira = tags(viewer, 'button').find((b) => b.includes(`title="${READ_ONLY_HINT}"`)) ?? '';
    expect(viewer).toContain('Create in Jira');
    expect(jira).toContain('disabled=""');
    expect(viewer).toContain('data-testid="followups-read-only"');
  });

  it('a responder gets every one of those controls, so the viewer case means something', () => {
    const writer = html(withBoth());
    for (const present of ['>Edit<', '>Drop<', '>Accept<', '>Dismiss<', 'Add a follow-up', 'Create in Jira']) {
      expect(writer).toContain(present);
    }
    for (const select of tags(writer, 'select')) expect(select).not.toContain('disabled');
    expect(writer).not.toContain(READ_ONLY_HINT);
    expect(writer).not.toContain('followups-read-only');
  });
});
