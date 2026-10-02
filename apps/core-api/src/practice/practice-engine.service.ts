// practice-engine.service.ts — Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The ONE place the product talks to a demo run's sandbox. A scenario
// (`@landfall/simulation` `practice`) never builds its own clients: it is handed a
// `PracticeIo` bound to the run's own LocalStack account (the access key IS the
// account id, so two runs cannot see each other's metrics, logs or network), and
// this service is what builds that, runs one scenario call against it, and closes
// it again. Nothing is kept between calls: the scenario's whole state is the JSON
// the caller stores on the run.
//
// Two addresses, deliberately:
//   - the ENGINE endpoint (`PRACTICE_ENGINE_ENDPOINT_URL`) is how this server
//     reaches the sandbox. In AWS it is the container's own network address, so
//     the tick job stays off the public edge and its rate limit.
//   - the PUBLIC endpoint (`DEMO_AWS_ENDPOINT_URL`) is what people paste into a
//     terminal and what the room's data source is configured with.
// When no engine endpoint is set the public one is used for both, paced for an
// edge that counts requests per address.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { practice } from '@landfall/simulation';

/** What the engine needs to know about a run to reach its sandbox. */
export interface RunSandbox {
  sandboxAccountId: string;
  bucket: string;
}

/** LocalStack accepts any secret; the account id is what scopes a run. */
export const SANDBOX_SECRET = 'test' as const;

/** How long one scenario call may take before it is abandoned. */
export const PREPARE_TIMEOUT_MS = 100_000;
export const TICK_TIMEOUT_MS = 15_000;
export const CLEANUP_TIMEOUT_MS = 60_000;
/** How long the sandbox has to say which services it runs, inside the build's own timeout. */
export const DETECT_TIMEOUT_MS = 5_000;

class EngineTimeout extends Error {
  constructor(what: string, ms: number) {
    super(`${what} did not finish within ${Math.round(ms / 1000)} seconds`);
  }
}

@Injectable()
export class PracticeEngineService {
  private readonly logger = new Logger(PracticeEngineService.name);

  constructor(private readonly config: AppConfigService) {}

  /** How a person, or the room's data source, reaches this run's sandbox. */
  publicAccess(accountId: string): practice.SandboxAccess {
    const sandbox = this.config.demoSandbox;
    return { endpoint: sandbox.endpoint, region: sandbox.region, accessKeyId: accountId, secretAccessKey: SANDBOX_SECRET };
  }

  /** How this server reaches it. */
  private engineAccess(accountId: string): practice.SandboxAccess {
    return { ...this.publicAccess(accountId), endpoint: this.config.practiceEngineEndpoint };
  }

  /**
   * Inside the sandbox's own network there is no edge limit. Through the public
   * address there is (60 requests per 10 seconds per address, shared with nobody
   * else from this server), so the engine keeps well under it and retries a
   * throttled call instead of failing the run.
   */
  private pacing(): typeof practice.INTERNAL_PACING {
    if (this.config.practiceEngineEndpoint !== this.config.demoSandbox.endpoint) return practice.INTERNAL_PACING;
    return { ...practice.INTERNAL_PACING, maxPerWindow: 30, windowMs: 10_000, minGapMs: 50, maxAttempts: 5, baseBackoffMs: 1_000, maxBackoffMs: 8_000 };
  }

  private open(run: RunSandbox, ec2: boolean): practice.PracticeIoHandle {
    return practice.createPracticeIo(this.engineAccess(run.sandboxAccountId), {
      ec2,
      pacing: this.pacing(),
      log: (line) => this.logger.debug(line),
    });
  }

  /**
   * One scenario call against a freshly opened sandbox client, closed afterwards
   * whatever happens. EVERYTHING the call does to the sandbox is inside the one
   * timeout, deciding whether the sandbox has EC2 included (`ec2` may be a
   * question that itself asks the sandbox).
   */
  private async withSandbox<T>(what: string, run: RunSandbox, ec2: boolean | (() => Promise<boolean>), timeoutMs: number, fn: (io: practice.PracticeIo) => Promise<T>): Promise<T> {
    let io: practice.PracticeIoHandle | undefined;
    let abandoned = false;
    let timer: NodeJS.Timeout | undefined;
    const work = (async (): Promise<T> => {
      const useEc2 = typeof ec2 === 'function' ? await ec2() : ec2;
      // The timeout fired while the question was still open: do not open a client nobody will close.
      if (abandoned) throw new EngineTimeout(what, timeoutMs);
      io = this.open(run, useEc2);
      return fn(io);
    })();
    try {
      return await Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new EngineTimeout(what, timeoutMs)), timeoutMs);
        }),
      ]);
    } finally {
      abandoned = true;
      if (timer) clearTimeout(timer);
      // The abandoned work may still reject later; it has been answered for already.
      work.catch(() => undefined);
      // Closing the clients also ends whatever an abandoned call still had in flight.
      io?.destroy();
    }
  }

  /** Whether the sandbox has the EC2 service. Its own short limit, so a sandbox that hangs here reads as "no". */
  private async hasEc2(): Promise<boolean> {
    const mode = await practice.detectNetworkMode(this.config.practiceEngineEndpoint, (url) => fetch(url, { signal: AbortSignal.timeout(DETECT_TIMEOUT_MS) }));
    return mode === 'ec2';
  }

  /** Build the run's sandbox: its resources, the broken state and an hour of history. */
  async prepare(scenario: practice.AnyPracticeScenario, run: RunSandbox, now: number, seed: number): Promise<practice.PracticeState> {
    // Real network resources only where the sandbox has the EC2 service; a scenario
    // that wants them falls back to its own stand-in (a file in the run's bucket).
    // The question is asked inside the build's own timeout.
    const ec2 = scenario.usesEc2 ? () => this.hasEc2() : false;
    return this.withSandbox('Building the sandbox', run, ec2, PREPARE_TIMEOUT_MS, (io) => scenario.prepare(io, { now, seed, bucket: run.bucket }));
  }

  /** Read what people changed, write what happened since the last tick. */
  tick(scenario: practice.AnyPracticeScenario, run: RunSandbox, state: practice.PracticeState, now: number): Promise<practice.PracticeState> {
    // The EC2 client is always offered to a scenario that can use it: whether the
    // run's network lives in EC2 was decided at prepare and is in its state, and a
    // run that keeps its routes in a file never asks for the client.
    return this.withSandbox('A simulation tick', run, scenario.usesEc2, TICK_TIMEOUT_MS, (io) => scenario.tick(io, state, now));
  }

  /**
   * Remove what the run created. Never throws, and safe to repeat. The scenario
   * tries every step (once more when one throws) and reports what it could not
   * remove, which is logged here. A run whose sandbox was never fully built has no
   * state to clean from: the scenario then removes whatever a build that stopped
   * partway may have left, found by name in the run's own account. A run whose
   * scenario has left the catalog has only its bucket removed.
   */
  async cleanup(scenario: practice.AnyPracticeScenario | undefined, run: RunSandbox, state: practice.PracticeState | null): Promise<void> {
    try {
      await this.withSandbox('Cleaning up the sandbox', run, scenario?.usesEc2 ?? false, CLEANUP_TIMEOUT_MS, async (io) => {
        if (scenario && state) await scenario.cleanup(io, state);
        else if (scenario) await scenario.cleanupPartial(io, { bucket: run.bucket });
        else await io.deleteBucket(run.bucket);
      });
    } catch (error) {
      this.logger.warn(`demo sandbox cleanup for account ${run.sandboxAccountId} did not complete: ${(error as Error).message}`);
    }
  }
}
