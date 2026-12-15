import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findMatches, stepMatch } from '../src/find';

test('find: matches a single text node case-insensitively', () => {
  const result = findMatches(['Hello world'], 'hello');

  assert.equal(result.total, 1);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.matches[0].from, { node: 0, offset: 0 });
  assert.deepEqual(result.matches[0].to, { node: 0, offset: 5 });
});

test('find: a match may span several highlighted tokens', () => {
  const result = findMatches(['Content-Type', ': ', 'application/json'], 'type: app');

  assert.equal(result.total, 1);
  assert.deepEqual(result.matches[0].from, { node: 0, offset: 8 });
  assert.deepEqual(result.matches[0].to, { node: 2, offset: 3 });
});

test('find: case sensitivity can be requested', () => {
  assert.equal(findMatches(['Hello hello'], 'hello', { caseSensitive: true }).total, 1);
  assert.equal(findMatches(['Hello hello'], 'hello').total, 2);
});

test('find: matches do not overlap and keep their order', () => {
  const result = findMatches(['aaaa'], 'aa');

  assert.equal(result.total, 2);
  assert.equal(result.matches[0].start, 0);
  assert.equal(result.matches[1].start, 2);
});

test('find: the limit stops the list but the total keeps counting', () => {
  const result = findMatches(['aaaa'], 'a', { limit: 2 });

  assert.equal(result.matches.length, 2);
  assert.equal(result.total, 4);
  assert.equal(result.truncated, true);
});

test('find: an empty query matches nothing', () => {
  const result = findMatches(['anything'], '');

  assert.deepEqual(result.matches, []);
  assert.equal(result.total, 0);
});

test('find: empty text nodes are skipped when mapping positions', () => {
  const result = findMatches(['ab', '', 'cd'], 'bc');

  assert.equal(result.total, 1);
  assert.deepEqual(result.matches[0].from, { node: 0, offset: 1 });
  assert.deepEqual(result.matches[0].to, { node: 2, offset: 1 });
});

test('find: stepping wraps in both directions', () => {
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(1, 3, 1), 2);
  assert.equal(stepMatch(0, 0, 1), 0);
  assert.equal(stepMatch(-1, 4, 1), 0);
});
