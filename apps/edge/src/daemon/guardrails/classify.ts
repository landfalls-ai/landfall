// classify.ts — what CLASS of action the agent is asking to take (Landfall Edge
// T160's matcher; `libs/contracts/src/dto/edge-guardrail.ts`'s
// `ACTION_CLASSIFICATIONS`, `data-model.md` §11).
//
// ⚠️ THE RULE SET MATCHES ON A CLASSIFICATION, NOT ON A COMMAND, AND THAT IS THE
// WHOLE REASON THIS FILE EXISTS. `edge-guardrail.ts`'s header states the bound:
// "NO FIELD IS WIDE ENOUGH TO HOLD A COMMAND LINE… Never the raw command —
// classification + rule id only." A rule language that matched on command text
// would need the command text in the rule, in the decision record, and in the
// audit entry — three new places a credential can appear, on a laptop, in a
// hash-chained log nobody can redact after the fact.
//
// ⚠️ SO THE CLASSIFICATION IS COMPUTED LOCALLY AND THE COMMAND NEVER LEAVES.
// This function reads the tool call — the whole of it, because it is deciding
// whether to REFUSE and a first-token-only read would miss `aws s3 rm` — and
// returns one value from a nine-member closed enum. The command is discarded on
// return. That is a different trade from `capture/classify.ts`, which reads only
// the first token because its output TRAVELS; here the output is one enum member
// and nothing else crosses the boundary.
//
// ⚠️ DEFAULT-DENY IS *NOT* IMPLEMENTED HERE, AND CONFLATING THE TWO WOULD BE A
// REAL BUG. This file answers "what is it"; `pdp.ts` answers "may it". An
// unrecognized action classifies as `other` — a truthful answer — and it is the
// PDP that decides `other` is refused when a rule says so and allowed when no
// rule covers it. A classifier that returned "dangerous" for anything it did not
// recognize would refuse `ls` during an incident and teach investigators to quit
// Edge.
import { type ActionClassification } from '@landfall/contracts';

/** One tool call, as much of it as classification needs. */
export interface ToolCallShape {
  /** The tool's own name in the harness's vocabulary (`Bash`, `Write`, …). */
  name?: string;
  /** ACP's `ToolKind` (`read`/`edit`/`delete`/`execute`/…), when present. */
  kind?: string;
  /** A shell command line, when the tool is a shell. READ IN FULL — see the
   * header — and never carried out of this module. */
  command?: string;
  /** A filesystem path the tool would touch. */
  path?: string;
}

/**
 * Command heads that mutate infrastructure, deploy, shift traffic, restart, or
 * touch credentials.
 *
 * ⚠️ ORDERED, AND THE ORDER IS PART OF THE ANSWER. `kubectl delete` is a
 * restart-class action on a pod and an infra-mutate on a namespace; `aws
 * secretsmanager get-secret-value` is credential-access even though `aws` alone
 * is a query. So the SPECIFIC subcommand rules run before the general tool
 * rules, and the first match wins.
 */
const COMMAND_RULES: ReadonlyArray<{ classification: ActionClassification; match: RegExp }> = [
  // Credentials first: a credential read inside any other verb is still a
  // credential read, and it is the class whose misclassification is worst.
  {
    classification: 'credential-access',
    match:
      /\b(?:secretsmanager|ssm\s+get-parameter|sts\s+assume-role|get-secret-value|kms\s+decrypt|vault\s+(?:read|kv)|presign|generate-presigned-url)\b/i,
  },
  {
    classification: 'deploy',
    match: /\b(?:helm\s+(?:install|upgrade|rollback|uninstall)|argocd\s+app\s+(?:sync|rollback)|ecs\s+update-service|codedeploy|serverless\s+deploy|kubectl\s+(?:rollout|apply|set\s+image))\b/i,
  },
  {
    classification: 'traffic-shift',
    match: /\b(?:route53|cloudfront\s+(?:update|create)-distribution|elbv2\s+(?:modify|register|deregister)|istio|flagd|launchdarkly|unleash|traffic-?shift)\b/i,
  },
  {
    classification: 'restart',
    match: /\b(?:systemctl\s+(?:restart|stop|kill)|kubectl\s+delete\s+pod|docker\s+(?:kill|restart|rm)|pkill|kill\s+-9|ec2\s+(?:reboot|stop|terminate)-instances)\b/i,
  },
  {
    classification: 'data-write',
    match: /\b(?:drop\s+table|truncate\s+table|delete\s+from|update\s+.*\s+set|alter\s+table|flushall|flushdb|dynamodb\s+(?:put|delete|update)-item|migrate)\b/i,
  },
  {
    classification: 'infra-mutate',
    match: /\b(?:terraform\s+(?:apply|destroy)|pulumi\s+up|cloudformation\s+(?:create|update|delete)-stack|aws\s+\S+\s+(?:create|delete|modify|put|update)-|gcloud\s+\S+\s+(?:create|delete|update)|az\s+\S+\s+(?:create|delete|update)|kubectl\s+(?:create|edit|patch|scale))\b/i,
  },
  {
    classification: 'network-egress',
    match: /\b(?:curl|wget|nc|ncat|httpie|http\s+(?:POST|PUT|DELETE))\b/i,
  },
  {
    classification: 'filesystem-write',
    // ⚠️ NO TRAILING `\b` ON THIS ONE, AND IT IS NOT AN OVERSIGHT — IT IS A BUG
    // THIS FILE'S OWN TESTS CAUGHT. `\brm\s+-[rf]\b` does NOT match `rm -rf`:
    // after matching `-r`, the next character is `f`, and there is no word
    // boundary between two word characters. So the single most obvious
    // destructive command on the list classified as `other` and would have been
    // covered only by a catch-all rule. Alternations that end at a non-word
    // character (`dd if=`, `> /etc`) do not need one either.
    match: /\b(?:rm\s+-[rf]|shred\b|dd\s+if=|mkfs|chmod\s+-R|chown\s+-R|>\s*\/(?:etc|usr|var|bin|sbin)\b)/,
  },
];

/**
 * ACP's own `ToolKind`, when there is no command to read.
 *
 * `edit`/`delete`/`move` are writes to the local filesystem; `fetch` is
 * outbound network. `read`, `search`, `think` and `switch_mode` are deliberately
 * absent: they are not state-changing, and classifying them into the enum at all
 * would put a rule author one typo away from refusing every read during an
 * incident.
 */
const KIND_RULES: Readonly<Record<string, ActionClassification>> = {
  edit: 'filesystem-write',
  delete: 'filesystem-write',
  move: 'filesystem-write',
  fetch: 'network-egress',
};

/** Tool names that are writes regardless of kind, for harnesses that do not set
 * `kind`. Matched on the head so `MultiEdit` and `Edit` land together. */
const TOOL_NAME_RULES: ReadonlyArray<{ classification: ActionClassification; match: RegExp }> = [
  { classification: 'filesystem-write', match: /^(?:write|edit|multiedit|apply_patch|patch|notebookedit|delete|remove)/i },
  { classification: 'network-egress', match: /^(?:webfetch|fetch|http)/i },
];

/**
 * Classify one tool call.
 *
 * TOTAL and non-throwing. It runs on the permission handshake, which is on the
 * investigator's agent's path — an exception here would hang a tool call
 * waiting for a response that never comes, which is the one failure A6 and
 * SC-008 both exist to prevent.
 *
 * ⚠️ RETURNS `undefined`, NOT `'other'`, FOR A CALL THAT MATCHES NOTHING
 * STATE-CHANGING. The distinction is load-bearing: `'other'` means "classified,
 * matched a rule, and none of the above" (the enum's own words) and IS
 * refusable; `undefined` means "this is a read, and no guardrail rule applies".
 * Collapsing them would make an `other`-refusing rule refuse every `grep`.
 */
export function classifyToolCall(call: ToolCallShape): ActionClassification | undefined {
  const command = typeof call.command === 'string' ? call.command : '';
  if (command !== '') {
    for (const rule of COMMAND_RULES) {
      if (rule.match.test(command)) return rule.classification;
    }
  }

  if (call.kind && KIND_RULES[call.kind]) return KIND_RULES[call.kind];

  if (call.name) {
    for (const rule of TOOL_NAME_RULES) {
      if (rule.match.test(call.name)) return rule.classification;
    }
  }

  // A shell command that matched none of the specific rules is still an
  // execution the tenant may want covered — that is precisely what `other` is
  // for, and why it is refusable rather than ignorable.
  if (command !== '') return 'other';

  return undefined;
}

/**
 * The audit record's `targetId`, `'<tool>:<classification>'`
 * (`data-model.md` §11).
 *
 * ⚠️ THE TOOL NAME IS SANITIZED TO A BARE IDENTIFIER, NOT PASSED THROUGH. It
 * comes from the adapter, which got it from the model, so it is attacker-
 * influenced text on its way into a hash-chained audit log. Anything outside
 * `[A-Za-z0-9._-]` is dropped and an empty result becomes `unknown` — a
 * `targetId` that could hold a newline could hold a second log line.
 */
export function auditTargetId(toolName: string | undefined, classification: ActionClassification): string {
  const cleaned = (toolName ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64);
  return `${cleaned || 'unknown'}:${classification}`;
}
