// voice-partial-no-text-log.spec.ts — feature 048, T014 / plan §Risks row 1.
// publishVoicePartial's failure path is best-effort (a broadcast failure must
// never fail the HTTP request that produced it), but the log line it emits on
// failure must NEVER carry the partial's text: the text is live, unpersisted
// speech, and a log line would be a durable copy of exactly what this feature
// promises never to durably record.
import { Logger } from '@nestjs/common';
import type { VoicePartial } from '@landfall/voice';
import { RealtimePublisher } from './realtime.publisher';

describe('RealtimePublisher.publishVoicePartial (048)', () => {
  it('does not throw and does not log the text when the broadcast fails', () => {
    const publisher = new RealtimePublisher();
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const secretText = 'THIS-TEXT-MUST-NEVER-APPEAR-IN-A-LOG-LINE';
    const partial: VoicePartial & { engine: string } = {
      utteranceId: 'u1',
      revision: 1,
      speaker: 'alice',
      startMs: 0,
      endMs: 1000,
      text: secretText,
      lang: 'en',
      engine: 'mock-stream',
    };

    // Bind a fake server whose `.to().emit()` throws, to exercise the catch path.
    publisher.bind({
      to: () => ({
        emit: () => {
          throw new Error('boom');
        },
      }),
    } as never);

    expect(() => publisher.publishVoicePartial('tenant-1', 'incident-1', partial)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const loggedMessage = warnSpy.mock.calls[0]?.[0] as string;
    expect(loggedMessage).not.toContain(secretText);
    expect(loggedMessage).toContain('u1');

    warnSpy.mockRestore();
  });

  it('is a no-op (no throw) when no server is bound yet', () => {
    const publisher = new RealtimePublisher();
    const partial: VoicePartial & { engine: string } = {
      utteranceId: 'u1',
      revision: 1,
      speaker: 'alice',
      startMs: 0,
      endMs: 1000,
      text: 'hello',
      lang: 'en',
      engine: 'mock-stream',
    };
    expect(() => publisher.publishVoicePartial('tenant-1', 'incident-1', partial)).not.toThrow();
  });
});
