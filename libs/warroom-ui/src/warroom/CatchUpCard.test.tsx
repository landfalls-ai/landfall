import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CatchUpView } from '../api/catchUp';
import { CatchUpCard } from './CatchUpCard';
import { CatchUpSections } from './CatchUpSections';
import { catchUpKey } from './hooks/useCatchUp';
import { clearCatchUpDismissed, readCatchUpDismissed, writeCatchUpDismissed } from './state/catchUpDismissed';

const SECTION_EMPTY = { items: [], more: 0 };

const VIEW: CatchUpView = {
  title: 'Checkout errors',
  asOf: '2026-10-17T10:30:00.000Z',
  asOfSeq: 12,
  audience: 'room',
  pagesIncluded: true,
  empty: false,
  known: { items: [{ seq: 3, text: 'The cache tier is saturated', kind: 'established' }], more: 2 },
  tried: { items: [{ seq: 5, text: 'Restarted the pool', by: 'Maya', kind: 'applied' }], more: 0 },
  pending: { items: [{ seq: 8, text: 'Maybe a bad deploy', kind: 'unconfirmed' }], more: 0 },
};

function mount(view: CatchUpView | undefined, opts: { incidentOpen?: boolean; headSeq?: number } = {}): string {
  const client = new QueryClient();
  const headSeq = opts.headSeq ?? 12;
  if (view) client.setQueryData(catchUpKey('acme', 'inc-1', headSeq), view);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <CatchUpCard slug="acme" incidentId="inc-1" headSeq={headSeq} incidentOpen={opts.incidentOpen} />
    </QueryClientProvider>,
  );
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
}

describe('CatchUpCard', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true });
  });
  afterAll(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
  });

  it('renders Known, Tried and Pending with the unconfirmed label, the more line and a dismiss control', () => {
    const html = mount(VIEW);
    expect(html).toContain('Known');
    expect(html).toContain('Tried');
    expect(html).toContain('Pending');
    expect(html).toContain('The cache tier is saturated');
    expect(html).toContain('Restarted the pool');
    expect(html).toContain('unconfirmed');
    expect(html).toContain('and 2 more');
    expect(html).toContain('as of ');
    expect(html).toContain('Dismiss');
    expect(html).not.toContain('—');
  });

  it('renders nothing when the view is empty', () => {
    const html = mount({ ...VIEW, empty: true, known: SECTION_EMPTY, tried: SECTION_EMPTY, pending: SECTION_EMPTY });
    expect(html).toBe('');
  });

  it('renders nothing before the view has loaded', () => {
    expect(mount(undefined)).toBe('');
  });

  it('renders nothing when the incident is not open', () => {
    expect(mount(VIEW, { incidentOpen: false })).toBe('');
  });

  it('shows only the compact reopen control once dismissed', () => {
    writeCatchUpDismissed('inc-1', 12);
    const html = mount(VIEW);
    expect(html).toContain('Catch up');
    expect(html).not.toContain('The cache tier');
  });

  it('dismissal persists and can be cleared', () => {
    expect(readCatchUpDismissed('inc-1')).toBeNull();
    writeCatchUpDismissed('inc-1', 12);
    expect(readCatchUpDismissed('inc-1')).toBe(12);
    clearCatchUpDismissed('inc-1');
    expect(readCatchUpDismissed('inc-1')).toBeNull();
  });

  it('storage that throws means not dismissed', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
      configurable: true,
    });
    expect(readCatchUpDismissed('inc-1')).toBeNull();
    expect(() => writeCatchUpDismissed('inc-1', 1)).not.toThrow();
  });
});

describe('CatchUpSections', () => {
  it('uses a custom pending title and the empty wording', () => {
    const html = renderToStaticMarkup(
      <CatchUpSections view={{ ...VIEW, pending: SECTION_EMPTY }} pendingTitle="Still open at resolution" />,
    );
    expect(html).toContain('Still open at resolution');
    expect(html).toContain('Nothing recorded yet.');
  });

  it('renders item text as text, never markup', () => {
    const html = renderToStaticMarkup(
      <CatchUpSections
        view={{ ...VIEW, known: { items: [{ seq: 1, text: '<img src=x onerror=alert(1)>', kind: 'established' }], more: 0 } }}
      />,
    );
    expect(html).not.toContain('<img');
  });
});
