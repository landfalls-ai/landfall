// The code finding widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
// `op: null`: produced ONLY by the finding path (a real finding seq, a server-built
// permalink; contracts/codefinding-widget.md), never built from a query or posted as data.
import { defineWidgetType } from '../plugin';

export const codeFindingWidgetType = defineWidgetType({
  op: null,
  entry: {
    type: 'codeFinding',
    label: 'Code finding',
    purpose: 'A code snippet pinned to a commit, with a permalink, captured when the finding was made.',
    bestFor: ['the exact lines a deploy changed', 'a suspicious configuration value in source', 'evidence read from a repository'],
    dataShape: '{ codeRef: { owner, repo, ref, path?, lineStart?, lineEnd?, pullRequestNumber?, permalink }, snippet: { lines: string[], startLine } }',
    example: {
      codeRef: { provider: 'github', owner: 'acme', repo: 'web-edge', ref: '9f3c1e2a', path: 'src/origin.ts', lineStart: 41, lineEnd: 44, permalink: 'https://github.com/acme/web-edge/blob/9f3c1e2a/src/origin.ts#L41-L44' },
      snippet: { startLine: 41, lines: ['const ttl = 120;', 'export const origin = alb("web-edge-tg", { ttl });'] },
    },
    options: { window: false, queryBacked: false, dataOnly: false },
    layout: { wide: false, defaultHeight: 260 },
  },
});
