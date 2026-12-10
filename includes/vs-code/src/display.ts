import * as vscode from 'vscode';
import { getConfig } from './config';
import { ParsedRequest } from './parser/types';
import { formatResponse, ghostSummary, ResponseData, Severity, suggestedResponseFileName } from './render';

/** Response document language: a regular text tab with highlighting/wrapping. */
export const RESPONSE_LANGUAGE = 'http-md-response';

/**
 * Scheme of response documents. Nothing on disk uses it: the content lives in
 * memory, so a response tab is read-only, never dirty and never asks to be
 * saved when it closes.
 */
export const RESPONSE_SCHEME = 'http-md-response';

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '');
}

const SAVE_FILTER_NAMES: Record<string, string> = {
  json: 'JSON',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  js: 'JavaScript',
  csv: 'CSV',
  txt: 'Text',
};

function saveFilters(fileName: string): Record<string, string[]> {
  const extension = fileName.split('.').pop() ?? 'txt';
  const label = SAVE_FILTER_NAMES[extension] ?? 'Text';
  return { [label]: [extension], 'All files': ['*'] };
}

/* ------------------------------------------------------------------ */
/* Response tabs                                                      */
/* ------------------------------------------------------------------ */

export interface ResponseSource {
  uri: vscode.Uri;
  startLine: number;
}

interface ResponseEntry {
  document: vscode.TextDocument;
  source: ResponseSource;
  /** Suggested name for "Save response": the content type decides the extension. */
  fileName: string;
}

/**
 * In-memory content of the response tabs. The scheme has no files behind it, so
 * the editor is read-only and is never marked as unsaved: closing a tab asks
 * nothing, and a copy reaches the disk only through "Save response".
 */
class ResponseDocuments implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly contents = new Map<string, string>();
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;
  private counter = 0;

  create(content: string): vscode.Uri {
    this.counter += 1;
    const uri = vscode.Uri.parse(`${RESPONSE_SCHEME}:/Response-${this.counter}`);
    this.contents.set(uri.toString(), content);
    return uri;
  }

  update(uri: vscode.Uri, content: string): void {
    if (this.contents.get(uri.toString()) === content) {
      return;
    }
    this.contents.set(uri.toString(), content);
    this.emitter.fire(uri);
  }

  contentOf(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contentOf(uri);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

/**
 * One response tab per request: a read-only document with syntax highlighting,
 * search and copy, but no file and no "save me" state. Repeating a request
 * replaces the content of the same tab in place.
 */
class ResponseTabs implements vscode.Disposable {
  private readonly byRequest = new Map<string, ResponseEntry>();
  private readonly byDocument = new Map<string, ResponseEntry>();
  private readonly documents = new ResponseDocuments();
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;
  private readonly subscriptions: vscode.Disposable[] = [];
  private last?: ResponseEntry;

  constructor() {
    this.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(RESPONSE_SCHEME, this.documents),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document)),
    );
  }

  async open(params: {
    requestKey: string;
    content: string;
    source: ResponseSource;
    fileName: string;
    preserveFocus?: boolean;
  }): Promise<void> {
    const existing = this.reusable(params.requestKey);
    if (existing) {
      existing.source = params.source;
      existing.fileName = params.fileName;
      this.documents.update(existing.document.uri, params.content);
      await this.reveal(existing.document, params.preserveFocus ?? true);
      this.last = existing;
      this.emitter.fire(existing.document.uri);
      return;
    }

    console.error('[probe] creating response document');
    const uri = this.documents.create(params.content);
    const document = await vscode.workspace.openTextDocument(uri);
    await this.setResponseLanguage(document);
    const entry: ResponseEntry = {
      document,
      source: params.source,
      fileName: params.fileName,
    };
    this.byRequest.set(params.requestKey, entry);
    this.byDocument.set(document.uri.toString(), entry);
    this.last = entry;
    await this.reveal(document, params.preserveFocus ?? false);
    this.emitter.fire(uri);
  }

  /** Content and suggested file name of the tab, for "Save response". */
  snapshot(documentUri?: string): { content: string; fileName: string } | undefined {
    const entry = documentUri ? this.byDocument.get(documentUri) : this.last;
    if (!entry || !vscode.workspace.textDocuments.includes(entry.document)) {
      return undefined;
    }
    return {
      content: this.documents.contentOf(entry.document.uri),
      fileName: entry.fileName,
    };
  }

  async openLast(): Promise<boolean> {
    const entry = this.last;
    if (!entry || !vscode.workspace.textDocuments.includes(entry.document)) {
      return false;
    }
    await this.reveal(entry.document, false);
    return true;
  }

  sourceOf(documentUri?: string): ResponseSource | undefined {
    return (documentUri ? this.byDocument.get(documentUri) : undefined)?.source;
  }

  lastSource(): ResponseSource | undefined {
    return this.last?.source;
  }

  async openSource(documentUri?: string): Promise<boolean> {
    const source = this.sourceOf(documentUri) ?? this.lastSource();
    if (!source) {
      return false;
    }
    const document = await vscode.workspace.openTextDocument(source.uri);
    const line = Math.min(source.startLine, Math.max(document.lineCount - 1, 0));
    await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: false,
      selection: new vscode.Range(line, 0, line, 0),
    });
    return true;
  }

  clear(): void {
    this.byRequest.clear();
    this.byDocument.clear();
    this.last = undefined;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.emitter.dispose();
  }

  /**
   * A closed tab must not be reused: its document is gone and the next response
   * opens a fresh one. The body stays in the store so "Reopen closed editor"
   * still shows the text instead of an empty tab.
   */
  private reusable(requestKey: string): ResponseEntry | undefined {
    const entry = this.byRequest.get(requestKey);
    if (!entry) {
      return undefined;
    }
    if (!vscode.workspace.textDocuments.includes(entry.document)) {
      this.drop(entry);
      return undefined;
    }
    return entry;
  }

  private drop(entry: ResponseEntry): void {
    for (const [key, candidate] of [...this.byRequest]) {
      if (candidate === entry) {
        this.byRequest.delete(key);
      }
    }
    for (const [key, candidate] of [...this.byDocument]) {
      if (candidate === entry) {
        this.byDocument.delete(key);
      }
    }
    if (this.last === entry) {
      this.last = undefined;
    }
  }

  private forget(document: vscode.TextDocument): void {
    const entry = this.byDocument.get(document.uri.toString());
    if (entry) {
      this.drop(entry);
    }
  }

  /** Response documents are read-only; the language only provides highlighting. */
  private async setResponseLanguage(document: vscode.TextDocument): Promise<void> {
    try {
      await vscode.languages.setTextDocumentLanguage(document, RESPONSE_LANGUAGE);
    } catch {
      // Highlighting is a nicety: an unknown language leaves the tab plain.
    }
  }

  private async reveal(document: vscode.TextDocument, preserveFocus: boolean): Promise<void> {
    await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.Beside,
      preview: false,
      preserveFocus,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Ghost text                                                         */
/* ------------------------------------------------------------------ */

interface GhostEntry {
  document: string;
  line: number;
  text: string;
  severity: Severity;
  hover?: string;
}

class GhostDecorations implements vscode.Disposable {
  private entries: GhostEntry[] = [];
  private readonly types: Record<Severity, vscode.TextEditorDecorationType>;

  constructor() {
    const make = (color: string): vscode.TextEditorDecorationType =>
      vscode.window.createTextEditorDecorationType({
        after: {
          color: new vscode.ThemeColor(color),
          margin: '0 0 0 1.5em',
          fontStyle: 'italic',
        },
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      });
    this.types = {
      ok: make('testing.iconPassed'),
      info: make('testing.iconQueued'),
      error: make('testing.iconFailed'),
    };
  }

  set(entry: GhostEntry): void {
    this.entries = this.entries.filter(
      (existing) => !(existing.document === entry.document && existing.line === entry.line),
    );
    this.entries.push(entry);
    this.apply();
  }

  clearDocument(uri: string): void {
    this.entries = this.entries.filter((entry) => entry.document !== uri);
    this.apply();
  }

  clearAll(): void {
    this.entries = [];
    this.apply();
  }

  apply(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      const documentKey = editor.document.uri.toString();
      for (const severity of ['ok', 'info', 'error'] as Severity[]) {
        const options: vscode.DecorationOptions[] = this.entries
          .filter((entry) => entry.document === documentKey && entry.severity === severity)
          .filter((entry) => entry.line >= 0 && entry.line < editor.document.lineCount)
          .map((entry) => {
            const lineText = editor.document.lineAt(entry.line).text;
            return {
              range: new vscode.Range(entry.line, 0, entry.line, lineText.length),
              renderOptions: { after: { contentText: '  ' + entry.text } },
              hoverMessage: entry.hover
                ? new vscode.MarkdownString().appendCodeblock(entry.hover, 'http')
                : undefined,
            };
          });
        editor.setDecorations(this.types[severity], options);
      }
    }
  }

  dispose(): void {
    for (const type of Object.values(this.types)) {
      type.dispose();
    }
  }
}

/* ------------------------------------------------------------------ */
/* Renderer                                                           */
/* ------------------------------------------------------------------ */

export interface ShowParams {
  uri: vscode.Uri;
  request: ParsedRequest;
  startLine: number;
  endLine: number;
  data: ResponseData;
  secrets: string[];
  label: string;
}

export class Renderer implements vscode.Disposable, vscode.CodeLensProvider {
  private readonly channel: vscode.OutputChannel;
  private readonly ghost = new GhostDecorations();
  private readonly tabs = new ResponseTabs();
  private readonly status: vscode.StatusBarItem;
  private readonly lensEmitter = new vscode.EventEmitter<void>();
  private repeatHandler?: (source: ResponseSource) => Promise<void>;
  private disposed = false;

  constructor() {
    this.channel = vscode.window.createOutputChannel('http-md');
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    this.status.command = 'httpMd.openLastResponse';
    this.status.name = 'http-md';
    this.tabs.onDidChange(() => this.lensEmitter.fire());
  }

  readonly onDidChangeCodeLenses = this.lensEmitter.event;

  /** Repeating is a regular send, so the command is provided from the outside. */
  setRepeatHandler(handler: (source: ResponseSource) => Promise<void>): void {
    this.repeatHandler = handler;
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const source = this.tabs.sourceOf(document.uri.toString());
    if (!source) {
      return [];
    }
    const range = new vscode.Range(0, 0, 0, 0);
    const relative = vscode.workspace.asRelativePath(source.uri, false);
    const location = `${relative}:${source.startLine + 1}`;
    return [
      new vscode.CodeLens(range, {
        title: '$(refresh) Repeat request',
        tooltip: `Repeat the request from ${location}`,
        command: 'httpMd.repeatResponse',
        arguments: [document.uri],
      }),
      new vscode.CodeLens(range, {
        title: `$(go-to-file) Go to request · ${location}`,
        tooltip: 'Go to the block containing the request',
        command: 'httpMd.openRequestSource',
        arguments: [document.uri],
      }),
    ];
  }

  begin(request: ParsedRequest): void {
    if (!getConfig().showStatusBar) {
      return;
    }
    this.status.text = `$(sync~spin) ${request.method} ${shortUrl(request.url)}`;
    this.status.tooltip = `${request.method} ${request.url}`;
    this.status.color = undefined;
    this.status.show();
  }

  async show(params: ShowParams): Promise<void> {
    const config = getConfig();
    const formatted = formatResponse(params.data, params.label, params.secrets);
    const location = `${vscode.workspace.asRelativePath(params.uri, false)}:${params.startLine + 1}`;
    const timing = new Date().toLocaleTimeString();
    const source: ResponseSource = { uri: params.uri, startLine: params.startLine };

    this.channel.appendLine(
      `── [${timing}] ${params.request.method} ${params.request.url} · ${location} ──`,
    );
    this.channel.appendLine(formatted);
    this.channel.appendLine('');

    const summary = ghostSummary(params.data);
    this.ghost.set({
      document: params.uri.toString(),
      line: params.endLine,
      text: summary.text,
      severity: summary.severity,
      hover: formatted.length > 6000 ? formatted.slice(0, 6000) + '\n…' : formatted,
    });

    if (config.showStatusBar) {
      this.status.text = `$(circle-filled) ${params.data.status || '—'} · ${Math.round(params.data.timeMs)} ms`;
      this.status.tooltip = `${params.request.method} ${params.request.url}\n${summary.text}`;
      this.status.color =
        params.data.status >= 400 ? new vscode.ThemeColor('errorForeground') : undefined;
      this.status.show();
    }

    if (config.resultDisplay === 'output') {
      this.channel.show(true);
    } else if (config.resultDisplay === 'editor') {
      console.error('[probe] opening response tab');
      await this.tabs.open({
        requestKey: `${params.uri.toString()}#${params.startLine}`,
        content: formatted,
        source,
        fileName: suggestedResponseFileName(params.data),
      });
    }
  }

  showError(params: { uri: vscode.Uri; request: ParsedRequest; endLine: number; message: string }): void {
    const location = `${vscode.workspace.asRelativePath(params.uri, false)}:${params.request.startLine + 1}`;
    this.channel.appendLine(
      `── ERROR ${params.request.method} ${params.request.url} · ${location} ──`,
    );
    this.channel.appendLine(params.message);
    this.channel.appendLine('');
    this.ghost.set({
      document: params.uri.toString(),
      line: params.endLine,
      text: `✕ ${params.message.split('\n')[0]}`,
      severity: 'error',
      hover: params.message,
    });
    if (getConfig().showStatusBar) {
      this.status.text = '$(error) http-md';
      this.status.tooltip = params.message;
      this.status.color = new vscode.ThemeColor('errorForeground');
      this.status.show();
    }
    void vscode.window.showErrorMessage(`http-md: ${params.message}`);
  }

  showOutput(): void {
    this.channel.show(true);
  }

  /** Repeat the request: take the source from the response tab (or the active editor). */
  async repeat(documentUri?: vscode.Uri): Promise<void> {
    const active = documentUri ?? vscode.window.activeTextEditor?.document.uri;
    const source = this.tabs.sourceOf(active?.toString()) ?? this.tabs.lastSource();
    if (!source) {
      void vscode.window.showInformationMessage(
        'http-md: nothing to repeat — send a request first.',
      );
      return;
    }
    if (!this.repeatHandler) {
      return;
    }
    await this.repeatHandler(source);
  }

  async openRequestSource(documentUri?: vscode.Uri): Promise<void> {
    const opened = await this.tabs.openSource(documentUri?.toString());
    if (!opened) {
      void vscode.window.showInformationMessage('http-md: this document has no source request.');
    }
  }

  async openLastResponse(): Promise<void> {
    const opened = await this.tabs.openLast();
    if (!opened) {
      this.channel.show(true);
    }
  }

  /**
   * Write a copy of the response where the user wants it. The response tab is a
   * read-only document, so saving is the only way its text reaches the disk.
   */
  async saveResponse(documentUri?: vscode.Uri): Promise<void> {
    const activeEditor = vscode.window.activeTextEditor;
    const uri =
      documentUri ??
      (activeEditor?.document.languageId === RESPONSE_LANGUAGE
        ? activeEditor.document.uri
        : undefined);
    const snapshot = this.tabs.snapshot(uri?.toString());
    if (!snapshot) {
      void vscode.window.showInformationMessage(
        'http-md: nothing to save — send a request first.',
      );
      return;
    }

    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const target = await vscode.window.showSaveDialog({
      saveLabel: 'Save response',
      defaultUri: folder
        ? vscode.Uri.joinPath(folder, snapshot.fileName)
        : vscode.Uri.file(snapshot.fileName),
      filters: saveFilters(snapshot.fileName),
    });
    if (!target) {
      return;
    }

    try {
      await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(snapshot.content));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`http-md: could not save the response: ${message}`);
      return;
    }

    const relative = vscode.workspace.asRelativePath(target, false);
    const action = await vscode.window.showInformationMessage(
      `http-md: response saved to ${relative}`,
      'Open',
    );
    if (action === 'Open') {
      const saved = await vscode.workspace.openTextDocument(target);
      await vscode.window.showTextDocument(saved, { preview: false });
    }
  }

  clearResults(): void {
    this.channel.clear();
    this.ghost.clearAll();
    this.tabs.clear();
    this.status.hide();
  }

  clearDocument(uri: vscode.Uri): void {
    this.ghost.clearDocument(uri.toString());
  }

  refreshDecorations(): void {
    this.ghost.apply();
  }

  refreshStatusVisibility(): void {
    if (getConfig().showStatusBar && this.status.text !== '') {
      this.status.show();
    } else {
      this.status.hide();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.ghost.dispose();
    this.tabs.dispose();
    this.lensEmitter.dispose();
    this.status.dispose();
    this.channel.dispose();
  }
}
