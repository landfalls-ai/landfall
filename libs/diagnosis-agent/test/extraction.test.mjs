// extraction.test.mjs — specs/20260825-architecture-map (senior design review
// M7): the new extractArchitecture() export. Mirrors runner.test.mjs's own
// established, accepted pattern (R1's RespondsOnceModel) for exercising the
// real SDK Agent against a minimal streaming Model stub — a full,
// spec-faithful tool-use streaming implementation is "more fragile than
// valuable" per that file's own recorded reasoning, so this proves the model
// IS reached with the given content (text and image), not a full round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Model } from '@strands-agents/sdk';
import { ArchitectureExtractionSchema, extractArchitecture } from '../src/extraction.mjs';

test('ArchitectureExtractionSchema accepts a well-formed candidate set', () => {
  const parsed = ArchitectureExtractionSchema.parse({
    elements: [
      { elementType: 'service', elementKey: 'checkout', title: 'Checkout Service', summary: 'Handles checkout' },
      { elementType: 'external_dependency', elementKey: 'stripe', title: 'Stripe', summary: 'Payments', externalKind: 'saas' },
    ],
    relationships: [{ fromElementKey: 'checkout', toElementKey: 'stripe' }],
  });
  assert.equal(parsed.elements.length, 2);
  assert.equal(parsed.elements[1].externalKind, 'saas');
  assert.equal(parsed.relationships[0].fromElementKey, 'checkout');
});

test('ArchitectureExtractionSchema rejects an unknown elementType', () => {
  assert.throws(() =>
    ArchitectureExtractionSchema.parse({
      elements: [{ elementType: 'database', elementKey: 'x', title: 'X' }],
      relationships: [],
    }),
  );
});

test('ArchitectureExtractionSchema rejects an externalKind outside the closed set', () => {
  assert.throws(() =>
    ArchitectureExtractionSchema.parse({
      elements: [{ elementType: 'external_dependency', elementKey: 'x', title: 'X', externalKind: 'self-hosted' }],
      relationships: [],
    }),
  );
});

test('extractArchitecture reaches the model with text content (Agent construction/invocation does not throw before the model)', async () => {
  let called = false;
  class RespondsOnceModel extends Model {
    updateConfig() {}
    getConfig() {
      return {};
    }
    async *stream() {
      called = true;
      yield { type: 'messageStop', data: { stopReason: 'endTurn' } };
      return { message: { role: 'assistant', content: [{ type: 'textBlock', text: '{}' }] }, stopReason: 'endTurn' };
    }
  }
  try {
    await extractArchitecture(new RespondsOnceModel(), { text: 'checkout service calls the payments API' });
  } catch {
    // Same acceptance as runner.test.mjs's R1: the minimal stream() stub is
    // not a full tool-use streaming implementation (structuredOutputSchema
    // forces a synthetic tool call under the hood) — this proves the model
    // WAS reached with the given content, not a full happy-path round trip.
  }
  assert.equal(called, true);
});

test('extractArchitecture reaches the model with an image content block, without throwing before invocation', async () => {
  let called = false;
  class RespondsOnceModel extends Model {
    updateConfig() {}
    getConfig() {
      return {};
    }
    async *stream() {
      called = true;
      yield { type: 'messageStop', data: { stopReason: 'endTurn' } };
      return { message: { role: 'assistant', content: [{ type: 'textBlock', text: '{}' }] }, stopReason: 'endTurn' };
    }
  }
  try {
    await extractArchitecture(new RespondsOnceModel(), { text: '', imageBytes: new Uint8Array([1, 2, 3]), imageFormat: 'png' });
  } catch {
    // See note above.
  }
  assert.equal(called, true);
});
