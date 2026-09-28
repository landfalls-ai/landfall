// useSharedLayout.test.tsx: feature 20260921-190000 (shared canvas wall),
// research.md R15. `layoutAdoption.test.ts` proves the transition table as
// pure functions; nothing there proves the HOOK routes an edit through it.
// Deleting `claim('arrange')` from `move` left every suite green, which is
// what this file closes.
//
// No jsdom in this repo, so the hook runs inside a probe component rendered
// with `renderToStaticMarkup`, and the test keeps the object the hook
// returned. Calling its handlers afterwards runs the real closures over the
// adoption record that render read. A state setter on a server-rendered
// component is a no-op, so what each call leaves behind is read from storage,
// which is where the next render (the next page load, or the next share
// arriving) reads it from too. Effects never run on the server, so nothing in
// storage here was written by an effect: every write below is the edit's own.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSharedLayout, type SharedLayoutApi } from './useSharedLayout';
import { adoptionKey, saveAdoption, type LayoutAdoption } from '../state/layoutAdoption';
import { layoutKey, loadLayout } from '../state/canvasLayout';
import type { IncidentEvent } from '../../api/incidents';

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const SCOPE = 'shared';
const ADOPTION = adoptionKey(SLUG, INCIDENT, SCOPE);
const IDS = ['a', 'b', 'c'] as const;

const own = (seq: number): LayoutAdoption => ({ v: 1, state: 'own', seq });
const following = (seq: number): LayoutAdoption => ({ v: 1, state: 'following', seq });

function shareBy(displayName: string, seq: number, order: string[]): IncidentEvent {
  return { seq, type: 'canvas.layout.saved', payload: { scope: SCOPE, layout: { v: 1, order, size: {} }, displayName } };
}

/** Render the hook once and hand back what it returned. */
function mount(events: IncidentEvent[] = []): SharedLayoutApi {
  let api: SharedLayoutApi | undefined;
  function Probe(): null {
    api = useSharedLayout(SLUG, INCIDENT, SCOPE, events);
    return null;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>,
  );
  if (!api) throw new Error('the probe never rendered the hook');
  return api;
}

/** The adoption record as storage holds it, `null` when nothing was written. */
function storedAdoption(): unknown {
  const raw = window.localStorage.getItem(ADOPTION);
  return raw === null ? null : JSON.parse(raw);
}

beforeEach(() => window.localStorage.clear());

describe('useSharedLayout: an edit on an untouched wall makes it the viewer\'s own', () => {
  it('a drag', () => {
    mount().move(IDS, 'a', 'c');
    expect(storedAdoption()).toEqual(own(-1));
    // The drag itself still lands.
    expect(loadLayout(layoutKey(SLUG, INCIDENT, SCOPE)).order).toEqual(['b', 'c', 'a']);
  });

  it('a resize', () => {
    mount().resize('b', { span: 2 });
    expect(storedAdoption()).toEqual(own(-1));
    expect(loadLayout(layoutKey(SLUG, INCIDENT, SCOPE)).size).toEqual({ b: { span: 2 } });
  });

  it('a reset', () => {
    mount().reset();
    expect(storedAdoption()).toEqual(own(-1));
  });

  it('hiding, showing, pinning or unpinning a card (noteCurated)', () => {
    mount().noteCurated();
    expect(storedAdoption()).toEqual(own(-1));
  });

  it('no edit writes nothing: an untouched wall stays unset, free to follow a share', () => {
    const api = mount();
    api.order(IDS);
    api.sizeOf('a');
    api.snapshot(IDS);
    expect(storedAdoption()).toBeNull();
    expect(window.localStorage.getItem(layoutKey(SLUG, INCIDENT, SCOPE))).toBeNull();
  });
});

describe('useSharedLayout: an edit by a viewer already following a share', () => {
  it('a drag stops following, at the seq they were following, so only a newer share is offered', () => {
    saveAdoption(ADOPTION, following(5));
    mount().move(IDS, 'a', 'c');
    expect(storedAdoption()).toEqual(own(5));
  });

  it('a resize stops following too', () => {
    saveAdoption(ADOPTION, following(5));
    mount().resize('a', { span: 2 });
    expect(storedAdoption()).toEqual(own(5));
  });

  it('hiding, showing, pinning or unpinning leaves them following: a share never touches those', () => {
    saveAdoption(ADOPTION, following(5));
    mount().noteCurated();
    expect(storedAdoption()).toEqual(following(5));
  });
});

describe('useSharedLayout: a viewer who already owns their wall', () => {
  it('keeps the seq they last saw through any edit', () => {
    saveAdoption(ADOPTION, own(7));
    const api = mount();
    api.move(IDS, 'a', 'c');
    api.resize('a', { span: 2 });
    api.noteCurated();
    expect(storedAdoption()).toEqual(own(7));
  });
});

describe('useSharedLayout: the share that arrives after an edit', () => {
  it('is offered to a viewer who dragged first, and their order stays on screen', () => {
    mount().move(IDS, 'a', 'c');
    // Maya shares while the room is open: the next render reads what the drag left.
    const api = mount([shareBy('Maya', 12, ['a', 'b', 'c'])]);
    expect(api.pendingShare).toEqual({ seq: 12, sharedBy: 'Maya' });
    expect(api.order(IDS)).toEqual(['b', 'c', 'a']);
  });

  it('is offered to a viewer who only hid a card first', () => {
    mount().noteCurated();
    expect(mount([shareBy('Maya', 12, ['c', 'b', 'a'])]).pendingShare).toEqual({ seq: 12, sharedBy: 'Maya' });
  });

  it('is not offered to a viewer who never touched their wall: they follow it', () => {
    expect(mount([shareBy('Maya', 12, ['c', 'b', 'a'])]).pendingShare).toBeNull();
  });
});
