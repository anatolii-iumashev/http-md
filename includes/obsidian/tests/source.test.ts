import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RequestDiscoveryConfig } from '../src/types';
import { resolveClickTarget } from '../src/source';

const config: RequestDiscoveryConfig = {
  fenceLabels: ['http', 'rest', 'httpie'],
  httpDialect: 'auto',
};

function target(sectionLine: number, overrides: Partial<{ relativeStart: number; source: string }> = {}) {
  return {
    label: 'httpie',
    source: 'http GET https://example.test/a',
    relativeStart: 0,
    requestIndex: 0,
    sectionLine,
    ...overrides,
  };
}

test('reading view: the section line finds the request in fresh note text', () => {
  const note = ['# Note', '', '```httpie', 'http GET https://example.test/a', '```'].join('\n');
  const identity = resolveClickTarget(note, target(2), config);
  assert.equal(identity?.startLine, 3);
  assert.equal(identity?.url, 'https://example.test/a');
});

test('reading view: an edited request still sends its current text', () => {
  const oldNote = ['```httpie', 'http GET https://example.test/a', '```'].join('\n');
  const newNote = ['```httpie', 'http GET https://example.test/changed', '```'].join('\n');
  const identity = resolveClickTarget(newNote, target(0, { source: oldNote }), config);
  assert.equal(identity?.url, 'https://example.test/changed');
});

test('reading view: after lines moved above, identical block text still resolves', () => {
  const source = 'http GET https://example.test/a';
  const note = ['# New intro', '', 'more text', '', '```httpie', source, '```'].join('\n');
  const identity = resolveClickTarget(note, target(-1, { source }), config);
  assert.equal(identity?.startLine, 5);
});

test('reading view: a bash block resolves from its rendered source', () => {
  const shellConfig: RequestDiscoveryConfig = {
    fenceLabels: ['http', 'rest', 'httpie', 'bash'],
    httpDialect: 'auto',
  };
  const source = `echo '{"a": 1}' | http POST https://example.test/x`;
  const note = ['# Note', '', '```bash', source, '```'].join('\n');
  const identity = resolveClickTarget(
    note,
    { label: 'bash', source, relativeStart: 0, requestIndex: 0, sectionLine: -1 },
    shellConfig,
  );
  assert.equal(identity?.startLine, 3);
  assert.equal(identity?.url, 'https://example.test/x');
});

test('reading view: a removed block is an error, not another request', () => {
  const note = ['# No request blocks left', '', 'Just text.'].join('\n');
  assert.equal(resolveClickTarget(note, target(0), config), undefined);
});
