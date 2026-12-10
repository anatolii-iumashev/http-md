import assert from 'node:assert/strict';
import * as http from 'node:http';
import Module from 'node:module';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createFakeDocument, createVscodeStub, StubOptions } from './vscode-stub';

interface Loader {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
}

function startServer(): Promise<{ server: http.Server; base: string; hits: () => number }> {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits += 1;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true, hit: hits }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        server,
        base: `http://127.0.0.1:${address.port}`,
        hits: () => hits,
      });
    });
  });
}

/**
 * One scenario per test file: the bundle requires `vscode` once, so the stub
 * cannot be replaced between tests. Every lifecycle step runs in sequence.
 */
test('response tab lifecycle: read-only tab, repeat, save, close', async () => {
  const { server, base, hits } = await startServer();
  try {
    const saveOptions: StubOptions = {};
    const stub = createVscodeStub(saveOptions);
    const markdownUri = new stub.api.Uri('file', '/tmp/demo.md');
    const markdown = [
      '# Demo',
      '',
      '```httpie',
      `http GET ${base}/json Accept:application/json`,
      '```',
    ].join('\n');
    const markdownDocument = createFakeDocument(markdownUri, markdown, 'markdown');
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

    // --- 1. The response opens in a read-only document, not an unsaved file. ---
    await stub.api.commands.executeCommand('httpMd.send', markdownUri, 3);

    assert.ok(stub.contentProviders.has('http-md-response'), 'no response content provider');
    assert.equal(stub.createdDocuments.length, 0, 'no untitled document should be created');
    assert.equal(stub.providedDocuments.length, 1, 'exactly one response tab should open');
    const responseDocument = stub.providedDocuments[0];
    assert.equal(responseDocument.uri.scheme, 'http-md-response');
    assert.equal(responseDocument.languageId, 'http-md-response');
    assert.match(responseDocument.getText(), /HTTP\/1\.1 200 OK/);
    assert.match(responseDocument.getText(), /"hit": 1/);
    assert.match(stub.statusBar.text, /200/);

    const firstReveal = stub.shownDocuments.find(
      (entry) => entry.uri === responseDocument.uri.toString(),
    );
    assert.equal(
      (firstReveal?.options as { preserveFocus?: boolean } | undefined)?.preserveFocus,
      false,
      'the first response takes focus',
    );

    // The ghost status line stays under the request block.
    const ghostTexts = stub.decorations.flatMap((record) =>
      record.options.map((option) => option.renderOptions?.after?.contentText ?? ''),
    );
    assert.ok(
      ghostTexts.some((text) => text.includes('▸ 200')),
      `ghost text not found: ${JSON.stringify(ghostTexts)}`,
    );

    // The response tab has the "Repeat request" and "Go to request" CodeLenses.
    const responseProvider = stub.codeLensProviders
      .map((entry) => entry.provider as {
        provideCodeLenses(document: unknown): Array<{ command?: { command: string; title: string; arguments?: unknown[] } }>;
      })
      .find((provider) => {
        const lenses = provider.provideCodeLenses(responseDocument);
        return lenses.some((lens) => lens.command?.command === 'httpMd.repeatResponse');
      });
    assert.ok(responseProvider, 'no CodeLens for the response tab');
    const responseLenses = responseProvider.provideCodeLenses(responseDocument);
    assert.equal(responseLenses.length, 2);
    assert.match(responseLenses[0].command?.title ?? '', /Repeat request/);
    assert.match(responseLenses[1].command?.title ?? '', /Go to request · .*demo\.md:4/);

    // --- 2. Repeat updates the same tab in place, without stealing focus. ---
    await stub.api.commands.executeCommand('httpMd.repeatResponse', responseDocument.uri);
    assert.equal(hits(), 2);
    assert.equal(stub.providedDocuments.length, 1, 'repeating must not open a second tab');
    assert.match(responseDocument.getText(), /"hit": 2/);
    const repeatReveal = [...stub.shownDocuments]
      .reverse()
      .find((entry) => entry.uri === responseDocument.uri.toString());
    assert.equal(
      (repeatReveal?.options as { preserveFocus?: boolean } | undefined)?.preserveFocus,
      true,
      'a repeated response keeps the focus where it is',
    );

    // --- 3. Cancelling "Save response" writes nothing. ---
    await stub.api.commands.executeCommand('httpMd.saveResponse', responseDocument.uri);
    assert.equal(stub.saveDialogs.length, 1);
    assert.equal(stub.writes.length, 0, 'a cancelled dialog must not write a file');
    const dialog = stub.saveDialogs[0] as { defaultUri?: { toString(): string } };
    assert.match(
      dialog.defaultUri?.toString() ?? '',
      /^file:\/\/\/tmp\/response-\d{8}-\d{6}\.json$/,
      'the suggested name carries a timestamp and the body type',
    );

    // --- 4. Saving writes a copy; the tab stays read-only and reusable. ---
    saveOptions.saveTarget = new stub.api.Uri('file', '/tmp/saved-response.json');
    await stub.api.commands.executeCommand('httpMd.saveResponse', responseDocument.uri);
    assert.equal(stub.writes.length, 1);
    assert.equal(stub.writes[0].uri, 'file:///tmp/saved-response.json');
    assert.match(stub.writes[0].text, /"hit": 2/, 'the saved copy holds the current response');
    assert.equal(stub.providedDocuments.length, 1, 'saving must not open another tab');

    await stub.api.commands.executeCommand('httpMd.repeatResponse', responseDocument.uri);
    assert.equal(hits(), 3);
    assert.equal(stub.providedDocuments.length, 1, 'a saved response keeps updating its tab');
    assert.match(responseDocument.getText(), /"hit": 3/);
    assert.equal(
      stub.writes[0].text.includes('"hit": 3'),
      false,
      'the saved copy is not rewritten by later requests',
    );

    // Repeat and "Go to request" work from the response tab.
    await stub.api.commands.executeCommand('httpMd.openRequestSource', responseDocument.uri);
    const sourceShown = stub.shownDocuments.find(
      (entry) => entry.uri === markdownUri.toString(),
    );
    assert.ok(sourceShown, 'source document was not opened');
    assert.equal(
      (sourceShown.options as { selection?: { start: { line: number } } }).selection?.start.line,
      3,
    );

    // --- 5. A different request gets its own tab. ---
    const otherUri = new stub.api.Uri('file', '/tmp/other.md');
    const otherDocument = createFakeDocument(
      otherUri,
      ['```httpie', `http GET ${base}/other`, '```'].join('\n'),
      'markdown',
    );
    stub.documents.set(otherUri.toString(), otherDocument);
    await stub.api.commands.executeCommand('httpMd.send', otherUri, 1);
    assert.equal(stub.providedDocuments.length, 2);
    assert.match(stub.providedDocuments[1].getText(), /"hit": 4/);
    assert.match(responseDocument.getText(), /"hit": 3/, 'the first tab is untouched');

    // --- 6. Closing a tab clears its association; the next request reopens fresh. ---
    stub.closeDocument(responseDocument);
    await stub.api.commands.executeCommand('httpMd.send', markdownUri, 3);
    assert.equal(stub.providedDocuments.length, 3);
    assert.match(stub.providedDocuments[2].getText(), /"hit": 5/);
    assert.notEqual(
      stub.providedDocuments[2].uri.toString(),
      responseDocument.uri.toString(),
      'a closed tab must not be reused',
    );

    // Open last response opens the newest living tab.
    await stub.api.commands.executeCommand('httpMd.openLastResponse');
    const lastShown = stub.shownDocuments[stub.shownDocuments.length - 1];
    assert.equal(lastShown.uri, stub.providedDocuments[2].uri.toString());

    assert.equal(stub.messages.filter((message) => message.level === 'error').length, 0);

    extension.deactivate();
    loader._load = originalLoad;
  } finally {
    server.close();
  }
});
