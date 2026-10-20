// useOnCallSchedule: the room's on-call schedule, and the one POST it sends when the room opens
// (landfalls-ai/landfall#2408). The server refuses that POST for a viewer, so a viewer's room does not send
// it and their console stays clean; a member's room still does.
//
// There is no jsdom here, so effects do not run in a string render. `useEffect` is replaced by a call at
// render time, which runs the hook's real effect against the real query client with the API mocked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  return { ...actual, useEffect: (effect: () => void) => void effect() };
});
jest.mock('../../api/oncall', () => ({
  getOnCallScheduleResolution: jest.fn(async () => ({ resolution: { outcome: 'no-coverage', current: null, next: null }, handoffWarning: null })),
  resolveOnCallSchedule: jest.fn(async () => ({ outcome: 'no-coverage', current: null, next: null })),
}));

import { resolveOnCallSchedule } from '../../api/oncall';
import { useOnCallSchedule } from './useOnCallSchedule';

function Probe({ readOnly }: { readOnly: boolean }): null {
  useOnCallSchedule('acme', 'inc-1', { readOnly });
  return null;
}

async function open(readOnly: boolean): Promise<void> {
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Probe readOnly={readOnly} />
    </QueryClientProvider>,
  );
  // The mutation reaches its function a few microtasks after `mutate`.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => jest.clearAllMocks());

describe('useOnCallSchedule on open', () => {
  it('does not send the live resolve for a viewer', async () => {
    await open(true);
    expect(resolveOnCallSchedule).not.toHaveBeenCalled();
  });

  it('sends it once for a member who may write, so the viewer case means something', async () => {
    await open(false);
    expect(resolveOnCallSchedule).toHaveBeenCalledTimes(1);
    expect(resolveOnCallSchedule).toHaveBeenCalledWith('acme', 'inc-1');
  });
});
