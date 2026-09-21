# Voice: passive presence, not a dialog

Not run through the full `/speckit.*` chain — a focused UX/behavior redesign of the
already-shipped voice feature (`specs/20260914-real-voice-adapters/plan.md`), done as a direct
implementation per operator choice, with two design calls confirmed with the operator before
touching code (recorded below).

## What changed

Voice exists to connect humans during an incident, not to transcribe them.

- **No dialog.** Clicking the mic (`CrewFilter`'s roster-line mic button) joins the voice
  conversation directly — `useVoice`'s `onMicClick`: join if not yet joined, otherwise toggle
  this viewer's own mute. The "Voice room" modal (`VoicePanel.tsx`) is deleted, along with its
  consent checkbox, Start/Stop recording buttons, live transcript, and Leave button.
- **No live speech-to-text.** The browser-speech live-caption path (`browserSpeech.ts`,
  `openVoiceStream`/`pushVoiceStreamChunk`/`closeVoiceStream`) is removed from the default flow
  and deleted where it had no other caller. Nobody sees a live caption while talking.
- **Background STT is secondary, fully automatic, and (see below) genuinely everyone.** Once two
  or more people are in the voice room, the server starts recording; when the room drops back
  below two people (or a browser leaves), it stops and the finished recording is sent to the
  configured batch speech engine, best-effort, for a transcript — analysis after the
  conversation, not during it.
- **The only UI is presence.** `CrewFilter` already rendered "who's in the voice room" and "who's
  speaking" as avatar chips on the roster line (`wr-crew-voice-people`/`wr-crew-speaking`,
  pre-existing from feature 020/2026-09-14) — unchanged, and now the *entire* voice UI.
- **No consent step.** The explicit `consent === true` gate (`checkRecordingConsent`, GR-002,
  `libs/voice/src/media.ts`) is removed. See the constitution's `ACCEPTED DEVIATION from
  Principle II` entry (v2.2.1) — this was confirmed with the operator as a deliberate, disclosed
  deviation from the default-deny principle the gate used to satisfy, not an oversight.
- **Edge parity.** `apps/edge/src/panel/ui/pages/IncidentPage.tsx` got the same treatment (mic
  click, no `VoicePanel`), and picked up `voiceParticipants`/`speakingIdentities` wiring into
  `RoomPanel` that it had never had — the Edge app never showed the voice presence strip before
  this change.

## Redesign: recording moved server-side (all participants, not one browser)

Same day, in direct response to operator correction: "All participants should be in the
recording and voice should be live streamed through participants realtime. That's the all point
of the voice feature" — the first cut of this feature (below, "background recording" via a
browser's own `MediaRecorder`) could only ever capture ONE person's microphone per recording,
whichever browser won the start race. That is a structural dead end for "everyone," not a bug to
patch: two independent browsers' encoded audio streams cannot be interleaved into one valid file.

**The fix**: recording is now a LiveKit **Room Composite Egress** job (audio only) — the SFU
itself subscribes to every published microphone in the room and mixes them server-side into one
file, uploaded directly to the platform's own S3-compatible object store. No browser uploads
audio at all any more.

- `libs/voice/src/egress.ts` — the `EgressAdapter` port (+ `NullEgressAdapter`), mirroring
  `media.ts`'s `MediaServerAdapter` pattern exactly.
- `apps/core-api/src/voice/livekit-egress.adapter.ts` — the real adapter (`livekit-server-sdk`'s
  `EgressClient`), chosen by `VoiceRecordingService`'s constructor the same way `VoiceService`
  already chooses its media adapter: config-driven (`VOICE_MEDIA_PROVIDER=livekit` + AWS/S3
  credentials present), never by credential presence alone.
- `apps/core-api/src/voice/voice-recording.service.ts` — `startRecording` starts the Egress job
  (best-effort; a `NullEgressAdapter` no-op keeps the ledger row working with no real SFU, same
  as before); `stopRecording` stops it and polls briefly for the finished file, folding its size
  into the same row a chunk-based recording used to populate incrementally.
- `apps/core-api/src/voice/voice.service.ts`'s `transcribeRecording` now calls
  `VoiceRecordingService.fetchFullAudio` (new), which resolves either an Egress mixdown
  (`outputKey`, one object) or the legacy per-chunk path — same public behavior either way.
- **Frontend got simpler, not more complex.** `useVoice.ts` no longer runs a `MediaRecorder` or
  uploads chunks at all — `libs/warroom-ui/src/warroom/voice/audioCapture.ts` and the frontend's
  `pushAudioChunk` are deleted/removed as genuinely dead code. It still tells the server *when*
  to start/stop (the 2-participant trigger, unchanged), but capture itself is no longer its job.
- Migration `0067_voice_recording_egress`: two additive nullable columns (`egress_id`,
  `output_key`) on `voice_recordings`. The old chunk-count/total-bytes columns and the
  `pushChunk`/`fetchChunk` routes are untouched, deliberately not ripped out — they remain the
  fallback path when Egress isn't configured, and removing a tested subsystem wasn't needed to
  ship "all participants."
- Local dev: `deploy/docker/livekit.yaml` gained a `redis:` block (Egress job dispatch goes over
  Redis, not a direct call), `deploy/docker/egress.yaml` + a new `egress` service in
  `docker-compose.yml` (both `network_mode: host` — Egress subscribes to real WebRTC media the
  same way any participant does, so it inherits the exact same "Docker Desktop's NAT breaks this,
  run natively/host-networked" constraint `livekit` already had). Verified locally on this
  machine's OrbStack (which — unlike Docker Desktop — supports `--network host` cleanly).

**A real regression this caused, caught by the existing guardrail test, fixed properly**: the
first draft imported `livekit-server-sdk` directly in `voice-recording.service.ts`, breaking
`recording-guardrails.spec.ts`'s SC-011 assertion that exactly one file (`livekit-media.adapter.ts`)
may import a real media/STT SDK. Fixed by extracting the SDK usage into
`livekit-egress.adapter.ts` behind the new port (above) and updating the guardrail's allow-list to
name both adapters — a deliberate, justified extension of the same rule (config-chosen, one file
per real integration), not a weakening of it.

**Verified**: both `voice-harness` and `voice-churn-harness` (below) rerun clean after this
redesign. Directly confirmed via the egress worker's own logs (both participant identities'
tracks subscribed and mixed for their actual overlapping duration) and by downloading the
resulting file from LocalStack S3 and checking its duration matches the full session, not one
participant's slice.

## Decisions confirmed with the operator before implementing

1. Recording/transcript controls: removed entirely from the war room UI (no popover, no
   secondary affordance) rather than relocated — background-only.
2. Background recording: starts automatically for everyone once 2+ people join voice, no
   explicit consent action from anyone.
3. The Principle II conflict this creates: accept the deviation and record it in the
   constitution (done, v2.2.1), rather than keep an always-true consent event or reconsider.

## Verification: the voice-harness (functional/connectivity)

2026-09-19, same day, in response to "did we create a way to test and benchmark the voice
conversation quality and that it's working as expected?" — the answer was no, so
`pnpm nx run diagnosis-agent:voice-harness` (`libs/diagnosis-agent/local-harness/voice/`) was
built: two REAL org members, each a real Playwright Chromium instance with a synthetic
microphone (a real spoken-word WAV via macOS `say` fed through Chrome's
`--use-file-for-fake-audio-capture`), join the SAME incident's voice room through the actual web
app — the real browser code path, real LiveKit SFU, real `openai-compatible` STT engine
(`speaches`, local). Scoped as FUNCTIONAL/connectivity per operator choice, not an audio-fidelity
benchmark (no jitter/packet-loss/MOS scoring). Reuses `libs/diagnosis-agent/local-harness/collab/`'s
fleet/incident/report machinery rather than reinventing multi-user setup. Needs
`VOICE_MEDIA_PROVIDER=livekit`+`LIVEKIT_*` and `VOICE_STT_PROVIDER=openai-compatible`+`VOICE_STT_URL`
actually configured (refuses to run against the simulated/mock defaults) — `.env` now sets these
locally, and `livekit-server --dev` must run natively on macOS (Docker's UDP proxy breaks WebRTC).

**It found a real bug on its first run**, which is exactly the point of building it: recording
start/stop was tracked as each browser's own local React state (`recording`/`recordingId`), but
"is this incident's voice room currently recording" is a genuinely server-side, room-wide fact.
When both participants' browsers raced to call `startRecordingWithLedger` on hitting 2
participants, only one call won server-side (409 `recording_already_active` for the other); the
loser's `catch` swallowed the conflict and left its own `recording` state `false` forever. If the
WINNER then left the room, no remaining browser had local `recording: true` to ever call
`stopRecording` — the recording stayed active indefinitely and nothing was ever transcribed.
Fixed by having the 409 body carry the winning `recordingId`
(`apps/core-api/src/voice/voice-recording.service.ts`) and having every loser adopt it
(`recording: true`, same `recordingId`) instead of treating the race as a failure
(`libs/warroom-ui/src/api/voice.ts`'s `startRecordingWithLedger`,
`libs/warroom-ui/src/warroom/hooks/useVoice.ts`'s `startBackgroundRecording`) — critically, a
loser does NOT also push its own audio chunks into the winner's recording (two independent
`MediaRecorder` streams interleaved into one ledger would not be one playable file). After the
fix, two consecutive clean runs: presence, speaking-detection, auto-start, auto-stop, and a
transcript containing the actual words spoken ("Origin latency is spiking since the config
change.") all pass.

## Verification: the voice-churn-harness (stress — participant churn)

Same day, in response to "I want a longer test with at least a minute conversation we should
test in stress scenario." `pnpm nx run diagnosis-agent:voice-churn-harness`
(`libs/diagnosis-agent/local-harness/voice/churn.ts`) puts 5 real org members (real Playwright
browsers, real distinct synthetic voices) into one voice room on a staggered schedule: they join
one by one up to a peak of all 5 connected at once, hold there for ~20s (a real "everyone's
talking" window), then leave in overlapping waves — two in quick succession while 3+ remain, then
one more, then the last two — down to a single remaining participant. Total room-active wall time
per run: ~90s, comfortably over the requested minute.

This directly re-exercises the exact race the plain voice-harness found and fixed (multiple
browsers racing to start/observe a shared recording), but now under repeated churn instead of a
single clean join/leave: a late joiner arriving after recording is already active, several
departures that must NOT stop it (room still has 2+ people), and a final departure that must. Two
clean runs, 8/8 checks each, zero core-api errors in either run:
`churn-recording-auto-started`, `churn-peak-presence` (all 5 connected at once),
`churn-speaking-detected`, `churn-recording-survives-partial-departure` (after the first
2-in-a-row departure), `churn-recording-survives-second-departure`, `churn-recording-auto-stopped`,
`churn-exactly-one-recording-cycle` (exactly one `voice.recording_started` + one
`voice.recording_stopped` despite 5 people cycling through — no late joiner or early leaver ever
triggers a spurious extra start/stop), `churn-transcript-produced`.

**Re-run after the Egress redesign (below)**: same 8/8 checks pass, and the peak-crowd window is
now a genuine server-side mix of whoever is actually in the room at each moment — no longer "one
person's audio on a loop." The transcript's repetition in a churn run is now honest content
(whoever happens to be present at that time, looping their own fake-audio sample), not an
artifact of only ever capturing one fixed participant.

Needed a local-only fixture change to run 5 people: the `collab-harness` org's plan (shared by
both harnesses) defaults to the local `starter` plan's 3-seat limit; bumped its `Subscription` to
the `team` plan (25 seats) directly in the local Postgres DB — a one-off local test-data change,
not a product/billing code change (billing work stays frozen per standing operator directive).

## Known gaps (recorded, not fixed)

- **Last-participants-leave race.** Recording start/stop is still TRIGGERED by each connected
  browser's own `voiceParticipants` count, not a server-side room-membership authority — the
  Egress redesign fixed WHO gets recorded, not WHO decides when to stop. If the last two people in
  a recording voice room disconnect at the same moment (rather than one after another), no client
  remains to call `stopRecording`, and the Egress job (and the ledger row) stays "active" until
  someone next joins that incident's voice room and observes the room below two people. The
  unmount cleanup covers the *last person leaving alone* case but not simultaneous disconnects.
  The voice-harness's own `bob leaving` step is the *one-of-two-leaves* case, which passes
  reliably (~20s, matching LiveKit's own disconnect-detection clock for an abruptly closed browser
  — not a graceful leave); the truly-simultaneous case above remains unexercised. Closing this
  properly needs a server-side signal (a LiveKit webhook — `room_finished`/`participant_left` —
  driving start/stop directly, replacing client-observed presence as the trigger entirely) —
  out of scope here, though the Egress adapter this feature added is the natural place to wire it.
- **"After the investigation is done" is approximated as "after this recording segment ends."**
  The operator's ask was STT "in order to analyse after the investigation is done." This
  implementation transcribes each recording segment as soon as it stops (room drops below 2
  people), not on a separate incident-resolved signal — in practice these coincide often enough
  (a recording segment usually spans an active discussion), but an incident with several
  separate voice conversations gets several separate transcripts over its lifetime rather than
  one triggered at resolution. Wiring transcription to `incident.resolved` instead would need a
  small backend listener; not built here.
- **No manual mute-all/leave-the-call affordance beyond the mic button itself.** Consistent with
  the pre-existing design intent ("everyone in the incident is in the voice room" — you leave by
  leaving the incident page), but worth flagging since it wasn't explicitly re-confirmed for this
  redesign.

## Verification: the voice-sustained-harness (3+ responders, one clean minute-plus recording)

Same day, in response to "Test it with more then 2 incident responders, create 1min conversation
and provide me the output recording." `pnpm nx run diagnosis-agent:voice-sustained-harness`
(`libs/diagnosis-agent/local-harness/voice/sustained.ts`) is the plain complement to
`voice-churn-harness`: N real responders (default 3) join and stay connected TOGETHER for a
sustained hold (default 65s), then all leave — no staggered churn, just "does a real multi-person
conversation come out right." It also downloads the finished recording through the real playback
route and saves it locally, so the actual audio can be handed over, not just asserted to exist.

**Found a second real bug while building this**: the playback route
(`GET .../voice/recordings/:id/audio/:seq`) always computed the OLD per-chunk object key
(`recordingObjectKey`), never checking `outputKey` — so an Egress-produced recording (this
feature's whole point) could be transcribed (fixed earlier via `fetchFullAudio`) but never
actually PLAYED BACK; the route 404'd every time. Fixed in `VoiceRecordingService.fetchChunk`:
serves the `outputKey` object directly when present, before falling through to the legacy
per-chunk path.

**Also re-confirmed the documented last-participants-leaving gap, from an unexpected angle**: the
harness's own first draft closed all 3 browsers within ~2 seconds of each other. Every browser's
local `voiceParticipants` update depends on LiveKit's own disconnect-detection clock (~20s for an
abruptly closed browser), so none of the three survived long enough to ever observe the room
drop to 1 and call stop — the exact gap `plan.md` already flagged, just triggered by an impatient
test script instead of a genuinely simultaneous real-world disconnect. Fixed the harness (not the
product) to close non-owner participants first, wait for the confirmed stop, then close the
owner last — matching the pattern the other two harnesses already used correctly.

Result after both fixes: 6/6 checks (`sustained-all-connected`, `sustained-speaking-detected`,
`sustained-recording-auto-started`, `sustained-recording-auto-stopped`,
`sustained-transcript-produced`, `sustained-recording-downloaded`) — 3 real accounts, 87.5s
recording, downloaded via the real API route and delivered to the operator.

## Files touched

Backend: `libs/voice/src/{media,egress,recording}.ts`, `apps/core-api/src/voice/
{voice.service,voice.controller,voice-recording.service}.ts`,
`apps/core-api/src/voice/livekit-egress.adapter.ts` (new), `libs/voice/test/
{media,recording-guardrails}.spec.ts`. Schema: `libs/persistence/prisma/schema.prisma`
(`VoiceRecording.egressId`/`outputKey`), migration `0067_voice_recording_egress`. Frontend:
`libs/warroom-ui/src/warroom/hooks/useVoice.ts`, `libs/warroom-ui/src/api/voice.ts`,
`libs/warroom-ui/src/warroom/{CrewFilter,RoomPanel,warroom.css}.tsx`,
`libs/warroom-ui/src/warroom/state/warroomStore.ts`, `libs/warroom-ui/src/index.ts`,
`apps/web/src/pages/WarRoomPage.tsx`, `apps/edge/src/panel/ui/pages/IncidentPage.tsx`. Deleted:
`libs/warroom-ui/src/warroom/VoicePanel.tsx`, `libs/warroom-ui/src/warroom/voice/
{browserSpeech,audioCapture}.{ts,test.ts}`. Local infra: `deploy/docker/{livekit,egress}.yaml`,
`deploy/docker/docker-compose.yml` (new `egress` service), `.env.example`. New harness:
`libs/diagnosis-agent/local-harness/voice/sustained.ts`, `libs/diagnosis-agent/project.json`
(`voice-sustained-harness` target). Docs:
`apps/docs/src/pages/integrations/Voice.tsx`. Constitution:
`.specify/memory/constitution.md` (v2.2.0 → v2.2.1). New harnesses:
`libs/diagnosis-agent/local-harness/voice/{index,churn,browser,audio}.ts`,
`libs/diagnosis-agent/project.json` (`voice-harness` + `voice-churn-harness` targets). Local env:
`.env` (real `VOICE_MEDIA_PROVIDER`/`LIVEKIT_*`/`VOICE_STT_*`/`VOICE_AUDIO_ENABLED`, not committed
— see `.env.example` for the same block, still commented).
