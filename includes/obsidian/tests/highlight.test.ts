import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatResponse } from '../../vs-code/src/render';
import type { ResponseData } from '../../vs-code/src/render';
import { BODY_TOKENIZE_LIMIT, buildResponseHighlight } from '../src/highlight';
import type { HighlightModel } from '../src/highlight';
import { RenderGeneration } from '../src/generation';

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

function formatted(data: ResponseData, label = LABEL): string {
  return formatResponse(data, label, []);
}

function textOf(model: HighlightModel): string {
  return model.segments.map((segment) => segment.text).join('');
}

function kindsOf(model: HighlightModel): string[] {
  return model.segments.map((segment) => segment.kind);
}

function bodyOf(model: HighlightModel): string {
  return model.segments
    .filter((segment) => segment.kind === 'body')
    .map((segment) => segment.text)
    .join('');
}

test('highlight: native JSON is split into request, status, header and body', () => {
  const data = responseData();
  const source = formatted(data);
  const model = buildResponseHighlight(source, data);

  assert.equal(textOf(model), source);
  assert.equal(model.bodyLanguage, 'json');
  assert.equal(model.bodyOversized, false);
  const kinds = kindsOf(model);
  assert.ok(kinds.includes('request-method'));
  assert.ok(kinds.includes('request-url'));
  assert.ok(kinds.includes('status-version'));
  assert.ok(kinds.includes('status-code'));
  assert.ok(kinds.includes('status-reason'));
  assert.ok(kinds.includes('header-name'));
  assert.ok(kinds.includes('header-value'));
  assert.ok(kinds.includes('meta'));
  assert.equal(bodyOf(model), JSON.stringify({ a: 1 }, null, 2));
});

test('highlight: request name, redirects and an empty body keep the exact text', () => {
  const data = responseData({
    redirects: [{ status: 302, location: 'https://example.test/next' }],
    finalUrl: 'https://example.test/final',
    headers: [],
    text: '',
  });
  const source = formatted(data, `${LABEL} · My request`);
  const model = buildResponseHighlight(source, data);

  assert.equal(textOf(model), source);
  const kinds = kindsOf(model);
  assert.ok(kinds.includes('request-name'));
  assert.ok(kinds.includes('redirect-arrow'));
  assert.ok(kinds.includes('redirect-status'));
  assert.ok(kinds.includes('redirect-location'));
  assert.equal(bodyOf(model), '');
  assert.equal(model.bodyLanguage, 'plain');
});

test('highlight: markup, CSS and JavaScript are chosen by content type', () => {
  const cases: Array<[string, string, HighlightModel['bodyLanguage']]> = [
    ['text/html', '<h1>Hi</h1>', 'markup'],
    ['application/xml', '<root />', 'markup'],
    ['text/css', 'body { color: red; }', 'css'],
    ['application/javascript', 'const x = 1;', 'javascript'],
  ];
  for (const [contentType, body, expected] of cases) {
    const data = responseData({ headers: [{ name: 'Content-Type', value: contentType }], text: body });
    const model = buildResponseHighlight(formatted(data), data);
    assert.equal(model.bodyLanguage, expected, contentType);
    assert.equal(textOf(model), formatted(data));
    assert.equal(bodyOf(model), body);
  }
});

test('highlight: JSON and markup are detected from the body when the type is missing', () => {
  const markup = responseData({ headers: [], text: '<!doctype html><p>x</p>' });
  const markupModel = buildResponseHighlight(formatted(markup), markup);
  assert.equal(markupModel.bodyLanguage, 'markup');
  assert.equal(bodyOf(markupModel), markup.text);

  const json = responseData({ headers: [], text: '{"b":2}' });
  const jsonModel = buildResponseHighlight(formatted(json), json);
  assert.equal(jsonModel.bodyLanguage, 'json');
  assert.equal(bodyOf(jsonModel), JSON.stringify({ b: 2 }, null, 2));
});

test('highlight: CSV, binary placeholders and unknown bodies stay plain', () => {
  const csv = responseData({ headers: [{ name: 'Content-Type', value: 'text/csv' }], text: 'a,b\n1,2' });
  assert.equal(buildResponseHighlight(formatted(csv), csv).bodyLanguage, 'plain');

  const binary = responseData({
    headers: [{ name: 'Content-Type', value: 'application/octet-stream' }],
    text: '<binary response: 10 B>',
    isBinary: true,
  });
  assert.equal(buildResponseHighlight(formatted(binary), binary).bodyLanguage, 'plain');

  const unknown = responseData({ headers: [{ name: 'Content-Type', value: 'text/plain' }], text: 'hello' });
  assert.equal(buildResponseHighlight(formatted(unknown), unknown).bodyLanguage, 'plain');
});

test('highlight: invalid JSON stays the response text', () => {
  const data = responseData({ text: '{not json' });
  const source = formatted(data);
  const model = buildResponseHighlight(source, data);
  assert.equal(model.bodyLanguage, 'json');
  assert.equal(bodyOf(model), '{not json');
  assert.equal(textOf(model), source);
});

test('highlight: an oversized body is not handed to Prism', () => {
  const data = responseData({ text: 'x'.repeat(BODY_TOKENIZE_LIMIT + 1) });
  const source = formatted(data);
  const model = buildResponseHighlight(source, data);
  assert.equal(model.bodyOversized, true);
  assert.equal(model.bodyLanguage, 'plain');
  assert.ok(kindsOf(model).includes('status-code'), 'HTTP lines keep their structure');
  assert.equal(textOf(model), source);
});

test('highlight: masking is preserved and never reversed', () => {
  const data = responseData({
    headers: [{ name: 'Authorization', value: 'Bearer super-secret' }],
    text: '{"token":"super-secret"}',
  });
  const source = formatResponse(data, LABEL, ['super-secret']);
  const model = buildResponseHighlight(source, data);

  assert.equal(textOf(model), source);
  assert.doesNotMatch(textOf(model), /super-secret/);
  assert.match(bodyOf(model), /\*\*\*/);
});

test('highlight: raw HTTPie output finds its own status, headers and body', () => {
  const raw = [
    'HTTP/1.1 200 OK',
    'Content-Type: application/json',
    '',
    '{',
    '  "ok": true',
    '}',
  ].join('\n');
  const data = responseData({ transport: 'httpie-cli', rawOutput: raw, headers: [], text: '' });
  const model = buildResponseHighlight(formatted(data), data);

  assert.equal(textOf(model), raw);
  assert.equal(model.bodyLanguage, 'json');
  const kinds = kindsOf(model);
  assert.ok(kinds.includes('status-code'));
  assert.ok(kinds.includes('header-name'));
  assert.ok(kinds.includes('header-value'));
  assert.equal(bodyOf(model), '{\n  "ok": true\n}');
});

test('highlight: raw output with no HTTP structure stays plain text', () => {
  const raw = 'just some text\nno status here';
  const data = responseData({ transport: 'httpie-cli', rawOutput: raw, headers: [], text: '' });
  const model = buildResponseHighlight(formatted(data), data);

  assert.equal(textOf(model), raw);
  assert.equal(model.bodyLanguage, 'plain');
  assert.equal(model.segments.length, 1);
  assert.equal(model.segments[0].kind, 'body');
});

test('generation: a late enhancement cannot replace a newer render', () => {
  const generation = new RenderGeneration();
  const first = generation.next();
  assert.equal(generation.isCurrent(first), true);

  const second = generation.next();
  assert.notEqual(first, second);
  assert.equal(generation.isCurrent(first), false);
  assert.equal(generation.isCurrent(second), true);
});
