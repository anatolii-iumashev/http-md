import assert from 'node:assert/strict';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import * as zlib from 'node:zlib';
import { test } from 'node:test';
import { executeNative } from '../src/execute/native';
import type { Config } from '../src/config';
import { parseHttpie } from '../src/parser';
import { formatResponse, ghostSummary, maskSecrets } from '../src/render';

const config: Config = {
  executionMode: 'native',
  showCodeLens: true,
  resultDisplay: 'ghost',
  timeoutMs: 5000,
  followRedirects: true,
  verifyTls: true,
  httpieCliPath: 'http',
  fenceLabels: ['http', 'rest', 'httpie'],
  httpDialect: 'auto',
  registerHttpieLanguage: true,
  registerRestLanguage: true,
  envFiles: [],
  showStatusBar: false,
};

function startServer(): Promise<{ server: http.Server; base: string }> {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');

    if (url.pathname === '/json') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ ok: true, items: [1, 2, 3] }));
      return;
    }

    if (url.pathname === '/gzip') {
      const payload = zlib.gzipSync(JSON.stringify({ packed: true }));
      response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      response.end(payload);
      return;
    }

    if (url.pathname === '/redirect') {
      response.writeHead(302, { Location: '/json' });
      response.end();
      return;
    }

    if (url.pathname === '/error') {
      response.writeHead(500, { 'Content-Type': 'text/plain' });
      response.end('boom');
      return;
    }

    if (url.pathname === '/echo') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            method: request.method,
            contentType: request.headers['content-type'] ?? null,
            body: Buffer.concat(chunks).toString('utf8'),
            query: url.search,
          }),
        );
      });
      return;
    }

    response.writeHead(404);
    response.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ server, base: `http://127.0.0.1:${address.port}` });
    });
  });
}

test('native: GET JSON, headers and response formatting', async () => {
  const { server, base } = await startServer();
  try {
    const request = parseHttpie(`http GET ${base}/json Accept:application/json`).requests[0];
    const data = await executeNative(request, config);

    assert.equal(data.status, 200);
    assert.equal(data.isBinary, false);
    assert.deepEqual(JSON.parse(data.text), { ok: true, items: [1, 2, 3] });
    assert.ok(data.timeMs >= 0);
    assert.ok(data.headers.some((header) => header.name === 'content-type'));

    const formatted = formatResponse(data, 'GET /json', []);
    assert.match(formatted, /HTTP\/1\.1 200 OK/);
    assert.match(formatted, /"ok": true/);

    const summary = ghostSummary(data);
    assert.equal(summary.severity, 'ok');
    assert.match(summary.text, /^▸ 200/);
  } finally {
    server.close();
  }
});

test('native: redirect and gzip', async () => {
  const { server, base } = await startServer();
  try {
    const redirectRequest = parseHttpie(`http GET ${base}/redirect`).requests[0];
    const redirected = await executeNative(redirectRequest, config);
    assert.equal(redirected.status, 200);
    assert.equal(redirected.redirects.length, 1);
    assert.equal(redirected.redirects[0].status, 302);

    const gzipRequest = parseHttpie(`http GET ${base}/gzip`).requests[0];
    const gzipped = await executeNative(gzipRequest, config);
    assert.deepEqual(JSON.parse(gzipped.text), { packed: true });
  } finally {
    server.close();
  }
});

test('native: POST with a JSON body and query parameters', async () => {
  const { server, base } = await startServer();
  try {
    const request = parseHttpie(
      `http POST ${base}/echo name=Jason year:=2001 q==cats`,
    ).requests[0];
    const data = await executeNative(request, config);
    const echo = JSON.parse(data.text) as {
      method: string;
      contentType: string;
      body: string;
      query: string;
    };
    assert.equal(echo.method, 'POST');
    assert.match(echo.contentType, /application\/json/);
    assert.deepEqual(JSON.parse(echo.body), { name: 'Jason', year: 2001 });
    assert.equal(echo.query, '?q=cats');
  } finally {
    server.close();
  }
});

test('native: a 500 error yields severity=error', async () => {
  const { server, base } = await startServer();
  try {
    const request = parseHttpie(`http GET ${base}/error`).requests[0];
    const data = await executeNative(request, config);
    assert.equal(data.status, 500);
    assert.equal(ghostSummary(data).severity, 'error');
  } finally {
    server.close();
  }
});

test('maskSecrets hides values', () => {
  assert.equal(maskSecrets('token=abc123secret', ['abc123secret']), 'token=***');
});
