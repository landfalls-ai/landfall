/**
 * Spike: Claude Agent SDK streaming-input mode as a push channel into a live
 * agent session. See ../FINDINGS.md for what it turned up.
 *
 * Question being answered: can a war-room event reach an agent that is already
 * mid-investigation, without a tool call, a hook, or a keystroke -- and can a
 * high-severity event stop a turn already in flight?
 *
 * What the SDK gets: one long-lived session whose `prompt` is an async
 * generator. The generator yields the opening investigation prompt, then blocks
 * on the room. Every room event it later yields becomes a user message in the
 * same session, with the full prior context intact.
 *
 * Nothing here touches a real incident, a real credential, or the filesystem.
 * The room is simulated (`room.mjs`) and telemetry is canned (`metrics.mjs`).
 */

import { query, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import {
  SimulatedRoom,
  renderRoomEvent,
  SEV1_EVENT,
  SEV1_FALLBACK_MS,
} from './room.mjs';
import { telemetryTool } from './metrics.mjs';

const MODEL = process.env.SPIKE_MODEL ?? 'claude-opus-5';

const OPENING_PROMPT = [
  'You are investigating a live incident in a Landfall war room.',
  '',
  'Incident: elevated 5xx on the checkout service, starting ~14:13 UTC.',
  'You have one tool, query_metrics, over the incident telemetry.',
  '',
  'Investigate. Keep each message to a few sentences -- other people are',
  'reading along in the room. State your current leading hypothesis explicitly',
  'each time you report, so the room can follow your reasoning.',
].join('\n');

/** One timeline for everything, so the ordering questions are answerable. */
const timeline = [];
function log(room, channel, text) {
  const at = room.now();
  timeline.push({ at, channel, text });
  const stamp = String(at).padStart(6, ' ');
  console.log(`${stamp}ms  ${channel.padEnd(12)}  ${text}`);
}

async function main() {
  const room = new SimulatedRoom();

  // Events awaiting evidence that they steered the session. A list, not a
  // single slot: the model often finishes the tool call it was already making
  // before folding an event in, so a second event can arrive while the first is
  // still unproven, and a single slot silently loses the first one's verdict.
  const pendingSteers = [];
  const observations = {
    generatorPulls: [],
    steering: [],
    permissionRequests: [],
    interrupt: null,
  };

  // --- the input side: a generator the SDK pulls from -----------------------
  async function* roomDrivenInput() {
    const pulledAt = room.now();
    observations.generatorPulls.push({ at: pulledAt, what: 'opening prompt' });
    log(room, 'generator', 'pulled -> yielding opening prompt');
    yield userMessage(OPENING_PROMPT);

    for await (const event of room.stream()) {
      const at = room.now();
      observations.generatorPulls.push({
        at,
        what: `room event seq ${event.seq}`,
        queuedForMs: at - event.publishedAtMs,
      });
      log(
        room,
        'generator',
        `yielding room event seq ${event.seq} (${event.severity}) ` +
          `-- sat ${at - event.publishedAtMs}ms between publish and yield`,
      );
      pendingSteers.push({ event, yieldedAt: at, firstTextAt: undefined });
      yield userMessage(renderRoomEvent(event));
    }
    log(room, 'generator', 'room closed -> input exhausted');
  }

  // --- the interrupt side: a watcher, not the generator --------------------
  // Deliberately separate. The generator can only act when the SDK pulls it;
  // a sev1 has to be able to stop a turn that is already running.
  let session;
  room.watch((event) => {
    if (event.severity !== 'sev1' || !session) return;
    log(room, 'watcher', `sev1 seen -> calling interrupt() on the live turn`);
    const calledAt = room.now();
    session
      .interrupt()
      .then((receipt) => {
        observations.interrupt = {
          calledAt,
          returnedAt: room.now(),
          latencyMs: room.now() - calledAt,
          receipt: receipt ?? null,
        };
        log(
          room,
          'watcher',
          `interrupt() resolved after ${room.now() - calledAt}ms ` +
            `(receipt: ${receipt ? JSON.stringify(receipt) : 'none -- older CLI'})`,
        );
      })
      .catch((err) => {
        observations.interrupt = { calledAt, error: String(err) };
        log(room, 'watcher', `interrupt() rejected: ${err}`);
      })
      .finally(() => {
        // Nothing further to push; letting the input end lets the session close.
        room.close();
      });
  });

  // --- permission brokering ------------------------------------------------
  // The harness decides, not the model. Every request is recorded so the spike
  // can report what the SDK actually hands over at the decision point.
  const canUseTool = async (toolName, input, { signal, suggestions }) => {
    const record = {
      at: room.now(),
      toolName,
      input,
      sawAbortSignal: signal instanceof AbortSignal,
      suggestionCount: suggestions?.length ?? 0,
    };
    observations.permissionRequests.push(record);
    log(
      room,
      'permission',
      `${toolName} requested ${JSON.stringify(input)} -- ` +
        `signal=${record.sawAbortSignal}, suggestions=${record.suggestionCount}`,
    );

    // Allow only the canned telemetry tool. Anything else is denied rather than
    // asked about: an unattended spike must not be one prompt away from acting.
    if (toolName === 'mcp__telemetry__query_metrics') {
      return { behavior: 'allow', updatedInput: input };
    }
    log(room, 'permission', `${toolName} DENIED (not on the spike allow-list)`);
    return {
      behavior: 'deny',
      message: `${toolName} is not available in this spike; use query_metrics.`,
    };
  };

  // The escalation fires once, either when steering is demonstrated or on the
  // backstop timer if it never is.
  let escalated = false;
  const escalate = () => {
    if (escalated) return;
    escalated = true;
    log(room, 'room', 'publishing sev1 escalation');
    room.publish(SEV1_EVENT);
  };
  const fallbackTimer = setTimeout(() => {
    log(room, 'room', `no steering after ${SEV1_FALLBACK_MS}ms -- escalating anyway`);
    escalate();
  }, SEV1_FALLBACK_MS);
  fallbackTimer.unref?.();

  room.open();
  log(room, 'room', 'opened; sev2 scheduled at +12s, sev1 on first steering');

  session = query({
    prompt: roomDrivenInput(),
    options: {
      model: MODEL,
      canUseTool,
      // NOT `allowedTools`. A bare name there auto-approves the tool *before*
      // canUseTool is consulted -- the SDK warns about this at runtime, and it
      // silently made the callback dead code on the first run of this spike.
      // Leaving the telemetry tool unlisted is what routes it through the
      // broker. See FINDINGS.md, "Permission handling".
      //
      // Defence in depth, and deny-by-default rather than deny-by-list.
      //
      // `tools: []` disables *every* built-in outright, so a bug in the broker
      // cannot reach a shell, the filesystem or the network from an unattended
      // run. An enumerated `disallowedTools` was the first attempt and was
      // wrong in the way enumerations always are: it missed `Glob` and `Grep`
      // (both read the filesystem) and `BashOutput`/`KillShell`/`SlashCommand`,
      // and it would go stale again the next time a built-in is added. The
      // empty allow-list cannot rot.
      //
      // The in-process MCP server below is unaffected -- this option is the
      // base set of *built-in* tools, and MCP tools are namespaced separately.
      tools: [],
      mcpServers: {
        telemetry: createSdkMcpServer({
          name: 'telemetry',
          version: '0.0.0',
          tools: [telemetryTool],
        }),
      },
    },
  });

  let turn = 0;
  for await (const message of session) {
    if (message.type === 'assistant') {
      const text = message.message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
        .trim();
      const toolCalls = message.message.content
        .filter((block) => block.type === 'tool_use')
        .map((block) => block.name);

      if (text) {
        turn += 1;
        log(room, 'assistant', firstLines(text, 3));

        for (const steer of [...pendingSteers]) {
          const { event, yieldedAt } = steer;
          if (steer.firstTextAt === undefined) {
            steer.firstTextAt = room.now();
            log(
              room,
              'steering',
              `first text after seq ${event.seq}: ` +
                `${room.now() - event.publishedAtMs}ms from publish`,
            );
          }
          const mentions = steeringEvidence(text, event);
          if (mentions.length === 0) continue;

          observations.steering.push({
            seq: event.seq,
            publishedAtMs: event.publishedAtMs,
            yieldedAt,
            firstTextAtMs: steer.firstTextAt,
            respondedAt: room.now(),
            publishToFirstTextMs: steer.firstTextAt - event.publishedAtMs,
            publishToEvidenceMs: room.now() - event.publishedAtMs,
            evidence: mentions,
          });
          log(
            room,
            'steering',
            `EVIDENCE for seq ${event.seq} at ` +
              `${room.now() - event.publishedAtMs}ms from publish: ` +
              mentions.join(', '),
          );
          pendingSteers.splice(pendingSteers.indexOf(steer), 1);

          // Steering is proven; escalate now, while a turn is still in flight.
          if (event.severity !== 'sev1') escalate();
        }
      }
      if (toolCalls.length) {
        log(room, 'assistant', `tool_use -> ${toolCalls.join(', ')}`);
      }
      if (message.truncatedByInterrupt) {
        log(room, 'assistant', 'this message was TRUNCATED by the interrupt');
      }
    } else if (message.type === 'result') {
      log(
        room,
        'result',
        `subtype=${message.subtype} turns=${message.num_turns ?? '?'} ` +
          `duration=${message.duration_ms ?? '?'}ms`,
      );
      break;
    } else if (message.type === 'system' && message.subtype === 'init') {
      log(
        room,
        'system',
        `session ready -- capabilities: ${(message.capabilities ?? []).join(', ') || 'none reported'}`,
      );
    }
  }

  room.close();
  observations.unproven = pendingSteers.map((steer) => ({
    seq: steer.event.seq,
    sawTextAfter: steer.firstTextAt !== undefined,
  }));
  report(observations, turn);
}

function userMessage(text) {
  return {
    type: 'user',
    message: { role: 'user', content: text },
    parent_tool_use_id: null,
  };
}

function firstLines(text, n) {
  const lines = text.split('\n').filter(Boolean);
  const head = lines.slice(0, n).join(' ');
  return head.length > 220 ? `${head.slice(0, 220)}...` : head;
}

/**
 * Did the event actually steer the turn, or did the model merely keep talking?
 *
 * Checks for distinctive tokens the model could not have produced before the
 * event arrived -- the build number and the rollback -- rather than for vague
 * topical overlap.
 */
function steeringEvidence(text, event) {
  const haystack = text.toLowerCase();
  const probes = {
    'build-2.31.4': '2.31.4',
    rollback: 'rollback',
    'time-14:02': '14:02',
    sev1: 'sev1',
    handover: 'handover',
  };
  return Object.entries(probes)
    .filter(([, needle]) => haystack.includes(needle.toLowerCase()))
    .filter(([label]) => {
      // Only count probes the event could plausibly have introduced.
      return event.text.toLowerCase().includes(probes[label].toLowerCase());
    })
    .map(([label]) => label);
}

function report(observations, turns) {
  console.log('\n================ OBSERVATIONS ================\n');
  console.log(`assistant turns with text: ${turns}`);

  console.log('\n-- input generator pulls --');
  for (const pull of observations.generatorPulls) {
    const queued =
      pull.queuedForMs === undefined ? '' : ` (queued ${pull.queuedForMs}ms)`;
    console.log(`  +${pull.at}ms  ${pull.what}${queued}`);
  }

  console.log('\n-- steering --');
  if (observations.steering.length === 0) {
    console.log('  none observed');
  }
  for (const steer of observations.steering) {
    console.log(
      `  seq ${steer.seq}: publish->first text ${steer.publishToFirstTextMs}ms, ` +
        `publish->evidence ${steer.publishToEvidenceMs}ms, ` +
        `evidence=[${steer.evidence.join(', ')}]`,
    );
  }

  for (const un of observations.unproven ?? []) {
    console.log(
      `  seq ${un.seq}: NO evidence before the session ended` +
        (un.sawTextAfter ? '' : ' (and no assistant text followed it)'),
    );
  }

  console.log('\n-- permission requests --');
  if (observations.permissionRequests.length === 0) {
    console.log('  none -- the model answered without calling a tool');
  }
  for (const req of observations.permissionRequests) {
    console.log(
      `  +${req.at}ms  ${req.toolName}  signal=${req.sawAbortSignal} ` +
        `suggestions=${req.suggestionCount}`,
    );
  }

  console.log('\n-- interrupt --');
  console.log(
    observations.interrupt
      ? `  called at +${observations.interrupt.calledAt}ms, ` +
          `resolved in ${observations.interrupt.latencyMs ?? '?'}ms, ` +
          `receipt=${JSON.stringify(observations.interrupt.receipt)}`
      : '  not exercised',
  );

  console.log('\n-- full timeline --');
  for (const entry of timeline) {
    console.log(`  +${entry.at}ms  ${entry.channel}: ${entry.text}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('spike failed:', err);
  process.exitCode = 1;
});
