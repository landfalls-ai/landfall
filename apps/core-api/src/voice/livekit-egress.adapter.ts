// livekit-egress.adapter.ts — the real recording-egress adapter (2026-09-19,
// specs/20260919-voice-passive-presence): a LiveKit Room Composite Egress job
// (audio only) mixing every participant's published microphone server-side
// into one file, uploaded straight to the platform's own S3-compatible
// object store — no browser ever uploads audio bytes. Sibling to
// livekit-media.adapter.ts: same "chosen by config, never by a credential's
// presence" rule (SC-011), same "one file, this repo's only real-SDK import
// for this concern" boundary.
import { EgressClient, EncodedFileOutput, S3Upload, type EgressInfo } from 'livekit-server-sdk';
import type { EgressAdapter, EgressStartResult, EgressStopResult } from '@landfall/voice';

export interface LiveKitEgressS3Options {
  /** Static credentials — LocalStack only. Real AWS (production) sets
   * `assumeRoleArn` instead and leaves these unset: this instance has no
   * long-lived S3 key of its own to hand Egress (it authenticates via its
   * own IAM role, which a generic S3-compatible client can't use directly). */
  accessKey?: string;
  secret?: string;
  region: string;
  /** Set only to target an S3-compatible endpoint (LocalStack); unset ⇒ real AWS. */
  endpoint?: string;
  bucket: string;
  /** The role Egress assumes via STS for write access to `bucket` — the
   * production path (voice-egress.tf provisions it), using the Egress
   * container's own ambient AWS identity (the EC2 instance role, reached via
   * IMDS) as the base caller. Mutually exclusive with accessKey/secret in
   * practice, never both unset. */
  assumeRoleArn?: string;
}

export interface LiveKitEgressOptions {
  /** The SFU's server API base (LIVEKIT_API_URL, else LIVEKIT_URL). `ws(s)://`
   * is rewritten to `http(s)://`. Only its ORIGIN is used: the SDK resolves
   * `/twirp/...` as an absolute path, so a path here (the browser-facing
   * `wss://<domain>/rtc`) is silently dropped and the call misses LiveKit,
   * which is why production points this at the internal address instead. */
  url: string;
  apiKey: string;
  apiSecret: string;
  s3: LiveKitEgressS3Options;
}

const EGRESS_MP3_FILE_TYPE = 3; // livekit.EncodedFileType.MP3

export class LiveKitEgressAdapter implements EgressAdapter {
  readonly id = 'livekit';
  readonly simulated = false;
  private readonly client: EgressClient;
  private readonly s3: LiveKitEgressS3Options;

  constructor(opts: LiveKitEgressOptions) {
    if (!opts.url || !opts.apiKey || !opts.apiSecret) {
      throw new Error('VOICE_MEDIA_PROVIDER=livekit needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET');
    }
    this.client = new EgressClient(opts.url.replace(/^ws/, 'http'), opts.apiKey, opts.apiSecret);
    this.s3 = opts.s3;
  }

  /**
   * A `startRoomCompositeEgress` call to an SFU with no Egress worker
   * reachable (misconfigured Redis, or no worker deployed at all) is NOT
   * guaranteed to fail fast — this is a control-plane RPC to a server that
   * may simply wait for a worker to pick the job up. `join`'s own media
   * handshake already races a timeout (`mediaRoom.ts` connect, 20s) for the
   * identical reason: an external SFU call sits on the request path of a
   * user action (background recording auto-starting), and one voice feature
   * hanging must never be able to hang another. 8s is generous for a
   * same-network control-plane call; a real worker actually accepting the
   * job responds in well under a second (observed locally).
   */
  async startRoomRecording(room: string, outputKey: string): Promise<EgressStartResult | null> {
    const hasStaticKeys = Boolean(this.s3.accessKey && this.s3.secret);
    const hasRoleArn = Boolean(this.s3.assumeRoleArn);
    if (!hasStaticKeys && !hasRoleArn) return null;
    try {
      const info = await Promise.race([
        this.client.startRoomCompositeEgress(
          room,
          new EncodedFileOutput({
            fileType: EGRESS_MP3_FILE_TYPE,
            filepath: outputKey,
            output: {
              case: 's3',
              value: new S3Upload({
                accessKey: this.s3.accessKey ?? '',
                secret: this.s3.secret ?? '',
                assumeRoleArn: this.s3.assumeRoleArn,
                region: this.s3.region,
                endpoint: this.s3.endpoint,
                bucket: this.s3.bucket,
                forcePathStyle: Boolean(this.s3.endpoint), // LocalStack needs path-style; real S3 doesn't care
              }),
            },
          }),
          { audioOnly: true },
        ),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('egress start did not answer in 8 s')), 8_000)),
      ]);
      return { egressId: info.egressId };
    } catch {
      return null;
    }
  }

  /**
   * `stopEgress` returns immediately with an `ENDING` status, not the
   * finished result — polling beats a webhook here: one extra HTTP round
   * trip a user's "leave" already waits on, versus a new inbound webhook
   * endpoint + signature verification for a single caller. Gives up after
   * `timeoutMs` and reports incomplete either way; the ledger row is still
   * marked stopped by the caller regardless (a recording that never
   * finishes uploading just has no transcribable audio).
   */
  async stopRoomRecording(egressId: string, timeoutMs = 15_000): Promise<EgressStopResult | null> {
    try {
      let info: EgressInfo = await this.client.stopEgress(egressId);
      const deadline = Date.now() + timeoutMs;
      while (
        info.status !== 3 /* EGRESS_COMPLETE */ &&
        info.status !== 4 /* EGRESS_FAILED */ &&
        info.status !== 5 /* EGRESS_ABORTED */
      ) {
        if (Date.now() >= deadline) break;
        await new Promise((r) => setTimeout(r, 1_000));
        const [latest] = await this.client.listEgress({ egressId });
        if (latest) info = latest;
      }
      const complete = info.status === 3;
      return { complete, fileSizeBytes: complete ? Number(info.fileResults?.[0]?.size ?? 0) : 0 };
    } catch {
      return null;
    }
  }
}
