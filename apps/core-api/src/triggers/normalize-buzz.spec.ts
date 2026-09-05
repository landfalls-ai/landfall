// normalize-buzz.spec.ts — feature 20260905-104436-buzz-acp-integration, US4
// (contracts/buzz-trigger-webhook.md). The function sits directly behind a
// PUBLIC endpoint, so most of this file feeds it bodies a well-behaved Buzz
// workflow would never send.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeBuzz, readBuzzWebhookBody, BUZZ_TEXT_MAX_BYTES } from './normalize';
import { resolveTrigger } from './resolve';

const FIXTURE = JSON.parse(
  readFileSync(
    join(__dirname, '../../test/fixtures/buzz-workflow/reaction-added.json'),
    'utf8',
  ),
) as Record<string, unknown>;

function body(overrides: Record<string, unknown> = {}) {
  return { ...FIXTURE, ...overrides };
}

describe('readBuzzWebhookBody', () => {
  it('reads a JSON body', () => {
    const parsed = readBuzzWebhookBody(body());
    expect(parsed.channelId).toBe(FIXTURE['channel_id']);
    expect(parsed.messageId).toBe(FIXTURE['message_id']);
    expect(parsed.authorPubkey).toBe(FIXTURE['author_pubkey']);
    expect(parsed.timestamp).toBe(1757065260);
    expect(parsed.emoji).toBe('🚨');
    expect(parsed.trigger).toBe('reaction_added');
  });

  it('reads a form body where every value is a string, identically', () => {
    const asForm = Object.fromEntries(
      Object.entries(FIXTURE).map(([k, v]) => [k, String(v)]),
    );
    const { raw: _formRaw, ...fromForm } = readBuzzWebhookBody(asForm);
    const { raw: _jsonRaw, ...fromJson } = readBuzzWebhookBody(body());
    // Everything the normalizer reads is identical; only `raw` (kept verbatim
    // for provenance) differs, because the form carried strings.
    expect(fromForm).toEqual(fromJson);
  });

  it('accepts `author` as the pubkey field, the raw template-variable name', () => {
    const { author_pubkey: _drop, ...rest } = FIXTURE;
    const parsed = readBuzzWebhookBody({ ...rest, author: 'ab'.repeat(32) });
    expect(parsed.authorPubkey).toBe('ab'.repeat(32));
  });

  it('is total: a non-object, a null and an array all read as empty ids', () => {
    for (const payload of [null, undefined, 42, 'text', [1, 2]]) {
      const parsed = readBuzzWebhookBody(payload);
      expect(parsed.channelId).toBe('');
      expect(parsed.messageId).toBe('');
      expect(parsed.text).toBe('');
    }
  });

  it('caps text at the timeline budget without splitting a code point', () => {
    const long = '🚨'.repeat(BUZZ_TEXT_MAX_BYTES); // 4 bytes each
    const parsed = readBuzzWebhookBody(body({ text: long }));
    expect(Buffer.byteLength(parsed.text, 'utf8')).toBeLessThanOrEqual(BUZZ_TEXT_MAX_BYTES);
    expect(parsed.text).not.toContain('�');
  });

  it('drops a timestamp it cannot read rather than inventing one', () => {
    expect(readBuzzWebhookBody(body({ timestamp: 'yesterday' })).timestamp).toBeUndefined();
    expect(readBuzzWebhookBody(body({ timestamp: Number.NaN })).timestamp).toBeUndefined();
  });
});

describe('normalizeBuzz', () => {
  const normalized = normalizeBuzz(readBuzzWebhookBody(body()));

  it('is stamped as the buzz source with the message id as the ATTACH identity', () => {
    expect(normalized.source).toBe('buzz');
    expect(normalized.externalRef).toMatchObject({
      system: 'buzz',
      id: FIXTURE['message_id'],
      url: `buzz://message?channel=${FIXTURE['channel_id']}&id=${FIXTURE['message_id']}`,
    });
    expect(normalized.kind).toBe('trigger');
  });

  it('always derives the delivery id — Buzz exposes no run id', () => {
    expect(normalized.deliveryIdSource).toBe('derived');
    expect(normalized.externalRef?.deliveryId).toMatch(/^[0-9a-f]{64}$/);
    // Same bytes, same delivery id; a changed message, a different one.
    expect(normalizeBuzz(readBuzzWebhookBody(body())).externalRef?.deliveryId).toBe(
      normalized.externalRef?.deliveryId,
    );
    expect(normalizeBuzz(readBuzzWebhookBody(body({ text: 'other' }))).externalRef?.deliveryId).not.toBe(
      normalized.externalRef?.deliveryId,
    );
  });

  it('titles the incident from the first line, prefixed and capped at 120', () => {
    expect(normalized.title).toBe('Buzz: checkout is DOWN for EU customers since 09:41, 5xx from the edge');
    const long = normalizeBuzz(readBuzzWebhookBody(body({ text: `${'a'.repeat(300)}\nsecond line` })));
    expect(long.title.startsWith('Buzz: ')).toBe(true);
    expect(long.title.length).toBeLessThanOrEqual(126);
    expect(long.title.endsWith('…')).toBe(true);
    expect(long.title).not.toContain('second line');
  });

  it('proposes sev2 on an outage keyword and sev3 otherwise, with truthful provenance', () => {
    const down = resolveTrigger(normalized);
    expect(down.proposedSeverity).toBe('sev2');
    expect(down.severityBasis).toBe('buzz keyword=down');

    const calm = resolveTrigger(normalizeBuzz(readBuzzWebhookBody(body({ text: 'can someone look at the dashboard?' }))));
    expect(calm.proposedSeverity).toBe('sev3');
    expect(calm.severityBasis).toBe('buzz default');
  });

  it('reads the timestamp as the occurrence time and falls back to now', () => {
    expect(normalized.occurredAt).toBe(new Date(1757065260 * 1000).toISOString());
    const before = Date.now();
    const noStamp = normalizeBuzz(readBuzzWebhookBody(body({ timestamp: undefined })));
    expect(Date.parse(noStamp.occurredAt)).toBeGreaterThanOrEqual(before - 1000);
  });

  it('keeps the whole body as provenance and the channel as an entity hint', () => {
    expect(normalized.rawPayload).toMatchObject({ channel_id: FIXTURE['channel_id'], emoji: '🚨' });
    expect(normalized.entityHints).toEqual([`channel:${FIXTURE['channel_id']}`]);
  });

  it('never throws on an empty text', () => {
    const empty = normalizeBuzz(readBuzzWebhookBody(body({ text: '' })));
    expect(empty.title).toMatch(/^Buzz: message [0-9a-f]{8}$/);
    expect(empty.rawSummary).toBe('');
  });
});
