// attention-surface.spec.ts — the badge/notification reducer
// (specs/20260914-090029-edge-desktop-parity, T058; panel-navigation §4).
import { INITIAL_ATTENTION_STATE, reduceAttention } from '../src/panel/attention-surface';
import { applicationMenuTemplate, VIEW_DESTINATIONS, type MenuItemSpec } from '../src/panel/app-menu';

const vote = (proposalId: string) => ({ incidentId: 'i1', slug: 'acme', proposalId, statement: `Proposal ${proposalId}` });

describe('reduceAttention', () => {
  it('a new item → one notification, badge set; the same item next tick → none', () => {
    const first = reduceAttention(INITIAL_ATTENTION_STATE, { votesWaiting: [vote('p1')], urgentDeliveries: 0 }, () => 'Acme 42');
    expect(first.badge).toBe('1');
    expect(first.badgeChanged).toBe(true);
    expect(first.notifications).toEqual([
      { key: 'i1:p1', title: 'Acme 42 — your vote is needed', body: 'Proposal p1', incidentId: 'i1', slug: 'acme' },
    ]);
    const second = reduceAttention(first.next, { votesWaiting: [vote('p1')], urgentDeliveries: 0 });
    expect(second.notifications).toEqual([]);
    expect(second.badgeChanged).toBe(false);
  });

  it('badge counts votes plus surfacing deliveries, and clears at zero', () => {
    const one = reduceAttention(INITIAL_ATTENTION_STATE, { votesWaiting: [vote('p1'), vote('p2')], urgentDeliveries: 3 });
    expect(one.badge).toBe('5');
    const zero = reduceAttention(one.next, { votesWaiting: [], urgentDeliveries: 0 });
    expect(zero.badge).toBe('');
    expect(zero.badgeChanged).toBe(true);
    // A vote that comes back later is new again.
    const again = reduceAttention(zero.next, { votesWaiting: [vote('p1')], urgentDeliveries: 0 });
    expect(again.notifications).toHaveLength(1);
  });

  it('never puts a raw incident id in the title', () => {
    const fx = reduceAttention(INITIAL_ATTENTION_STATE, { votesWaiting: [vote('p1')], urgentDeliveries: 0 });
    expect(fx.notifications[0]!.title).toBe('An incident — your vote is needed');
    expect(fx.notifications[0]!.title).not.toContain('i1');
  });
});

describe('applicationMenuTemplate (T053; panel-navigation §3)', () => {
  const calls: string[] = [];
  const actions = {
    navigate: (d: { page: string }) => calls.push(`nav:${d.page}`),
    back: () => calls.push('back'),
    openExternal: (url: string) => calls.push(`open:${url}`),
  };
  const labels = (items: MenuItemSpec[]): string[] => items.map((i) => i.label ?? i.role ?? i.type ?? '?');

  it('has the five menus, View carries ⌘1–⌘8 in web order plus Back ⌘[', () => {
    const menu = applicationMenuTemplate({ page: 'home', admin: true, signedIn: true, canGoBack: true, dev: false }, actions);
    expect(labels(menu)).toEqual(['Landfall Edge', 'editMenu', 'View', 'windowMenu', 'help']);
    const view = menu[2]!.submenu!;
    expect(view.slice(0, 8).map((i) => [i.label, i.accelerator])).toEqual(
      VIEW_DESTINATIONS.map((d, i) => [d.label, `CmdOrCtrl+${i + 1}`]),
    );
    expect(view.find((i) => i.label === 'Back')?.accelerator).toBe('CmdOrCtrl+[');
    expect(view.some((i) => i.role === 'reload')).toBe(false);
    expect(menu[0]!.submenu!.find((i) => i.label === 'Settings…')?.accelerator).toBe('CmdOrCtrl+,');
    expect(menu[0]!.submenu!.some((i) => i.role === 'quit')).toBe(true);
  });

  it('Settings is disabled for a non-admin, org items for a guest, Back when nothing to go back to', () => {
    const member = applicationMenuTemplate({ page: 'home', admin: false, signedIn: true, canGoBack: false, dev: false }, actions);
    const view = member[2]!.submenu!;
    expect(view.find((i) => i.label === 'Settings')?.enabled).toBe(false);
    expect(view.find((i) => i.label === 'Your settings')?.enabled).toBe(true);
    expect(view.find((i) => i.label === 'Back')?.enabled).toBe(false);
    const guest = applicationMenuTemplate({ page: 'attach', admin: false, signedIn: false, canGoBack: false, dev: true }, actions);
    const gv = guest[2]!.submenu!;
    expect(gv.find((i) => i.label === 'Home')?.enabled).toBe(false);
    expect(gv.find((i) => i.label === 'Attach')?.enabled).toBe(true);
    expect(gv.some((i) => i.role === 'reload')).toBe(true);
  });

  it('items route to the injected actions', () => {
    calls.length = 0;
    const menu = applicationMenuTemplate({ page: 'home', admin: true, signedIn: true, canGoBack: true, dev: false }, actions);
    const view = menu[2]!.submenu!;
    view.find((i) => i.label === 'Company second brain')!.click!();
    view.find((i) => i.label === 'Back')!.click!();
    menu[4]!.submenu!.find((i) => i.label === 'Landfall Docs')!.click!();
    expect(calls).toEqual(['nav:grandbo', 'back', 'open:https://docs.landfalls.ai/edge']);
  });
});
