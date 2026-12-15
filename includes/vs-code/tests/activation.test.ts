import assert from 'node:assert/strict';
import * as http from 'node:http';
import Module from 'node:module';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createFakeDocument, createVscodeStub } from './vscode-stub';

interface Loader {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
}

function startServer(): Promise<{
  server: http.Server;
  base: string;
  received: Array<{ method?: string; url?: string; body: string }>;
}> {
  const received: Array<{ method?: string; url?: string; body: string }> = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      received.push({
        method: request.method,
        url: request.url,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ server, base: `http://127.0.0.1:${address.port}`, received });
    });
  });
}

test('activation: CodeLens, Send and ghost text work together', async () => {
  const { server, base, received } = await startServer();
  try {
    const markdown = ['```httpie', `http GET ${base}/json Accept:application/json`, '```'].join('\n');
    const markdownUri = new (class {
      scheme = 'file';
      path = '/tmp/demo.md';
      get fsPath(): string {
        return this.path;
      }
      toString(): string {
        return 'file:///tmp/demo.md';
      }
    })();

    const stub = createVscodeStub({ settings: { resultDisplay: 'ghost' } });
    const markdownDocument = createFakeDocument(markdownUri as never, markdown, 'markdown');
    stub.documents.set(markdownUri.toString(), markdownDocument);
    stub.editor.document = markdownDocument;

    const loader = Module as unknown as Loader;
    const originalLoad = loader._load;
    loader._load = function (request: string, ...rest: unknown[]): unknown {
      if (request === 'vscode') {
        return stub.api;
      }
      return originalLoad.call(this, request, ...(rest as [unknown, boolean]));
    };

    const extension = await import('../src/extension');
    const context = { subscriptions: [], secrets: { get: async () => undefined } };
    extension.activate(context as never);

    assert.ok(stub.codeLensProviders.length >= 1);
    const markdownProvider = stub.codeLensProviders[0].provider as {
      provideCodeLenses(document: unknown): Array<{ command?: { title: string; command: string } }>;
    };
    const lenses = markdownProvider.provideCodeLenses(markdownDocument);
    assert.equal(lenses.length, 1);
    assert.equal(lenses[0].command?.command, 'httpMd.send');
    assert.match(lenses[0].command?.title ?? '', /^▶ Send/);

    await stub.api.commands.executeCommand('httpMd.send', markdownUri, 1);

    const output = stub.outputLines.join('\n');
    assert.match(output, /HTTP\/1\.1 200 OK/);
    assert.match(output, /"ok": true/);
    assert.match(stub.statusBar.text, /200/);

    const ghostTexts = stub.decorations.flatMap((record) =>
      record.options.map((option) => option.renderOptions?.after?.contentText ?? ''),
    );
    assert.ok(
      ghostTexts.some((text) => text.includes('▸ 200')),
      `ghost text not found: ${JSON.stringify(ghostTexts)}`,
    );

    // Clearing results does not throw and removes the indicator.
    await stub.api.commands.executeCommand('httpMd.clearResults');
    assert.equal(stub.statusBar.visible, false);

    // .http file: two blocks with different dialects, a CodeLens for each.
    const httpUri = {
      scheme: 'file',
      path: '/tmp/api.http',
      get fsPath(): string {
        return this.path;
      },
      toString(): string {
        return 'file:///tmp/api.http';
      },
    };
    const httpText = [
      `http GET ${base}/json`,
      '',
      '###',
      `POST ${base}/json`,
      'Content-Type: application/json',
      '',
      '{"a": 1}',
    ].join('\n');
    const httpDocument = createFakeDocument(httpUri as never, httpText, 'plaintext');
    stub.documents.set(httpUri.toString(), httpDocument);

    const fileProviderEntry = stub.codeLensProviders[1].provider as {
      provideCodeLenses(document: unknown): unknown[];
    };
    const fileLenses = fileProviderEntry.provideCodeLenses(httpDocument);
    assert.equal(fileLenses.length, 2);

    await stub.api.commands.executeCommand('httpMd.send', httpUri, 3);
    assert.equal(stub.messages.length, 0);
    assert.match(stub.outputLines.join('\n'), /POST .*\/json/);

    // Bash block: `echo … | http …` sends the echoed JSON as the body.
    const shellUri = {
      scheme: 'file',
      path: '/tmp/shell.md',
      get fsPath(): string {
        return this.path;
      },
      toString(): string {
        return 'file:///tmp/shell.md';
      },
    };
    const shellText = [
      'Note',
      '',
      '```bash',
      "echo '{",
      '  "phone_number": "79000000000",',
      '  "source": "cl"',
      "}' | \\",
      `  http POST ${base}/activate \\`,
      '  Content-Type:application/json',
      '```',
    ].join('\n');
    const shellDocument = createFakeDocument(shellUri as never, shellText, 'markdown');
    stub.documents.set(shellUri.toString(), shellDocument);

    const shellLenses = markdownProvider.provideCodeLenses(shellDocument) as Array<{
      command?: { command: string };
    }>;
    assert.equal(shellLenses.length, 1);
    assert.equal(shellLenses[0].command?.command, 'httpMd.send');

    await stub.api.commands.executeCommand('httpMd.send', shellUri, 3);
    assert.equal(stub.messages.length, 0);
    const posted = received.find((item) => item.method === 'POST' && item.url === '/activate');
    assert.ok(posted, 'no POST reached the server');
    assert.deepEqual(JSON.parse(posted.body), {
      phone_number: '79000000000',
      source: 'cl',
    });

    extension.deactivate();
    loader._load = originalLoad;
  } finally {
    server.close();
  }
});
