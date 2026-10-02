// practice-engine.service.spec.ts — Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The one place the product talks to a run's sandbox. Pinned here, with scenario
// stand-ins and no network: the two addresses (people use the public one, the
// server its own), that each scenario call gets a sandbox client bound to the
// run's own account and loses it afterwards, and that cleanup never throws.
import type { practice } from '@landfall/simulation';
import { PracticeEngineService, SANDBOX_SECRET } from './practice-engine.service';

const RUN = { sandboxAccountId: '418204776193', bucket: 'demo-7f3a9c21aabb-config' };
const STATE = { v: 1, scenario: 'stub', bucket: RUN.bucket, startedAt: 0 } as practice.PracticeState;

function engine(over: { engineEndpoint?: string } = {}) {
  const config = {
    demoSandbox: { endpoint: 'https://sandbox.example', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' },
    practiceEngineEndpoint: over.engineEndpoint ?? 'http://localstack.internal:4566',
  };
  return new PracticeEngineService(config as never);
}

function scenario(over: Partial<practice.AnyPracticeScenario> & { usesEc2?: boolean } = {}): practice.AnyPracticeScenario {
  return { usesEc2: false, ...over } as practice.AnyPracticeScenario;
}

describe('PracticeEngineService', () => {
  it('people and the room data source get the PUBLIC address, with the run account id as the key', () => {
    expect(engine().publicAccess(RUN.sandboxAccountId)).toEqual({
      endpoint: 'https://sandbox.example',
      region: 'us-east-1',
      accessKeyId: RUN.sandboxAccountId,
      secretAccessKey: 'test',
    });
    expect(SANDBOX_SECRET).toBe('test');
  });

  it('a tick hands the scenario a sandbox client, the stored state and the time, and returns the new state', async () => {
    const seen: { ec2: boolean; state: unknown; now: number }[] = [];
    const next = { ...STATE, solvedAt: 5 };
    const s = scenario({
      tick: async (io: practice.PracticeIo, state: practice.PracticeState, now: number) => {
        seen.push({ ec2: io.ec2 !== undefined, state, now });
        return next;
      },
    });
    expect(await engine().tick(s, RUN, STATE, 1234)).toBe(next);
    expect(seen).toEqual([{ ec2: false, state: STATE, now: 1234 }]);
  });

  it('a scenario that can use real network resources is always offered the EC2 client on a tick', async () => {
    let offered = false;
    const s = scenario({
      usesEc2: true,
      tick: async (io: practice.PracticeIo, state: practice.PracticeState) => {
        offered = io.ec2 !== undefined;
        return state;
      },
    });
    await engine().tick(s, RUN, STATE, 1);
    expect(offered).toBe(true);
  });

  it('a scenario error on a tick reaches the caller, which decides to skip the tick', async () => {
    const s = scenario({ tick: async () => Promise.reject(new Error('ECONNREFUSED')) });
    await expect(engine().tick(s, RUN, STATE, 1)).rejects.toThrow('ECONNREFUSED');
  });

  it('prepare builds on the run own bucket, without asking for EC2 when the scenario does not use it', async () => {
    const calls: unknown[] = [];
    const s = scenario({
      prepare: async (io: practice.PracticeIo, opts: practice.PrepareOptions) => {
        calls.push({ ec2: io.ec2 !== undefined, opts });
        return STATE;
      },
    });
    expect(await engine().prepare(s, RUN, 1000, 7)).toBe(STATE);
    expect(calls).toEqual([{ ec2: false, opts: { now: 1000, seed: 7, bucket: RUN.bucket } }]);
  });

  it('cleanup runs the scenario own cleanup and never throws, whatever it does', async () => {
    const cleaned: unknown[] = [];
    const ok = scenario({ cleanup: async (_io: practice.PracticeIo, state: practice.PracticeState) => void cleaned.push(state) });
    await expect(engine().cleanup(ok, RUN, STATE)).resolves.toBeUndefined();
    expect(cleaned).toEqual([STATE]);

    const broken = scenario({ cleanup: async () => Promise.reject(new Error('sandbox is down')) });
    await expect(engine().cleanup(broken, RUN, STATE)).resolves.toBeUndefined();
  });
});
