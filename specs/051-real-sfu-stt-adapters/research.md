# Research — 051 Real SFU + STT adapters

Phase 0 output. Every decision below is recorded with what was rejected and why, per constitution
Principle I ("any plan that proposes building infrastructure plumbing MUST first record which
options were evaluated").

---

## D1 — Which SFU? **LiveKit.**

**Decision**: LiveKit (Apache-2.0, CNCF-adjacent, the SFU 020's own code comments already name).

**Evaluated**:

| Option | Verdict |
|---|---|
| **LiveKit** | **Chosen.** Apache-2.0, self-hostable *and* available as a managed cloud, single-binary dev mode (`livekit-server --dev`) so it can be run in a container for verification, and a documented, versioned JWT access-token format. 020 already wrote "e.g. LiveKit" into `media.ts`. |
| mediasoup | A library, not a server — we would build the server. That is precisely the "infrastructure plumbing" Principle I forbids. |
| Janus / Jitsi | Both viable SFUs, but their auth models are less uniform across self-hosted/cloud, and neither has LiveKit's "one binary, dev mode, documented token" ergonomics for a feature whose whole point is that a customer brings their own deployment. |
| Twilio / Daily / Agora (hosted only) | No self-host story. An incident-response tool whose customers include regulated organizations must be installable inside their own boundary. |

**Consequence**: Landfall issues tokens and orchestrates; it never touches media. That is the 020
architecture unchanged — this feature only replaces a fake signer with a real one.

---

## D2 — Mint the LiveKit token with the vendor SDK, or by hand?

**Decision**: **Adopt `livekit-server-sdk`** for token minting.

A LiveKit access token is an HS256 JWT with a `video` grant claim. Hand-rolling it with
`node:crypto` is roughly 25 lines and adds zero dependencies — genuinely tempting in a repo that
has been disciplined about its dependency footprint.

**Rejected anyway**, because Principle I is binding and this is exactly its target: the claim format
is a vendor contract we do not own and would have to track, and hand-rolled auth-token construction
is the highest-consequence category of "plumbing we could have adopted". Feature 042 set the
precedent by adopting the MCP SDK for protocol machinery rather than reimplementing it. The SDK is
Apache-2.0 with a small, well-known dependency tree.

**Scope of the adoption is deliberately narrow**: the SDK is used **only** for the pure, I/O-free
token mint. `verify()` (the one network call) goes through the integrations framework's injected
`ctx.fetchImpl`, because that injection *is* the framework's testing contract and an SDK HTTP
client would break it.

**R1 — RISK, with a pre-decided fallback**: `livekit-server-sdk` v2 is ESM-first. If it cannot be
loaded under this repo's CommonJS `ts-jest` / webpack configuration after one reasonable attempt
(e.g. it resolves only as ESM and the `test`/`build` targets fail), the implementer MUST fall back
to a hand-rolled HS256 mint using `node:crypto`, in a single file with the claim format documented
inline and a unit test asserting the exact claim shape — and record the fallback in
`.specify/autopilot/decisions.md`. **This is a decision rule, not a blocker**: either path
satisfies every functional requirement, and the difference is dependency posture only. Do not stop
on it.

---

## D3 — Which STT? **An OpenAI-compatible Whisper HTTP endpoint.**

**Decision**: one adapter speaking `POST {baseUrl}/audio/transcriptions` (multipart,
`response_format=verbose_json`).

**Why this and not a specific vendor**: that one REST contract is the de-facto standard implemented
by *all* of: `faster-whisper-server`, `whisper.cpp`'s HTTP server (via its OpenAI-compatible mode),
`speaches`, vLLM-hosted Whisper, OpenAI's own hosted API, and Groq. One adapter therefore serves the
self-hosted-with-no-credential case **and** the hosted-with-an-API-key case, which is the whole
range the issue cares about ("Whisper or a provider"). Choosing Deepgram or AssemblyAI instead would
have bought better streaming support (out of scope here) at the cost of forcing every customer onto
one vendor.

**Rejected**: bundling a local Whisper model in the container (multi-GB image, GPU question, and it
would make Landfall the host of a customer's audio — the opposite of the credential-proxy posture);
`@aws-sdk/client-transcribe` / `@deepgram/sdk` / `assemblyai` / `@google-cloud/speech` (all four are
named in the existing `streaming-mock-only.spec.ts` deny-list, and adding one would have forced that
guardrail to be weakened — see D8).

**No SDK.** Plain `fetch` + `FormData`/`Blob` (Node ≥ 22, no dependency), consistent with all ten
existing provider adapters and with `VerifyContext.fetchImpl` injection. The `openai` npm client
does support a custom `baseURL`, but it cannot be handed an injected fetch in the way the framework
expects, and it is a large client for one multipart POST.

---

## D4 — The ports do not fit a real engine. What changes?

`SttAdapter.transcribe` is **sync** and takes **text**. No real engine can implement it. Options:

| Option | Verdict |
|---|---|
| Change `SttAdapter` to be async and audio-taking | **Rejected.** Breaks `MockSttAdapter`, `VoiceService.transcribe`, the `/voice/transcribe` endpoint and its tests — a large blast radius for no gain, and it would violate SC-001 ("existing behaviour byte-identical"). |
| Overload `SttAdapter.transcribe` to accept either shape | **Rejected.** A union-typed port where half the implementations throw on half the inputs is worse than two honest ports. |
| **Add a new `AudioSttAdapter` port beside it** | **Chosen.** Exactly what 048 did when it added `StreamingSttAdapter` "DISTINCT FROM, and not replacing, the batch `SttAdapter`". The precedent is in the codebase, in a comment, in this same file. |

`MediaServerAdapter.issueToken` is sync. LiveKit's SDK signer is async. Widening the return type to
`VoiceRoomToken | Promise<VoiceRoomToken>` is additive: `SimulatedMediaServerAdapter` stays
synchronous, its unit tests are untouched, and the only caller (`VoiceService.issueToken`, already
reached through an async controller) gains one `await`.

---

## D5 — What happens when an organization has configured nothing?

**Different answers for the two surfaces, and the difference is load-bearing.**

- **Media token → the simulated adapter.** This is today's behaviour, it is what GR-002 requires,
  and it is *self-announcing*: the response says `simulated: true` and the URL is
  `wss://simulated.local/rtc`. A caller cannot mistake it for a working room.
- **Audio transcription → refuse (409 `transcription_not_configured`).** There is no mock that can
  transcribe audio. The only "fallback" available would be to invent text, which would put a
  fabricated line on an immutable timeline — the single worst outcome this feature could produce.

For the other two non-`ok` resolutions the answer is the same on both surfaces and is inherited
verbatim from feature 046: **two unnamed connections is `ambiguous` and is refused, never guessed**;
**a named connection that no longer exists is `unknown-connection`, an error and not a fallback**.
046's reasoning applies unchanged — silently reading the wrong AWS account and silently joining the
wrong LiveKit deployment are the same class of mistake.

---

## D6 — Where does the code live, and which way does the dependency point?

- `libs/voice/src/livekit.ts` — `LiveKitMediaServerAdapter` (implements the port that lives here)
  and the pure token-mint helper.
- `libs/voice/src/whisper.ts` — `WhisperAudioSttAdapter`.
- `libs/integrations/src/livekit-adapter.ts`, `.../whisper-adapter.ts` — the **wizard/verify**
  adapters only: schema + `verify()`. They own no media or transcription logic.

`verify()` for LiveKit needs a signed admin token, so **`libs/integrations` imports the mint helper
from `@landfall/voice`**. This direction was chosen deliberately over the reverse: `libs/voice` is a
pure domain library with zero cross-library imports today, and making it depend on
`@landfall/integrations` would drag the AWS SDK into the voice library's dependency graph for no
reason. `libs/integrations` already carries heavy dependencies; a type-and-pure-function import from
a domain library costs it nothing.

---

## D7 — No new credential cache.

046 built a 60-second `(tenantId, integrationId, connectionId)` cache because the agent's discovery
port consults it on **every tool call**. A room join and an audio upload are human-frequency
actions. Resolution here reads Postgres + the secret backend per call, which is correct, simpler,
and has no rotation-latency window at all. Recorded so that adding a cache later is a deliberate
decision rather than an accident.

---

## D8 — Keeping `streaming-mock-only.spec.ts` green **unmodified**.

That spec (feature 048, SC-006/SC-010) asserts three things over `apps/core-api/src` and
`libs/voice/src`: only `MockStreamingSttAdapter` is constructed; no real STT provider SDK is
imported; no STT credential is read from `process.env`. This feature's design keeps all three true
**by construction**, which is a real payoff and not a coincidence:

- streaming stays out of scope (D4/spec "Out of scope" #1), so no second streaming adapter exists;
- the Whisper adapter uses plain `fetch`, so none of the four denied SDKs is imported;
- credentials come from `ConfigStore`, so no environment variable is read.

Weakening that spec would have been the loudest possible signal that the scope had drifted. It is
promoted to SC-008.

---

## D9 — Audio transport: base64 in a JSON body.

**Chosen** because feature 025 already established it for artifacts, `main.ts` already raises the
JSON body limit to 12 MiB for exactly that reason, and it needs no multipart middleware (NestJS
ships none by default). Decoded cap 5 MiB — the same number 025 enforces on decoded artifact bytes —
which sits comfortably under the 12 MiB parser limit even with base64's ~1.37× overhead.

**Rejected**: multipart upload (new middleware, new attack surface, no benefit at this size);
pre-signed direct-to-S3 upload (would persist the audio, which FR-014 forbids).

Over-cap and unsupported content type are **refused, never truncated** — 048's FR-019 rule
("a truncated transcript line is a falsified record") applied to its input.

---

## D10 — How is this verified without any real credential?

Both acceptance paths run against **in-process simulated servers** started on port 0 with
`node:http` inside ordinary unit tests — no Docker, so everything lands inside the autopilot's green
gate (`typecheck` + `test`):

- **Simulated LiveKit**: implements the one Twirp route `verify()` calls, and — the part that makes
  the test worth writing — **verifies the JWT signature with the test's own generated secret and
  asserts the claims**. That proves our token is correct, which is the actual risk.
- **Simulated Whisper**: implements `POST /audio/transcriptions`, asserts the multipart body and the
  `Authorization` header, and returns a fixed `verbose_json` payload including Hebrew, emoji, and
  instruction-shaped text.

Secrets used in tests are generated per-run by the test (`randomBytes`), so no constant credential
value is ever committed (GR-001).

**Considered and deferred**: a Testcontainers test against the real `livekit/livekit-server:latest`
in `--dev` mode, asserting the real server accepts our token. It is a genuinely stronger proof and
is written up as a follow-up, but it needs Docker and the repository's integration workflow is
currently `workflow_dispatch`-only, so making it the acceptance test would mean the acceptance test
does not run. The in-process server verifies the same signature with the same algorithm.

---

## D11 — What the health check should actually prove.

Following 046's `GetCallerIdentity` reasoning ("it requires no permission at all, so success proves
authentication and nothing about authorization"):

- **LiveKit** `verify()` → a `ListRooms` call with a 60-second, `roomList`-only admin token. It
  needs no room to exist and creates nothing.
- **Whisper** `verify()` → a transcription request carrying a **silent WAV synthesized in code**
  (a valid header plus a few hundred milliseconds of zero samples — deterministic bytes, no
  checked-in fixture). Chosen over `GET /models` because self-hosted Whisper servers do not all
  implement `/models`, and because this proves the endpoint that will actually be used.

Both providers join the existing **verify-before-save** set, so a credential the provider refuses
never becomes a configuration that looks healthy until an incident touches it.
