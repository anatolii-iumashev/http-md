import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlock, parseHttpie, parseRest, scanFences, tokenize } from '../src/parser';

test('HTTPie: method, URL, quoted headers', () => {
  const parsed = parseHttpie(
    'http GET https://api.example.com/users/1 \\\n  Authorization:"Bearer TOKEN" \\\n  Accept:application/json',
  );
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.requests.length, 1);
  const request = parsed.requests[0];
  assert.equal(request.method, 'GET');
  assert.equal(request.url, 'https://api.example.com/users/1');
  assert.deepEqual(request.headers, [
    { name: 'Authorization', value: 'Bearer TOKEN' },
    { name: 'Accept', value: 'application/json' },
  ]);
  assert.equal(request.body, undefined);
  assert.equal(request.startLine, 0);
  assert.equal(request.endLine, 2);
});

test('HTTPie: JSON body from = and :=', () => {
  const parsed = parseHttpie('http POST https://api.example.com/users name=Jason year:=2001 admin:=true');
  const request = parsed.requests[0];
  assert.equal(request.method, 'POST');
  assert.equal(request.bodyKind, 'json');
  assert.deepEqual(JSON.parse(request.body ?? ''), {
    name: 'Jason',
    year: 2001,
    admin: true,
  });
  const contentType = request.headers.find((h) => h.name === 'Content-Type');
  assert.equal(contentType?.value, 'application/json');
});

test('HTTPie: form body', () => {
  const parsed = parseHttpie('http --form POST https://api.example.com/login user=admin pass=s3cret');
  const request = parsed.requests[0];
  assert.equal(request.bodyKind, 'form');
  assert.equal(request.body, 'user=admin&pass=s3cret');
  assert.equal(
    request.headers.find((h) => h.name === 'Content-Type')?.value,
    'application/x-www-form-urlencoded; charset=utf-8',
  );
});

test('HTTPie: query parameters via ==', () => {
  const parsed = parseHttpie('http GET https://api.example.com/search q==cats per_page==10');
  const request = parsed.requests[0];
  assert.deepEqual(request.query, [
    { name: 'q', value: 'cats' },
    { name: 'per_page', value: '10' },
  ]);
});

test('HTTPie: unquoted JSON with spaces', () => {
  const parsed = parseHttpie('http POST https://api.example.com/x payload:={"a": 1, "b": [1, 2]}');
  const request = parsed.requests[0];
  assert.deepEqual(JSON.parse(request.body ?? ''), { payload: { a: 1, b: [1, 2] } });
});

test('HTTPie: shorthand URL and Basic auth', () => {
  const parsed = parseHttpie('http :3000/users -a admin:s3cret');
  const request = parsed.requests[0];
  assert.equal(request.url, 'http://localhost:3000/users');
  assert.equal(
    request.headers.find((h) => h.name.toLowerCase() === 'authorization')?.value,
    'Basic ' + Buffer.from('admin:s3cret').toString('base64'),
  );
});

test('HTTPie: several commands in one block', () => {
  const parsed = parseHttpie('http GET https://a.example.com/1\nhttp DELETE https://a.example.com/1');
  assert.equal(parsed.requests.length, 2);
  assert.deepEqual(
    parsed.requests.map((r) => r.method),
    ['GET', 'DELETE'],
  );
  assert.equal(parsed.requests[1].startLine, 1);
});

test('HTTPie: comments and extra tokens do not break parsing', () => {
  const parsed = parseHttpie('# request\nhttp GET https://a.example.com/1\n# tail');
  assert.equal(parsed.requests.length, 1);
  assert.equal(parsed.requests[0].url, 'https://a.example.com/1');
});

test('REST: a single request with headers and a JSON body', () => {
  const parsed = parseRest(
    ['POST https://api.example.com/users', 'Content-Type: application/json', '', '{"name": "Jason"}'].join(
      '\n',
    ),
  );
  assert.deepEqual(parsed.errors, []);
  const request = parsed.requests[0];
  assert.equal(request.method, 'POST');
  assert.equal(request.url, 'https://api.example.com/users');
  assert.deepEqual(request.headers, [{ name: 'Content-Type', value: 'application/json' }]);
  assert.equal(request.body, '{"name": "Jason"}');
  assert.equal(request.bodyKind, 'json');
});

test('REST: several requests via ### and @name', () => {
  const parsed = parseRest(
    [
      '# @name list',
      'GET https://api.example.com/users',
      '',
      '###',
      '# @name create',
      'POST https://api.example.com/users',
      'Content-Type: application/json',
      '',
      '{"name": "Jason"}',
    ].join('\n'),
  );
  assert.equal(parsed.requests.length, 2);
  assert.equal(parsed.requests[0].name, 'list');
  assert.equal(parsed.requests[1].name, 'create');
  // startLine captures the `# @name` line so the CodeLens sits above the comment
  assert.equal(parsed.requests[1].startLine, 4);
});

test('auto: in .http each ### block detects its own dialect', () => {
  const source = [
    'http GET https://api.example.com/a',
    '',
    '###',
    'POST https://api.example.com/b',
    'Content-Type: application/json',
    '',
    '{"x": 1}',
  ].join('\n');
  const parsed = parseBlock(source, 0, 'auto');
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.requests.length, 2);
  assert.equal(parsed.requests[0].dialect, 'httpie');
  assert.equal(parsed.requests[1].dialect, 'rest');
});

test('markdown: nested fences of different lengths', () => {
  const markdown = [
    '# Document',
    '',
    '````markdown',
    '```http',
    'GET https://a.example.com',
    '```',
    '````',
    '',
    '```rest',
    'GET https://b.example.com',
    '```',
  ].join('\n');
  const blocks = scanFences(markdown);
  assert.deepEqual(
    blocks.map((block) => block.label),
    ['markdown', 'rest'],
  );
  assert.equal(blocks[1].startLine, 9);
  assert.equal(blocks[1].content, 'GET https://b.example.com');
});

test('markdown: env block is recognized as a separate label', () => {
  const markdown = ['```env', 'HOST=localhost', '```'].join('\n');
  const blocks = scanFences(markdown);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].label, 'env');
  assert.equal(blocks[0].content, 'HOST=localhost');
});

test('tokenizer: line continuation and quotes', () => {
  const tokens = tokenize('http GET "https://a.example.com/x y" key="a b"');
  assert.deepEqual(
    tokens.map((t) => t.text),
    ['http', 'GET', '"https://a.example.com/x y"', 'key="a b"'],
  );
});
