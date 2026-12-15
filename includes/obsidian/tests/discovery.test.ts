import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectDocumentVariables,
  discoverMarkdownRequests,
  findRequestByIdentity,
  identityOf,
  locateRequestAtLine,
} from '../src/discovery';
import type { RequestDiscoveryConfig } from '../src/types';

const config: RequestDiscoveryConfig = {
  fenceLabels: ['http', 'rest', 'httpie'],
  httpDialect: 'auto',
};

test('discovery: mixed dialects, several requests and absolute lines', () => {
  const note = [
    '# API', // 0
    '', // 1
    '```httpie', // 2
    'http GET https://example.test/a', // 3
    '```', // 4
    '', // 5
    '```rest', // 6
    'POST https://example.test/b', // 7
    'Content-Type: application/json', // 8
    '', // 9
    '{"x": 1}', // 10
    '```', // 11
    '', // 12
    '```http', // 13
    'http GET https://example.test/c', // 14
    '', // 15
    '###', // 16
    '', // 17
    'GET https://example.test/d', // 18
    '```', // 19
  ].join('\n');

  const located = discoverMarkdownRequests(note, config);
  assert.equal(located.errors.length, 0);
  assert.deepEqual(
    located.requests.map((item) => [item.request.dialect, item.startLine, item.label]),
    [
      ['httpie', 3, 'httpie'],
      ['rest', 7, 'rest'],
      ['httpie', 14, 'http'],
      ['rest', 17, 'http'],
    ],
  );
});

test('discovery: cursor selection picks the containing request only', () => {
  const note = [
    '```httpie',
    'http GET https://example.test/a',
    'http GET https://example.test/b',
    '```',
  ].join('\n');
  const located = discoverMarkdownRequests(note, config);
  assert.equal(located.requests.length, 2);
  assert.equal(locateRequestAtLine(located, 1)?.request.url, 'https://example.test/a');
  assert.equal(locateRequestAtLine(located, 2)?.request.url, 'https://example.test/b');
  assert.equal(locateRequestAtLine(located, 0), undefined);
  assert.equal(locateRequestAtLine(located, 3), undefined);
});

test('identity: the start line wins, a shifted request is found by method and URL', () => {
  const note = ['```httpie', 'http GET https://example.test/a', '```'].join('\n');
  const located = discoverMarkdownRequests(note, config);
  const identity = identityOf(located.requests[0]);

  assert.equal(findRequestByIdentity(located, identity)?.startLine, 1);

  const shifted = discoverMarkdownRequests(`intro\n\n${note}`, config);
  assert.equal(findRequestByIdentity(shifted, identity)?.startLine, 3);

  const replaced = discoverMarkdownRequests(
    ['```httpie', 'http GET https://example.test/other', '```'].join('\n'),
    config,
  );
  assert.equal(findRequestByIdentity(replaced, identity)?.request.url, 'https://example.test/other');
});

test('discovery: a bash label finds requests inside a shell script', () => {
  const shellConfig: RequestDiscoveryConfig = {
    fenceLabels: ['http', 'rest', 'httpie', 'bash'],
    httpDialect: 'auto',
  };
  const note = [
    '# Shell',
    '```bash',
    `echo '{"a": 1}' | http POST https://example.test/x Content-Type:application/json`,
    '```',
  ].join('\n');
  const located = discoverMarkdownRequests(note, shellConfig);
  assert.deepEqual(located.errors, []);
  assert.equal(located.requests.length, 1);
  assert.equal(located.requests[0].label, 'bash');
  assert.equal(located.requests[0].request.body, '{"a": 1}');
  assert.equal(located.requests[0].startLine, 2);
});

test('discovery: note env blocks feed the variables', () => {
  const note = ['```env', 'BASE_URL=https://note.test', 'TOKEN=note-token', '```'].join('\n');
  assert.deepEqual(collectDocumentVariables(note), {
    BASE_URL: 'https://note.test',
    TOKEN: 'note-token',
  });
});
