// github-permalink.test.mjs — feature 20260819 follow-up. Pure builder, no I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGithubPermalink } from '../src/github-permalink.mjs';

test('single line: #L{start}, no range', () => {
  assert.equal(
    buildGithubPermalink({ owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 42 }),
    'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L42',
  );
});

test('a real line range: #L{start}-L{end} — matches GitHub\'s own URL scheme (both L\'s), not the display-label format', () => {
  assert.equal(
    buildGithubPermalink({ owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 41, lineEnd: 43 }),
    'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L41-L43',
  );
});

test('lineStart === lineEnd collapses to a single-line fragment, not a zero-width range', () => {
  assert.equal(
    buildGithubPermalink({ owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'x.ts', lineStart: 10, lineEnd: 10 }),
    'https://github.com/acme/checkout/blob/a1b2c3d/x.ts#L10',
  );
});

test('no path: blob URL for the ref alone, no trailing slash', () => {
  assert.equal(buildGithubPermalink({ owner: 'acme', repo: 'checkout', ref: 'main' }), 'https://github.com/acme/checkout/blob/main');
});

test('no lineStart: file-level permalink, no fragment even if a path is given', () => {
  assert.equal(
    buildGithubPermalink({ owner: 'acme', repo: 'checkout', ref: 'main', path: 'src/checkout.ts' }),
    'https://github.com/acme/checkout/blob/main/src/checkout.ts',
  );
});

test('owner/repo/ref/path segments are URL-encoded — a hostile or unusual value cannot break out of the path', () => {
  const url = buildGithubPermalink({ owner: 'a/../b', repo: 'checkout', ref: 'refs/heads/weird branch', path: 'src/a b.ts', lineStart: 1 });
  assert.ok(!url.includes('a/../b'), 'owner segment must be encoded, not passed through raw');
  assert.ok(url.startsWith('https://github.com/'));
});
