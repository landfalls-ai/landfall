// extraction-business.test.mjs — specs/20261017-business-process-impact: the schema is the LLM-facing
// contract; the document-text check that makes it safe lives in @landfall/architecture-map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BusinessProcessExtractionSchema, extractBusinessProcesses } from '../src/extraction-business.mjs';

test('accepts a well-formed set of processes, defaulting the optional fields', () => {
  const parsed = BusinessProcessExtractionSchema.parse({
    processes: [
      { title: 'Checkout', summary: 'Customers pay', criticalityTier: 1, rtoMinutes: 30, dependsOn: ['payments-api'] },
      { title: 'Payroll run' },
    ],
  });
  assert.equal(parsed.processes.length, 2);
  assert.deepEqual(parsed.processes[1].dependsOn, []);
  assert.equal(parsed.processes[1].summary, '');
});

test('rejects a tier outside 1..4, a non-positive recovery time and an empty title', () => {
  assert.throws(() => BusinessProcessExtractionSchema.parse({ processes: [{ title: 'X', criticalityTier: 5 }] }));
  assert.throws(() => BusinessProcessExtractionSchema.parse({ processes: [{ title: 'X', rtoMinutes: 0 }] }));
  assert.throws(() => BusinessProcessExtractionSchema.parse({ processes: [{ title: '' }] }));
});

test('accepts nulls for absent attributes', () => {
  const parsed = BusinessProcessExtractionSchema.parse({ processes: [{ title: 'X', owner: null, rtoMinutes: null, workaround: null }] });
  assert.equal(parsed.processes[0].owner, null);
});

test('extractBusinessProcesses is exported as a function', () => {
  assert.equal(typeof extractBusinessProcesses, 'function');
});
