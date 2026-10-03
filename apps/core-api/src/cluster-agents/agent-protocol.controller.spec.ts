// agent-protocol.controller.spec.ts: specs/20261003-020000-k8s-cluster-agent (S4). A held
// poll ends early only when the agent really went away: the response closing before it
// finished. A response that closes after finishing (the normal end) aborts nothing.
import { EventEmitter } from 'node:events';
import { abortOf } from './agent-protocol.controller';

function fakeResponse() {
  const res = new EventEmitter() as EventEmitter & { writableFinished: boolean };
  res.writableFinished = false;
  return res;
}

describe('abortOf', () => {
  it('aborts when the response closes before it finished, and runs every waiting handler once', () => {
    const res = fakeResponse();
    const abort = abortOf(res);
    const handler = jest.fn();
    abort.onAbort(handler);
    expect(abort.aborted).toBe(false);
    res.emit('close');
    expect(abort.aborted).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    const late = jest.fn();
    abort.onAbort(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('does not abort on the close that follows a finished response', () => {
    const res = fakeResponse();
    const abort = abortOf(res);
    res.writableFinished = true;
    res.emit('close');
    expect(abort.aborted).toBe(false);
  });
});
