// export.ts — the post-incident record rendered to a file (Landfall Edge T190;
// FR-049, US7 AS4).
//
// ⚠️ THE RECORD OF REFERENCE IS THE LIVE VIEW. THIS IS A COPY TAKEN AT A MOMENT.
// Settled in `spec.md`'s Clarifications (2026-08-31 follow-up) and FR-049: the
// record is a query over `buildPostmortem`'s single projection, and export is an
// ADD-ON. Nothing here re-derives anything — this function takes a
// `PostmortemDraft` that has ALREADY been through the record's redaction
// boundary and turns it into bytes. It cannot produce a fact the page does not
// show, and it cannot be less redacted than the page it came from, because it
// never sees an unredacted draft.
//
// ⚠️ IT IS A PURE FUNCTION, NOT AN EXPORT PIPELINE, AND THAT IS THE REQUIREMENT
// RATHER THAN A STYLE CHOICE. FR-049: *"exporting it to a file … MUST be built
// over the platform's existing artifact-sharing mechanism (feature 025), never a
// separate export pipeline"*. So the shape is: render bytes here, hand them to
// `ArtifactsService.share`, and the exported file is an ORDINARY war-room
// artifact — same 5 MiB cap, same allow-listed content types, same
// `artifact.shared` timeline event, same sandboxed render, same cross-tenant
// scoping. A bespoke download route would have had to re-earn every one of
// those.
//
// ⚠️ MARKDOWN, NOT HTML. `libs/artifacts/src/policy.ts` allow-lists both, but
// `classifySafeRenderMode` puts HTML on the sandboxed-iframe path because it can
// carry script. A record that is plain text by construction cannot, and the
// record is a document to read, not an application. Markdown is in
// `ALLOWED_TYPES` (`policy.ts:17-27`), so this needs no policy change.
//
// ⚠️ NOTHING HERE PRINTS A RAW ID. The file is titled and named by the
// incident's human-readable id (`"{organization} {number}"`, feature 031),
// carried on the draft as `displayId`. It previously used `draft.incidentId` —
// the raw Postgres primary key — in both places, on the one artifact of this
// whole feature that is designed to leave the platform. See `recordLabel`.
//
// ⚠️ SC-013 DOES NOT GOVERN THIS FUNCTION. The 2-minute bound is measured
// against the LIVE VIEW being queryable and complete (Clarifications; T190(3)),
// not against a file existing. Nothing here should ever become the thing that
// decides whether the record was "available".

import type {
  DecisionEntry,
  MainContextSectionEntry,
  OwnershipEntry,
  PostmortemDraft,
  RemediationLedgerEntry,
  RuledOutEntry,
  TimelineEntry,
  ValidityWindow,
  WidgetEntry,
} from './types';
import { GENERIC_TIMELINE_DESCRIPTION, UNDESCRIBED_SUGGESTION, UNNAMED_ACTOR } from './types';
import { actorLine, builderLine, claimClassLabel, recordTime, widgetStatusNote } from './readable';

/** What the file's "Root cause" section says when `rootCauseEstablished` is
 * false (feature 20260904-095747, FR-015). Exported so the spec pins it. */
export const NO_ROOT_CAUSE_EXPORT_LINE =
  '_None established: no hypothesis entered the shared context. See "Considered hypotheses" for what was raised and why it never entered._';

/**
 * The root-cause wording when no hypothesis entered the shared context but
 * `findingCount` findings did (2026-09-28 room-trust fixes), unformatted. The
 * web record page (`libs/org-ui/src/pages/PostmortemPage.tsx`) prints the same
 * sentence; it cannot import this at runtime (`@landfall/scribe` is a
 * type-only dependency of the browser packages), so both specs pin the text.
 */
export function noRootCauseWithFindingsText(findingCount: number): string {
  return `No root cause established yet: no hypothesis entered the shared context. ${findingCount} finding${findingCount === 1 ? '' : 's'} did; see Established findings.`;
}

/** What the file's "Root cause" section says when `rootCauseEstablished` is
 * false: {@link NO_ROOT_CAUSE_EXPORT_LINE} when nothing was established either,
 * otherwise a pointer to the Established findings section. */
export function noRootCauseExportLine(findingCount: number): string {
  return findingCount > 0 ? `_${noRootCauseWithFindingsText(findingCount)}_` : NO_ROOT_CAUSE_EXPORT_LINE;
}

/** The bytes-plus-metadata an export produces, ready for `upload_artifact`. */
export interface RenderedRecord {
  filename: string;
  /** Always `text/markdown` — see the header. */
  contentType: 'text/markdown';
  content: string;
}

/** A window, in the one form a human reads. Seq is the spine (Appendix A7), so
 * it is always shown; the times ride along when the events carried them. */
function windowStr(w: ValidityWindow | undefined): string {
  if (!w) return '';
  const from = w.from ? `${w.from} (#${w.fromSeq})` : `#${w.fromSeq}`;
  if (w.open) return `${from} → still held at close`;
  const to = w.to ? `${w.to} (#${w.toSeq})` : `#${w.toSeq}`;
  return `${from} → ${to}`;
}

/**
 * Escape the pipe characters that would otherwise break a Markdown table row.
 *
 * ⚠️ THIS IS FORMATTING, NOT SANITIZATION, AND THE DISTINCTION MATTERS HERE.
 * Every string in the draft is UNTRUSTED conversation and telemetry data, and it
 * is rendered as TEXT — the export is served as `text/markdown`, which
 * `classifySafeRenderMode` does not put on the script-capable path. Redaction is
 * the security boundary and it has already run, in the service, before this
 * function is called (FR-051). Nothing here removes anything.
 */
function cell(text: string | undefined): string {
  return (text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * The label this record is titled and named by: the incident's human-readable
 * id, NEVER its raw uuid (FR-001/FR-021, feature 031, the identity guardrail
 * `incident-display-id.ts` states outright).
 *
 * ⚠️ THE FALLBACK IS THE WHOLE POINT. This used to read `draft.incidentId`
 * directly, so a raw Postgres primary key was the exported file's title and its
 * filename — on the most forwardable artifact the platform produces. The fallback
 * for a draft that carries no display id is a NEUTRAL WORD, deliberately not the
 * uuid: falling back to the id is how the original defect stayed invisible, and
 * an under-identified title is a far smaller problem than a leaked key. The word
 * matches `formatIncidentDisplayId`'s own missing-org-name fallback, so the two
 * degrade to the same thing.
 */
function recordLabel(draft: PostmortemDraft): string {
  return draft.displayId?.trim() || 'Incident';
}

/**
 * The label as a filename stem: accents folded, lowercased, alphanumerics kept,
 * everything else collapsed to a single dash ("Acme 42" → `acme-42`).
 *
 * The accent fold is not cosmetic — an org named "Ünïcode" would otherwise
 * become `-n-code`, since every non-ASCII letter is "everything else". TOTAL by
 * construction: a label made entirely of punctuation still yields a usable stem
 * rather than `postmortem-.md`.
 */
function filenameStem(label: string): string {
  const stem = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // the combining marks NFKD just split off
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stem || 'incident';
}

/**
 * One Remediation ledger line (2026-09-28): what was suggested, who suggested
 * it and when, and, once a person recorded it as applied outside Landfall, who
 * recorded it, when, and what was done. "Recorded by", never "applied by": the
 * server knows only who wrote the record, and a person can record a fix
 * someone else applied. The approve/execute names only appear on a record
 * written before suggest-only remediation, which is the only place they exist.
 */
export function ledgerLine(r: RemediationLedgerEntry): string {
  const status =
    r.status === 'proposed' ? 'suggested' : r.status === 'applied-externally' ? 'applied outside Landfall' : r.status;
  // Readable record (same day): times as the timeline prints them, and a
  // person's name or `UNNAMED_ACTOR`, never an id.
  const at = (iso: string | undefined): string => {
    const when = recordTime(iso);
    return when ? ` at ${when}` : '';
  };
  const parts: string[] = [];
  // Who suggested it, as the timeline row for the same suggestion names them.
  if (r.suggestedBy) {
    parts.push(`suggested by ${actorLine({ actorName: r.suggestedBy, agentLabel: r.suggestedByAgentLabel })}${at(r.suggestedAt)}`);
  }
  if (r.status === 'applied-externally') {
    const how = r.appliedAction ? `: ${r.appliedAction}` : '';
    const note = r.appliedNote ? ` (${r.appliedNote})` : '';
    parts.push(`recorded by ${r.appliedBy || UNNAMED_ACTOR}${at(r.appliedAt)}${how}${note}`);
  }
  if (r.approvedBy) parts.push(`approved by ${r.approvedBy}`);
  if (r.executor) parts.push(`executed by ${r.executor}`);
  // `cell` keeps a pasted multi-line note on its one list line. A suggestion
  // with no words reads as one, never as its `rem-<uuid>` key.
  return `- ${cell(`${r.description || UNDESCRIBED_SUGGESTION}: **${status}**${r.simulated ? ' (simulated)' : ''}${parts.length ? `, ${parts.join('; ')}` : ''}`)}`;
}

function section(title: string, body: string[]): string[] {
  return body.length ? ['', `## ${title}`, '', ...body] : [];
}

/**
 * One timeline row as a reader says it (2026-09-28 readable record): when, who,
 * and what happened in plain words. It used to print the seq, the entry's raw
 * kind (`edge-finding`), the raw actor (a user id for every responder's entry)
 * and `member`/`agent`, which read as a database dump rather than a timeline.
 * The seq and the kind stay on the draft for machines; the file shows neither.
 */
export function timelineWhat(t: Pick<TimelineEntry, 'description' | 'text'>): string {
  const what = t.description?.trim() || GENERIC_TIMELINE_DESCRIPTION;
  const text = t.text?.trim();
  return text ? `${what}: ${text}` : what;
}

function timelineRows(entries: TimelineEntry[]): string[] {
  if (!entries.length) return [];
  return [
    '| When | Who | What |',
    '| --- | --- | --- |',
    ...entries.map((t) => `| ${cell(recordTime(t.at))} | ${cell(actorLine(t))} | ${cell(timelineWhat(t))} |`),
  ];
}

/** A widget as one line: its title, who built it, and its state when it is
 * not simply built. */
function widgetLine(w: WidgetEntry): string {
  const note = widgetStatusNote(w.status);
  return `- ${cell(w.title)}, built by ${cell(builderLine(w))}${note ? ` (${note})` : ''}`;
}

/** FR-050's separation, rendered as two distinct blocks per decision rather than
 * one merged list — the structural split has to survive into the file, or the
 * exported copy loses the property the live view was built to have. */
function decisionBlock(d: DecisionEntry): string[] {
  const out: string[] = [
    `### ${cell(d.statement)}`,
    '',
    `- Subject: \`${cell(d.subject)}\``,
    `- Opened by: ${cell(d.openedBy)} (${cell(d.openedByKind)}) at #${d.openedAtSeq}`,
    `- Verdict: **${d.verdict}** (state: ${d.state})`,
  ];
  if (d.snapshot) {
    out.push(
      `- Decided against ${d.snapshot.joinedHumanCount} joined human(s); ${d.snapshot.required} needed; ${d.snapshot.humanFor} for / ${d.snapshot.humanAgainst} against`,
    );
  }
  if (d.snapshotConsistent === false) {
    out.push(
      `- ⚠️ The recorded verdict does NOT match a replay of its own snapshot (replay says \`${d.verdictReproduced}\`). This is a finding.`,
    );
  }
  if (d.excludedNonHumanVotes > 0) {
    out.push(`- ⚠️ ${d.excludedNonHumanVotes} vote(s) cast under an agent actor were excluded from the tally.`);
  }
  out.push('', '**Human votes** — the people who decided:', '');
  out.push(
    ...(d.humanVotes.length
      ? [
          '| # | Voter | Kind | Position | Via | Reason |',
          '| --- | --- | --- | --- | --- | --- |',
          ...d.humanVotes.map(
            (v) =>
              `| ${v.seq} | ${cell(v.voter)} | ${cell(v.voterKind)} | ${v.position} | ${cell(v.castVia)} | ${cell(v.reason)} |`,
          ),
        ]
      : ['_No human votes were cast._']),
  );
  out.push('', '**Agent signals** — evidence only; never counted toward the verdict:', '');
  out.push(
    ...(d.agentSignals.length
      ? [
          '| # | Agent | Position | Confidence | Examined | Reason |',
          '| --- | --- | --- | --- | --- | --- |',
          ...d.agentSignals.map(
            (sig) =>
              `| ${sig.seq} | ${cell(sig.agent)} | ${sig.position} | ${sig.confidence} | ${cell(sig.examinedArtifacts.join(', '))} | ${cell(sig.reason)} |`,
          ),
        ]
      : ['_No agent signals were filed._']),
  );
  return out;
}

/** Shared-context governance T070 (FR-026): one block per main-context item —
 * the entry trail, the pull list and the removal trail, each naming the people
 * involved and their reasons. Names only; the section carries no raw id, so
 * there is none to leak here. */
function mainContextBlock(e: MainContextSectionEntry): string[] {
  const out: string[] = [
    `### ${e.kind} — ${cell(e.statement)}`,
    '',
    `- Proposed by: ${cell(e.proposedBy)} (${cell(e.proposedByKind)}) at ${cell(e.proposedAt)}`,
  ];
  if (e.entry) {
    out.push(`- Entered: ${cell(e.entry.at)} — reason \`${cell(e.entry.reason)}\``);
    out.push(
      `- Voted by: ${
        e.entry.votedBy.length
          ? e.entry.votedBy.map((v) => `${cell(v.by)} (${cell(v.kind)}) ${v.position}${v.reason ? ` — ${cell(v.reason)}` : ''}`).join('; ')
          : 'none'
      }`,
    );
    out.push(
      `- Verified by: ${e.entry.verifiedBy.length ? e.entry.verifiedBy.map((v) => `${v.outcome} at ${cell(v.at)}`).join('; ') : 'none'}`,
    );
    // Feature 20260904-095747 (D2 / FR-008): an admin's direct admission
    // prints "admitted by <admin>: <reason>" — the same sentence the item's
    // history shows in the room (`entryReasonText`), so the record and the
    // live view agree word for word.
    if (e.entry.overriddenBy) {
      out.push(
        e.entry.overrideReason
          ? `- Overridden by: admitted by ${cell(e.entry.overriddenBy)}: ${cell(e.entry.overrideReason)}`
          : `- Overridden by: ${cell(e.entry.overriddenBy)}`,
      );
    }
  } else {
    out.push('- Entered: never');
  }
  out.push(
    `- Pulled by: ${e.pulledBy.length ? e.pulledBy.map((p) => `${cell(p.by)} via ${cell(p.channel)} at ${cell(p.at)}`).join('; ') : 'no one'}`,
  );
  if (e.removals.length) {
    out.push('- Removals:');
    for (const r of e.removals) {
      out.push(
        `  - Removed at ${cell(r.at)} — flagged by ${cell(r.flaggedBy)}: ${cell(r.reason)}; voted out by ${
          r.votedOutBy.length ? r.votedOutBy.map((v) => `${cell(v.by)} (${cell(v.kind)})${v.reason ? ` — ${cell(v.reason)}` : ''}`).join('; ') : 'none'
        }${r.restored ? `; restored by ${cell(r.restored.by)} at ${cell(r.restored.at)}` : ''}`,
      );
    }
  }
  out.push(`- Final state: **${e.finalState}**`);
  return out;
}

function ruledOutRows(entries: RuledOutEntry[]): string[] {
  if (!entries.length) return [];
  return [
    '| Line | What was ruled out | By | Basis | Pursued (FR-006 window) | Ruling holds |',
    '| --- | --- | --- | --- | --- | --- |',
    ...entries.map(
      (r) =>
        `| \`${cell(r.lineKey)}\` | ${cell(r.statement)} | ${cell(r.ruledOutBy)} | ${r.basis} | ${cell(windowStr(r.pursued)) || '_never claimed_'} | ${cell(windowStr(r.ruling))} |`,
    ),
  ];
}

function ownershipRows(entries: OwnershipEntry[]): string[] {
  if (!entries.length) return [];
  return [
    '| Line | Holder | Kind | Held (FR-006 window) | Ended | Handed to |',
    '| --- | --- | --- | --- | --- | --- |',
    ...entries.map(
      (o) =>
        `| \`${cell(o.lineKey)}\` — ${cell(o.label)} | ${cell(o.holder)} | ${cell(o.holderKind)} | ${cell(windowStr(o.window))} | ${o.outcome} | ${cell(o.transferredTo)} |`,
    ),
  ];
}

/**
 * Render a post-incident record to Markdown.
 *
 * PURE AND TOTAL: the same draft always renders the same bytes, and no draft
 * makes it throw. Determinism matters for the same reason it matters in
 * `buildPostmortem` — an exported record that differs run to run cannot be
 * compared against the live view it claims to be a copy of.
 *
 * ⚠️ THE CALLER MUST PASS A DRAFT THAT HAS ALREADY BEEN REDACTED. This function
 * has no redactor and will never grow one: a second redaction point is a second
 * ruleset waiting to happen, and FR-051's whole content is that there is exactly
 * one (T188). `ScribeService` owns the boundary; this owns the presentation.
 */
export function renderPostmortemMarkdown(draft: PostmortemDraft): RenderedRecord {
  const label = recordLabel(draft);
  const lines: string[] = [
    `# Post-incident record — ${label}`,
    '',
    '> Generated from the structured incident timeline. Redacted under the same ruleset',
    '> applied to live capture (FR-009/FR-051). The live view is the record of reference;',
    '> this file is a copy taken at a moment.',
    '',
    '## Executive summary',
    '',
    draft.summary,
  ];

  if (draft.rootCause) {
    lines.push(
      '',
      `## ${draft.rootCause.unsupported ? 'Leading hypothesis — unsupported' : 'Root cause'}`,
      '',
      draft.rootCause.statement +
        (draft.rootCause.unsupported
          ? ` (unsupported — cited evidence was denied${draft.rootCause.evidenceDenied?.length ? `: ${draft.rootCause.evidenceDenied.join(', ')}` : ''})`
          : draft.rootCause.confidence != null
            ? ` (${Math.round(draft.rootCause.confidence * 100)}% confidence)`
            : ''),
    );
  } else if (draft.rootCauseEstablished === false) {
    // Feature 20260904-095747 (D4, FR-015): the file says in words that
    // nothing headlines, rather than silently omitting the section. The
    // executive summary above already carries the tensed sentence ("was" for
    // a closed incident, "has been ... yet" for an open draft); this line is
    // tense-neutral so the two never contradict each other.
    lines.push('', '## Root cause', '', noRootCauseExportLine(draft.establishedFindings?.length ?? 0));
  }

  // 2026-09-28 room-trust fixes: what the room admitted to the main context
  // that is not a hypothesis, right after the root cause, so a record with no
  // admitted hypothesis still leads with the work the room accepted.
  // Readable record (same day): a plain class ("Observation"), a readable
  // time, and no seq in the text.
  lines.push(
    ...section(
      'Established findings',
      (draft.establishedFindings ?? []).map((f) => {
        const when = recordTime(f.at);
        return `- "${cell(f.statement)}" (${claimClassLabel(f.claimClass)}), by ${cell(f.by)}; admitted${
          f.admittedBy.length ? ` by ${f.admittedBy.map(cell).join(', ')}` : ''
        }${when ? ` at ${when}` : ''}`;
      }),
    ),
  );

  lines.push(
    ...section(
      'Considered hypotheses',
      // FR-014: a hypothesis that never entered the main context carries the
      // reason it did not, in the claim's own words where there was one.
      draft.consideredHypotheses.map(
        (h) => `- ${h.statement}${h.unsupported ? ' _(unsupported)_' : ''}${h.reason ? ` (not established: ${h.reason})` : ''}`,
      ),
    ),
  );

  // Never a raw id: a participant nobody named reads as their agent's label,
  // or "a teammate" (2026-09-28 readable record).
  lines.push(
    ...section(
      'Participants',
      draft.participants.map(
        (p) =>
          `- **${p.displayName || p.edgeAgentLabel || UNNAMED_ACTOR}**${p.kind ? ` (${p.kind})` : ''}${p.edgeAgentLabel ? ` via ${p.edgeAgentLabel}` : ''}, ${p.contributions} contribution(s): ${p.items.join('; ')}`,
      ),
    ),
  );

  lines.push(...section('Timeline', timelineRows(draft.timeline)));

  if (draft.decisions) {
    lines.push('', '## Decisions', '');
    lines.push(
      ...(draft.decisions.entries.length
        ? draft.decisions.entries.flatMap((d) => [...decisionBlock(d), ''])
        : [draft.decisions.note ?? 'No proposals were opened.']),
    );
  }

  if (draft.ruledOut) {
    lines.push('', '## Ruled out', '');
    lines.push(...(draft.ruledOut.entries.length ? ruledOutRows(draft.ruledOut.entries) : [draft.ruledOut.note ?? 'Nothing was ruled out.']));
  }

  if (draft.ownership) {
    lines.push('', '## Lines of investigation', '');
    lines.push(
      ...(draft.ownership.entries.length
        ? [
            ...ownershipRows(draft.ownership.entries),
            '',
            `${draft.ownership.leaseExpiredCount} line(s) were released because a presence lease expired, not by a hand-off.`,
          ]
        : [draft.ownership.note ?? 'No lines of investigation were claimed.']),
    );
  }

  lines.push(...section('Remediation ledger', draft.remediations.map(ledgerLine)));

  // Every widget built in the room, Beacon's and each responder's agent's,
  // with who built it (2026-09-28 readable record).
  lines.push(...section('Widgets built', draft.widgets.map(widgetLine)));

  lines.push(
    ...section(
      'Shared artifacts',
      draft.artifacts.map((a) => `- ${a.filename} (${a.contentType}) shared by ${a.sharer.displayName}`),
    ),
  );

  if (draft.onCall) {
    lines.push(
      ...section('On-call', [
        `Resolution: ${draft.onCall.outcome}; ${draft.onCall.pagedCount} paged; ${draft.onCall.channelMirrored} message(s) mirrored.`,
        '',
        ...draft.onCall.responders.map(
          (r) => `- ${r.displayName} (${r.role}) — ${r.paged ? 'paged' : 'not paged'}, ${r.engaged ? 'engaged' : 'did not engage'}`,
        ),
      ]),
    );
  }

  if (draft.businessImpact) lines.push(...section('Business impact', businessImpactLines(draft.businessImpact)));

  if (draft.voice) {
    lines.push(
      ...section('Voice summary', [
        `${draft.voice.segmentCount} segment(s), ${Math.round(draft.voice.totalTalkMs / 1000)}s, ${draft.voice.languages.join('/')}.`,
        '',
        ...draft.voice.digest.map((d) => `- ${d}`),
      ]),
    );
  }

  if (draft.wrongContext) {
    lines.push('', '## Wrong-context review', '');
    lines.push(
      ...(draft.wrongContext.entries.length
        ? draft.wrongContext.entries.map(
            (w) =>
              `- **#${w.targetSeq}** “${w.what}” — posted by ${w.postedBy}; ${w.outcome}; ${w.voteOutcome} (${w.voteBreakdown.concurByKind.human} human / ${w.voteBreakdown.concurByKind.agent} agent concurring); voters: ${w.voters.map((v) => `${v.by} ${v.stance}`).join(', ') || 'none'}${w.quarantineWindow ? `; quarantined ${windowStr(w.quarantineWindow)}` : ''}`,
          )
        : [draft.wrongContext.note ?? 'No context was flagged.']),
    );
  }

  if (draft.consideredNotAdmitted) {
    lines.push('', '## Considered, not admitted', '');
    lines.push('_Unvetted material by construction — these claims never earned shared context. NOT findings._', '');
    lines.push(
      ...(draft.consideredNotAdmitted.entries.length
        ? draft.consideredNotAdmitted.entries.map(
            (c) =>
              `- **#${c.claimSeq}** “${c.statement}” — ${c.authoredBy}; ${c.class}; reached ${c.finalLevel}${c.finalShortfall ? `; ${c.finalShortfall.text}` : ''}; positions: ${c.positions.map((pos) => `${pos.by} ${pos.position}`).join(', ') || 'none'}`,
          )
        : [draft.consideredNotAdmitted.note ?? 'No claims were left unadmitted.']),
    );
    if (draft.consideredNotAdmitted.withdrawnCount > 0) {
      lines.push(
        '',
        `${draft.consideredNotAdmitted.withdrawnCount} further claim(s) were withdrawn by their author; the content is not reproduced here.`,
      );
    }
  }

  // Shared-context governance T070 (FR-026): the Main Context — every item's
  // entry trail, pull list and removal trail, as the live governance view holds
  // them. One fold feeds both, so this cannot say something the widget did not.
  if (draft.mainContext) {
    lines.push('', '## Shared context', '');
    lines.push(
      ...(draft.mainContext.entries.length
        ? draft.mainContext.entries.flatMap((e) => [...mainContextBlock(e), ''])
        : [draft.mainContext.note ?? 'No item entered the shared context.']),
    );
    if (draft.mainContext.withdrawnCount > 0) {
      lines.push(
        '',
        `${draft.mainContext.withdrawnCount} item(s) were withdrawn by their author; the content is not reproduced here.`,
      );
    }
  }

  // Research R15 / feature 20260921-101054-war-room-chat-context: rows the
  // room pinned and never later un-pinned. A gated row (a still-staged claim
  // the room never admitted) prints the neutral placeholder text already
  // baked into `PinnedEntry.text` by `buildPostmortem` — this function does
  // no gating of its own, matching every other section's "render what the
  // already-redacted draft says" rule.
  if (draft.pinned) {
    lines.push('', '## Pinned', '');
    lines.push(
      ...draft.pinned.entries.map(
        (p) =>
          `- **#${p.targetSeq}** “${cell(p.text)}”${p.author ? ` — ${cell(p.author)}` : ''} · pinned by ${cell(p.pinnedBy)}${p.pinnedAt ? ` at ${cell(p.pinnedAt)}` : ''}`,
      ),
    );
  }

  lines.push('');
  return {
    filename: `postmortem-${filenameStem(label)}.md`,
    contentType: 'text/markdown',
    content: lines.join('\n'),
  };
}

const PEAK_WORDS: Record<'degraded' | 'partial' | 'full', string> = { degraded: 'degraded', partial: 'partial outage', full: 'full outage' };

/** What the business went through, in plain words (specs/20261017-business-impact-v2 slice 3). Pure. */
export function businessImpactLines(b: NonNullable<PostmortemDraft['businessImpact']>): string[] {
  const lines: string[] = [];
  for (const e of b.affected) {
    const parts: string[] = [e.peakLevel ? `worst: ${PEAK_WORDS[e.peakLevel]}` : 'affected'];
    if (typeof e.durationMinutes === 'number') parts.push(`affected for ${e.durationMinutes} min`);
    else if (e.startedAt) parts.push('still affected when this record was built');
    if (typeof e.rtoMinutes === 'number' && e.recovery) {
      parts.push(e.recovery === 'met' ? `within its ${e.rtoMinutes} min recovery target` : e.recovery === 'breached' ? `past its ${e.rtoMinutes} min recovery target` : `recovery target ${e.rtoMinutes} min`);
    }
    if (typeof e.detectedAfterMinutes === 'number' && e.detectedAfterMinutes > 0) parts.push(`noticed ${e.detectedAfterMinutes} min after it began`);
    if (!e.mapped) parts.push('not linked to the systems this incident touched');
    const confidence = e.established ? '' : ' (working theory)';
    lines.push(`- ${e.title}${confidence}: ${parts.join(', ')}.${e.evidence.length ? ` ${capitalize(e.evidence.join('; '))}.` : ''}`);
  }
  if (b.predictedNotHurt.length) {
    lines.push('', `At risk but never reported affected: ${b.predictedNotHurt.join(', ')}.`);
  }
  if (b.unmapped.length) {
    lines.push('', `Reported affected without a link to what the incident touched, so the map may be missing a dependency: ${b.unmapped.join(', ')}.`);
  }
  return lines;
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
