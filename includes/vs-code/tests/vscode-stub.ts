/**
 * Minimal VS Code API stub for integration tests in plain Node.
 * Covers only what the extension uses.
 */

export interface FakeRange {
  start: { line: number; character: number };
  end: { line: number; character: number };
}

export class StubDisposable {
  disposed = false;
  dispose(): void {
    this.disposed = true;
  }
}

class Position {
  constructor(
    public line: number,
    public character: number,
  ) {}
}

class Range {
  start: Position;
  end: Position;
  constructor(a: number | Position, b: number | Position, c?: number, d?: number) {
    if (typeof a === 'number' && typeof b === 'number' && c !== undefined && d !== undefined) {
      this.start = new Position(a, b);
      this.end = new Position(c, d);
    } else {
      this.start = a as Position;
      this.end = b as Position;
    }
  }
}

class Uri {
  constructor(
    public scheme: string,
    public path: string,
  ) {}
  get fsPath(): string {
    return this.path;
  }
  toString(): string {
    return `${this.scheme}://${this.path}`;
  }
  static parse(value: string): Uri {
    const match = /^([a-z-]+):\/?\/?(.*)$/.exec(value);
    return new Uri(match?.[1] ?? 'file', match?.[2] ?? value);
  }
  static file(path: string): Uri {
    return new Uri('file', path);
  }
  static joinPath(base: Uri, ...parts: string[]): Uri {
    const joined = [base.path.replace(/\/$/, ''), ...parts].join('/');
    return new Uri(base.scheme, joined);
  }
}

class CodeLens {
  constructor(
    public range: Range,
    public command?: { title: string; command: string; arguments?: unknown[] },
  ) {}
}

class MarkdownString {
  value = '';
  appendCodeblock(code: string): MarkdownString {
    this.value += '\n```\n' + code + '\n```\n';
    return this;
  }
}

class ThemeColor {
  constructor(public id: string) {}
}

class EventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];
  event = (listener: (value: T) => void): StubDisposable => {
    this.listeners.push(listener);
    return new StubDisposable();
  };
  fire(value: T): void {
    for (const listener of this.listeners) {
      listener(value);
    }
  }
}

export interface DecorationRecord {
  type: unknown;
  options: Array<{ range: FakeRange; renderOptions?: { after?: { contentText?: string } } }>;
}

export interface FakeDocument {
  uri: Uri;
  languageId: string;
  version: number;
  readonly lineCount: number;
  getText(): string;
  lineAt(line: number): { text: string };
  /** Used by the `applyEdit` stub — an edit "in place". */
  replaceAll(text: string): void;
}

export function createFakeDocument(
  uri: Uri,
  source: string | (() => string),
  languageId = 'markdown',
): FakeDocument {
  let content = typeof source === 'string' ? source : undefined;
  const read = (): string => {
    if (typeof source === 'string') {
      return content as string;
    }
    return source();
  };
  const document: FakeDocument = {
    uri,
    languageId,
    version: 1,
    get lineCount() {
      return read().split(/\r?\n/).length;
    },
    getText: () => read(),
    lineAt: (line: number) => ({ text: read().split(/\r?\n/)[line] ?? '' }),
    replaceAll: (next: string) => {
      content = next;
      document.version += 1;
    },
  };
  return document;
}

export interface StubOptions {
  settings?: Record<string, unknown>;
  documents?: Map<string, FakeDocument>;
  editorDocument?: FakeDocument;
  /** Target returned by `showSaveDialog`; `undefined` cancels the dialog. */
  saveTarget?: Uri;
}

export function createVscodeStub(options: StubOptions = {}) {
  const settings = options.settings ?? {};
  const documents = options.documents ?? new Map<string, FakeDocument>();
  const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();
  const codeLensProviders: Array<{ selector: unknown; provider: unknown }> = [];
  const outputLines: string[] = [];
  const decorations: DecorationRecord[] = [];
  const messages: Array<{ level: string; text: string }> = [];
  /** Documents created via `openTextDocument({ content })` (untitled tabs). */
  const createdDocuments: FakeDocument[] = [];
  /** Documents opened from a registered `TextDocumentContentProvider` (response tabs). */
  const providedDocuments: FakeDocument[] = [];
  const contentProviders = new Map<string, { provideTextDocumentContent(uri: Uri): string }>();
  const saveDialogs: unknown[] = [];
  const writes: Array<{ uri: string; text: string }> = [];
  /** All `showTextDocument` calls — [uri, options]. */
  const shownDocuments: Array<{ uri: string; options?: unknown }> = [];
  const textDocuments: FakeDocument[] = [];
  /** Document lifecycle listeners, fired by `closeDocument` / `saveDocument`. */
  const closeListeners: Array<(document: FakeDocument) => void> = [];
  const saveListeners: Array<(document: FakeDocument) => void> = [];
  let untitledCounter = 0;

  const statusBar = {
    text: '',
    tooltip: '',
    color: undefined as unknown,
    command: '',
    name: '',
    visible: false,
    show(): void {
      this.visible = true;
    },
    hide(): void {
      this.visible = false;
    },
    dispose(): void {},
  };

  let editorDocument = options.editorDocument;
  const editor = {
    get document(): FakeDocument | undefined {
      return editorDocument;
    },
    set document(next: FakeDocument | undefined) {
      editorDocument = next;
    },
    selection: { active: { line: 0 } },
    setDecorations(type: unknown, opts: DecorationRecord['options']): void {
      decorations.push({ type, options: opts });
    },
  };

  const outputChannel = {
    appendLine: (line: string) => {
      outputLines.push(line);
    },
    append: (line: string) => {
      outputLines.push(line);
    },
    clear: () => {
      outputLines.length = 0;
    },
    show: () => {},
    dispose: () => {},
  };

  class WorkspaceEdit {
    readonly operations: Array<{ document: FakeDocument; text: string }> = [];
    replace(uri: Uri, _range: Range, text: string): void {
      const key = uri.toString();
      const document =
        documents.get(key) ?? textDocuments.find((item) => item.uri.toString() === key);
      if (!document) {
        throw new Error(`applyEdit: document not found: ${key}`);
      }
      this.operations.push({ document, text });
    }
  }

  const api = {
    Range,
    Position,
    Uri,
    CodeLens,
    MarkdownString,
    ThemeColor,
    EventEmitter,
    Disposable: StubDisposable,
    DecorationRangeBehavior: { ClosedClosed: 0 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
    WorkspaceEdit,
    window: {
      createOutputChannel: () => outputChannel,
      createStatusBarItem: () => statusBar,
      createTextEditorDecorationType: (opts: unknown) => ({ opts, dispose: () => {} }),
      get activeTextEditor() {
        return editor.document ? editor : undefined;
      },
      get visibleTextEditors() {
        return editor.document ? [editor] : [];
      },
      onDidChangeVisibleTextEditors: () => new StubDisposable(),
      showErrorMessage: async (text: string) => {
        messages.push({ level: 'error', text });
        return undefined;
      },
      showWarningMessage: async (text: string) => {
        messages.push({ level: 'warning', text });
        return undefined;
      },
      showInformationMessage: async (text: string) => {
        messages.push({ level: 'info', text });
        return undefined;
      },
      showTextDocument: async (document: FakeDocument, showOptions?: unknown) => {
        shownDocuments.push({ uri: document.uri.toString(), options: showOptions });
        return editor;
      },
      showSaveDialog: async (dialogOptions: unknown) => {
        saveDialogs.push(dialogOptions);
        return options.saveTarget;
      },
    },
    workspace: {
      isTrusted: true,
      workspaceFolders: [{ uri: new Uri('file', '/tmp'), name: 'tmp', index: 0 }],
      getWorkspaceFolder: () => undefined,
      get textDocuments() {
        return textDocuments;
      },
      getConfiguration: () => ({
        get: (key: string, defaultValue: unknown) => settings[key] ?? defaultValue,
      }),
      registerTextDocumentContentProvider: (
        scheme: string,
        provider: { provideTextDocumentContent(uri: Uri): string },
      ) => {
        contentProviders.set(scheme, provider);
        return new StubDisposable();
      },
      fs: {
        writeFile: async (uri: Uri, data: Uint8Array) => {
          writes.push({ uri: uri.toString(), text: new TextDecoder().decode(data) });
        },
      },
      onDidChangeConfiguration: () => new StubDisposable(),
      onDidChangeTextDocument: () => new StubDisposable(),
      onDidCloseTextDocument: (listener: (document: FakeDocument) => void) => {
        closeListeners.push(listener);
        return new StubDisposable();
      },
      onDidSaveTextDocument: (listener: (document: FakeDocument) => void) => {
        saveListeners.push(listener);
        return new StubDisposable();
      },
      asRelativePath: (uri: Uri) => uri.path.replace(/^\//, ''),
      applyEdit: async (edit: WorkspaceEdit) => {
        for (const operation of edit.operations) {
          operation.document.replaceAll(operation.text);
        }
        return true;
      },
      openTextDocument: async (target: Uri | string | { content: string; language?: string }) => {
        if (typeof target === 'object' && !(target instanceof Uri) && 'content' in target) {
          untitledCounter += 1;
          const created = createFakeDocument(
            new Uri('untitled', `Untitled-${untitledCounter}`),
            target.content,
            target.language ?? 'plaintext',
          );
          createdDocuments.push(created);
          textDocuments.push(created);
          documents.set(created.uri.toString(), created);
          return created;
        }
        const key = typeof target === 'string' ? target : String(target);
        const found = documents.get(key) ?? textDocuments.find((item) => item.uri.toString() === key);
        if (found) {
          return found;
        }
        const uri = typeof target === 'string' ? Uri.parse(target) : target;
        const provider = contentProviders.get(uri.scheme);
        if (provider) {
          const created = createFakeDocument(uri, () => provider.provideTextDocumentContent(uri));
          providedDocuments.push(created);
          textDocuments.push(created);
          documents.set(created.uri.toString(), created);
          return created;
        }
        return createFakeDocument(Uri.file(key), '');
      },
    },
    languages: {
      registerCodeLensProvider: (selector: unknown, provider: unknown) => {
        codeLensProviders.push({ selector, provider });
        return new StubDisposable();
      },
      setTextDocumentLanguage: async (document: FakeDocument, languageId: string) => {
        document.languageId = languageId;
        return document;
      },
    },
    commands: {
      registerCommand: (name: string, callback: (...args: unknown[]) => unknown) => {
        registeredCommands.set(name, callback);
        return new StubDisposable();
      },
      executeCommand: async (name: string, ...args: unknown[]) => {
        const callback = registeredCommands.get(name);
        if (!callback) {
          throw new Error(`command not found: ${name}`);
        }
        return callback(...args);
      },
    },
  };

  return {
    api,
    settings,
    documents,
    textDocuments,
    createdDocuments,
    providedDocuments,
    contentProviders,
    saveDialogs,
    writes,
    shownDocuments,
    registeredCommands,
    codeLensProviders,
    outputLines,
    decorations,
    messages,
    statusBar,
    editor,
    /** Simulates closing a tab: the document leaves `workspace.textDocuments`. */
    closeDocument(document: FakeDocument): void {
      const index = textDocuments.indexOf(document);
      if (index >= 0) {
        textDocuments.splice(index, 1);
      }
      documents.delete(document.uri.toString());
      for (const listener of closeListeners) {
        listener(document);
      }
    },
    /** Simulates Save / Save As: fires `onDidSaveTextDocument` only. */
    saveDocument(document: FakeDocument): void {
      for (const listener of saveListeners) {
        listener(document);
      }
    },
  };
}

export type VscodeStub = ReturnType<typeof createVscodeStub>;
