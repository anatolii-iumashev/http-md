import assert from 'node:assert/strict';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { discoverMarkdownRequests, identityOf } from '../src/discovery';
import type { RequestDiscoveryConfig } from '../src/types';
import { RequestRunner } from '../src/runner';
import type { RunnerHost } from '../src/runner';
import type { LastRun, RunSource } from '../src/state';

const config: RequestDiscoveryConfig = {
  fenceLabels: ['http', 'rest', 'httpie'],
  httpDialect: 'auto',
};

interface Harness {
  runner: RequestRunner;
  shown: LastRun[];
  errors: string[];
  setNote(text: string): void;
}

function harness(base: string): Harness {
  let note = '';
  const shown: LastRun[] = [];
  const errors: string[] = [];
  const host: RunnerHost = {
    readNote: async () => note,
    loadEnv: async () => ({ BASE_URL: base }),
    executionOptions: () => ({
      executionMode: 'native',
      timeoutMs: 5000,
      followRedirects: true,
      verifyTls: true,
      httpieCliPath: 'http',
    }),
    discoveryConfig: () => config,
    showRun: (run) => {
      shown.push(run);
    },
    notifyError: (message) => {
      errors.push(message);
    },
  };
  return {
    runner: new RequestRunner(host),
    shown,
    errors,
    setNote: (text) => {
      note = text;
    },
  };
}

function sourceFor(note: string, requestIndex: number, path = 'notes/api.md'): RunSource {
  const located = discoverMarkdownRequests(note, config);
  const locatedRequest = located.requests[requestIndex];
  assert.ok(locatedRequest, `request #${requestIndex} not parsed`);
  return { ...identityOf(locatedRequest), path };
}

function startServer(): Promise<{ server: http.Server; base: string; hits: string[] }> {
  const hits: string[] = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    hits.push(url.pathname);
    if (url.pathname === '/slow') {
      setTimeout(() => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ slow: true }));
      }, 150);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ path: url.pathname, query: url.search }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ server, base: `http://127.0.0.1:${address.port}`, hits });
    });
  });
}

test('runner: note env wins, secrets are masked and the view gets the run', async () => {
  const { server, base, hits } = await startServer();
  const test_ = harness(base);
  try {
    const note = [
      '```env',
      `BASE_URL=${base}`,
      'TOKEN=note-token-value',
      '```',
      '',
      '```httpie',
      'http GET {{BASE_URL}}/first Authorization:"Bearer {{TOKEN}}"',
      '```',
    ].join('\n');
    test_.setNote(note);

    const run = await test_.runner.send(sourceFor(note, 0));
    assert.ok(run);
    assert.equal(run?.kind, 'response');
    assert.equal(hits[0], '/first');
    assert.equal(test_.shown.length, 1);
    assert.equal(test_.errors.length, 0);
    if (run?.kind !== 'response') {
      return;
    }
    assert.equal(run.data.status, 200);
    assert.match(run.formatted, /HTTP\/1\.1 200 OK/);
    assert.match(run.formatted, /"path": "\/first"/);
    assert.doesNotMatch(run.formatted, /note-token-value/);
  } finally {
    server.close();
  }
});

test('runner: the env file supplies variables the note does not declare', async () => {
  const { server, base } = await startServer();
  const test_ = harness(base);
  try {
    const note = ['```httpie', 'http GET {{BASE_URL}}/second', '```'].join('\n');
    test_.setNote(note);
    const run = await test_.runner.send(sourceFor(note, 0));
    assert.equal(run?.kind, 'response');
    if (run?.kind === 'response') {
      assert.match(run.formatted, /"path": "\/second"/);
    }
  } finally {
    server.close();
  }
});

test('runner: an older parallel request cannot replace a newer answer', async () => {
  const { server, base } = await startServer();
  const test_ = harness(base);
  try {
    const note = [
      '```httpie',
      'http GET {{BASE_URL}}/slow',
      'http GET {{BASE_URL}}/fast',
      '```',
    ].join('\n');
    test_.setNote(note);
    const slow = test_.runner.send(sourceFor(note, 0));
    const fast = test_.runner.send(sourceFor(note, 1));

    const fastRun = await fast;
    const slowRun = await slow;

    assert.equal(fastRun?.kind, 'response');
    assert.equal(slowRun, undefined, 'a stale completion must not produce a run');
    assert.equal(test_.runner.lastRun?.kind, 'response');
    assert.match(test_.runner.lastRun?.label ?? '', /\/fast/);
    assert.equal(test_.shown.length, 1, 'only the newest run reaches the view');
  } finally {
    server.close();
  }
});

test('runner: Repeat reads the note again and sends its current text', async () => {
  const { server, base, hits } = await startServer();
  const test_ = harness(base);
  try {
    const firstNote = ['```httpie', 'http GET {{BASE_URL}}/first', '```'].join('\n');
    test_.setNote(firstNote);
    const first = await test_.runner.send(sourceFor(firstNote, 0));
    assert.equal(first?.kind, 'response');

    const secondNote = ['```httpie', 'http GET {{BASE_URL}}/second', '```'].join('\n');
    test_.setNote(secondNote);
    const repeated = await test_.runner.repeat();
    assert.equal(repeated?.kind, 'response');
    assert.deepEqual(hits, ['/first', '/second']);
  } finally {
    server.close();
  }
});

test('runner: missing variables stay errors without sending a request', async () => {
  const { server, base, hits } = await startServer();
  const test_ = harness(base);
  try {
    const note = ['```httpie', 'http GET {{MISSING}}/x', '```'].join('\n');
    test_.setNote(note);
    const run = await test_.runner.send(sourceFor(note, 0));
    assert.equal(run, undefined);
    assert.equal(test_.runner.lastRun?.kind, 'error');
    assert.match(test_.errors[0] ?? '', /variable "\{\{MISSING\}\}" not found/);
    assert.deepEqual(hits, [], 'a request with a missing variable must not be sent');
  } finally {
    server.close();
  }
});
