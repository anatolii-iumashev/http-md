import * as vscode from 'vscode';
import { getConfig } from './config';
import { Renderer, RESPONSE_LANGUAGE } from './display';
import { executeRequest } from './execute';
import { RequestLensProvider } from './lenses';
import { locateRequests } from './requests';
import { collectDocumentVariables } from './requests';
import { resolveRequest, VariableResolver } from './variables';

export interface CommandDeps {
  renderer: Renderer;
  lenses: RequestLensProvider[];
  secrets: vscode.SecretStorage;
}

function labelFor(request: { method: string; url: string; name?: string }): string {
  return request.name ? `${request.method} ${request.url} · ${request.name}` : `${request.method} ${request.url}`;
}

async function sendAt(deps: CommandDeps, uri: vscode.Uri, startLine: number): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(
      'http-md: requests are disabled in Restricted Mode. Trust the workspace to send requests.',
    );
    return;
  }

  const document = await vscode.workspace.openTextDocument(uri);
  const config = getConfig();
  const located = locateRequests(document, config);

  console.error('[probe] located requests:', located.requests.length, located.errors);
  if (located.requests.length === 0) {
    const reason = located.errors[0] ?? 'no HTTP requests found in the document (http / rest / httpie)';
    void vscode.window.showWarningMessage(`http-md: ${reason}`);
    return;
  }

  const target =
    located.requests.find((item) => item.startLine === startLine) ??
    located.requests.find((item) => item.startLine <= startLine && startLine <= item.endLine) ??
    located.requests[0];

  const resolver = new VariableResolver(
    document.uri,
    collectDocumentVariables(document),
    deps.secrets,
  );

  try {
    const request = await resolveRequest(target.request, resolver);
    console.error('[probe] request url:', request.method, JSON.stringify(request.url));
    deps.renderer.begin(request);
    const data = await executeRequest(request, config);
    await deps.renderer.show({
      uri: document.uri,
      request,
      startLine: target.startLine,
      endLine: target.endLine,
      data,
      secrets: resolver.secrets,
      label: labelFor(request),
    });
  } catch (error) {
    console.error('[probe] send failed:', error instanceof Error ? error.stack : error);
    const message = error instanceof Error ? error.message : String(error);
    deps.renderer.showError({
      uri: document.uri,
      request: target.request,
      endLine: target.endLine,
      message,
    });
  }
}

async function sendAtCursor(deps: CommandDeps): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage('http-md: open a document with an HTTP request.');
    return;
  }
  // In the response tab the same shortcut repeats the request.
  if (editor.document.languageId === RESPONSE_LANGUAGE) {
    await deps.renderer.repeat(editor.document.uri);
    return;
  }
  await sendAt(deps, editor.document.uri, editor.selection.active.line);
}

export function registerCommands(context: vscode.ExtensionContext, deps: CommandDeps): void {
  deps.renderer.setRepeatHandler((source) => sendAt(deps, source.uri, source.startLine));
  context.subscriptions.push(
    vscode.commands.registerCommand('httpMd.send', (uri: vscode.Uri, startLine: number) =>
      sendAt(deps, uri, startLine),
    ),
    vscode.commands.registerCommand('httpMd.sendAtCursor', () => sendAtCursor(deps)),
    vscode.commands.registerCommand('httpMd.repeatResponse', (uri?: vscode.Uri) =>
      deps.renderer.repeat(uri),
    ),
    vscode.commands.registerCommand('httpMd.openRequestSource', (uri?: vscode.Uri) =>
      deps.renderer.openRequestSource(uri),
    ),
    vscode.commands.registerCommand('httpMd.showOutput', () => deps.renderer.showOutput()),
    vscode.commands.registerCommand('httpMd.openLastResponse', () =>
      deps.renderer.openLastResponse(),
    ),
    vscode.commands.registerCommand('httpMd.saveResponse', (uri?: vscode.Uri) =>
      deps.renderer.saveResponse(uri),
    ),
    vscode.commands.registerCommand('httpMd.clearResults', () => deps.renderer.clearResults()),
  );
}
