import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatResponse } from '../../vs-code/src/render';
import type { ResponseData } from '../../vs-code/src/render';
import { buildResponseHighlight } from '../src/highlight';
import { buildResponseLayout, lineText, linesText } from '../src/layout';
import type { StructuredLayout } from '../src/layout';

const LABEL = 'GET https://example.test/x';

function responseData(overrides: Partial<ResponseData> = {}): ResponseData {
  return {
    status: 200,
    statusText: 'OK',
    httpVersion: 'HTTP/1.1',
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    text: '{"a":1}',
    isBinary: false,
    timeMs: 12,
    size: 10,
    redirects: [],
    finalUrl: 'https://example.test/x',
    transport: 'native',
    ...overrides,
  };
}

function layoutOf(data: ResponseData, label = LABEL): ReturnType<typeof buildResponseLayout> {
  return buildResponseLayout(buildResponseHighlight(formatResponse(data, label, []), data));
}

function structured(layout: ReturnType<typeof buildResponseLayout>): StructuredLayout {
  assert.equal(layout.mode, 'structured');
  if (layout.mode !== 'structured') {
    throw new Error('expected structured layout');
  }
  return layout;
}

function requestText(layout: StructuredLayout): string {
  return linesText(layout.request);
}

test('layout: native output splits into request, status, headers, body and meta', () => {
  const data = responseData();
  const source = formatResponse(data, LABEL, []);
  const layout = structured(layoutOf(data));

  assert.equal(requestText(layout), LABEL);
  assert.equal(layout.status ? lineText(layout.status) : '', 'HTTP/1.1 200 OK');
  assert.equal(layout.headers.length, 1);
  assert.equal(layout.headers[0].name, 'Content-Type');
  assert.equal(layout.headers[0].value, 'application/json');
  assert.equal(layout.headers[0].raw, 'Content-Type: application/json');
  assert.equal(layout.body.text, JSON.stringify({ a: 1 }, null, 2));
  assert.equal(layout.body.language, 'json');
  assert.equal(layout.body.oversized, false);
  assert.match(layout.meta, /^— 12 ms · 10 B$/);

  // The blocks still describe the formatted text exactly; only the structural
  // blank lines become section spacing.
  const rebuilt = [
    requestText(layout),
    lineText(layout.status ?? []),
    layout.headers.map((header) => header.raw).join('\n'),
    '',
    layout.body.text,
    '',
    layout.meta,
  ].join('\n');
  assert.equal(rebuilt, source);
});

test('layout: redirects stay with the request lines', () => {
  const data = responseData({
    redirects: [{ status: 302, location: 'https://example.test/next' }],
    finalUrl: 'https://example.test/final',
  });
  const layout = structured(layoutOf(data));

  assert.equal(layout.request.length, 3);
  assert.equal(
    requestText(layout),
    `${LABEL}\n→ 302 https://example.test/next\n→ https://example.test/final`,
  );
});

test('layout: an empty body keeps its section', () => {
  const data = responseData({ headers: [], text: '' });
  const layout = structured(layoutOf(data));

  assert.equal(layout.body.text, '');
  assert.equal(layout.body.language, 'plain');
  assert.equal(layout.headers.length, 0);
});

test('layout: raw HTTPie output finds its own headers and body', () => {
  const raw = [
    'HTTP/1.1 200 OK',
    'Content-Type: application/json',
    'X-Trace: abc',
    '',
    '{',
    '  "ok": true',
    '}',
  ].join('\n');
  const data = responseData({ transport: 'httpie-cli', rawOutput: raw, headers: [], text: '' });
  const layout = structured(layoutOf(data));

  assert.equal(layout.request.length, 0);
  assert.equal(layout.status ? lineText(layout.status) : '', 'HTTP/1.1 200 OK');
  assert.deepEqual(layout.headers.map((header) => [header.name, header.value]), [
    ['Content-Type', 'application/json'],
    ['X-Trace', 'abc'],
  ]);
  assert.equal(layout.body.text, '{\n  "ok": true\n}');
  assert.equal(layout.body.language, 'json');
  assert.equal(layout.meta, '');
});

test('layout: raw output without HTTP structure stays one plain text', () => {
  const raw = 'just some text\nno status here';
  const data = responseData({ transport: 'httpie-cli', rawOutput: raw, headers: [], text: '' });
  const layout = layoutOf(data);

  assert.equal(layout.mode, 'plain');
  if (layout.mode === 'plain') {
    assert.equal(layout.text, raw);
  }
});

test('layout: invalid JSON is kept verbatim and still marked as JSON', () => {
  const data = responseData({ text: '{not json' });
  const source = formatResponse(data, LABEL, []);
  const layout = structured(layoutOf(data));

  assert.equal(layout.body.text, '{not json');
  assert.equal(layout.body.language, 'json');
  assert.ok(source.includes(layout.body.text));
});
