import { MarkdownView, Notice, Plugin, TFile, normalizePath } from 'obsidian';
import type { Editor, MarkdownFileInfo } from 'obsidian';
import { SHELL_LABELS } from '../../vs-code/src/parser';
import { discoverMarkdownRequests, identityOf, locateRequestAtLine } from './discovery';
import type { ExecutionOptions, RequestDiscoveryConfig } from './types';
import { renderRequestBlock } from './block';
import { VaultEnv } from './env';
import { RequestRunner } from './runner';
import type { RunnerHost } from './runner';
import { DEFAULT_SETTINGS, HttpMdSettingTab } from './settings';
import type { HttpMdSettings } from './settings';
import type { LastRun, RunSource } from './state';
import { assertVaultPath, parentFolderOf } from './vaultPath';
import { ResponseView, SaveResponseModal, VIEW_TYPE, savePathForDefault } from './view';

/** Reading-view block labels that the plugin renders itself. */
export const BLOCK_LABELS = ['http', 'rest', 'httpie'] as const;

/**
 * Every label discovery accepts: the three request labels plus shell blocks,
 * whose `http …` commands are found inside the script.
 */
export const DISCOVERY_LABELS = [...BLOCK_LABELS, ...SHELL_LABELS];

export default class HttpMdPlugin extends Plugin {
  override settings: HttpMdSettings = { ...DEFAULT_SETTINGS };
  private runner!: RequestRunner;
  private env!: VaultEnv;

  get lastRun(): LastRun | undefined {
    return this.runner?.lastRun;
  }

  override async onload(): Promise<void> {
    await this.loadSettings();

    this.env = new VaultEnv(this.app, () => this.settings.envFilePath);
    const host: RunnerHost = {
      readNote: (path) => this.readNote(path),
      loadEnv: () => this.env.load(),
      executionOptions: () => this.executionOptions(),
      discoveryConfig: () => this.discoveryConfig(),
      showRun: () => this.revealResponseView(),
      notifyError: (message) => new Notice(message),
    };
    this.runner = new RequestRunner(host);

    this.registerView(VIEW_TYPE, (leaf) => new ResponseView(leaf, this));
    this.addSettingTab(new HttpMdSettingTab(this.app, this));

    // Shell blocks use a code-block processor too: a post-processor only runs in
    // Reading view, while this path works in Live Preview as well.
    for (const label of [...BLOCK_LABELS, ...SHELL_LABELS]) {
      this.registerMarkdownCodeBlockProcessor(label, (source, el, ctx) => {
        renderRequestBlock(this, label, source, el, ctx);
      });
    }

    // No default hotkey: the user assigns one in Settings → Hotkeys.
    this.addCommand({
      id: 'send-request-at-cursor',
      name: 'Send request at cursor',
      editorCallback: (editor, ctx) => this.sendAtCursor(editor, ctx),
    });
  }

  async loadSettings(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<HttpMdSettings> | null) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  discoveryConfig(): RequestDiscoveryConfig {
    return {
      fenceLabels: [...DISCOVERY_LABELS],
      httpDialect: this.settings.httpDialect,
    };
  }


  executionOptions(): ExecutionOptions {
    return {
      executionMode: this.settings.executionMode,
      timeoutMs: this.settings.timeoutMs,
      followRedirects: this.settings.followRedirects,
      verifyTls: this.settings.verifyTls,
      httpieCliPath: this.settings.httpieCliPath,
    };
  }

  async readNote(path: string): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      throw new Error(`note not found: ${path}`);
    }
    // `read`, not `cachedRead`: Repeat and late clicks must see the current text.
    return this.app.vault.read(file);
  }

  async send(source: RunSource): Promise<void> {
    await this.runner.send(source);
  }

  async repeat(): Promise<void> {
    if (!this.lastRun) {
      new Notice('http-md: nothing to repeat — send a request first.');
      return;
    }
    await this.runner.repeat();
  }

  private async sendAtCursor(editor: Editor, ctx: MarkdownFileInfo): Promise<void> {
    const file = ctx.file;
    if (!file || (file.extension !== 'md' && file.extension !== 'markdown')) {
      new Notice('http-md: open a Markdown note with an HTTP request.');
      return;
    }
    const located = discoverMarkdownRequests(editor.getValue(), this.discoveryConfig());
    const target = locateRequestAtLine(located, editor.getCursor().line);
    if (!target) {
      const reason =
        located.errors[0] ??
        'no HTTP request at the cursor (http / rest / httpie). Put the cursor inside a request block.';
      new Notice(`http-md: ${reason}`);
      return;
    }
    await this.send({ ...identityOf(target), path: file.path });
  }

  async revealResponseView(): Promise<void> {
    let leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    if (leaves.length === 0) {
      const leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) {
        return;
      }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
      leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    }
    if (leaves.length > 0) {
      this.app.workspace.revealLeaf(leaves[0]);
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof ResponseView) {
        view.renderState();
      }
    }
  }

  async goToRequest(): Promise<void> {
    const state = this.lastRun;
    if (!state) {
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(state.identity.path);
    if (!(file instanceof TFile)) {
      new Notice(`http-md: the source note is gone: ${state.identity.path}`);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
    const view = leaf.view;
    if (view instanceof MarkdownView) {
      const line = Math.min(
        Math.max(state.identity.startLine, 0),
        Math.max(view.editor.lineCount() - 1, 0),
      );
      view.editor.setCursor({ line, ch: 0 });
      view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    }
  }

  openSaveResponse(): void {
    const state = this.lastRun;
    if (!state || state.kind !== 'response') {
      return;
    }
    let defaultPath: string;
    try {
      defaultPath = savePathForDefault(state);
    } catch (error) {
      new Notice(`http-md: ${messageOf(error)}`);
      return;
    }
    new SaveResponseModal(this.app, defaultPath, (path) => {
      void this.saveResponse(path);
    }).open();
  }

  private async saveResponse(value: string): Promise<void> {
    const state = this.lastRun;
    if (!state || state.kind !== 'response') {
      return;
    }

    let target: string;
    try {
      target = normalizePath(assertVaultPath(value, 'Response path'));
    } catch (error) {
      new Notice(`http-md: ${messageOf(error)}`);
      return;
    }

    if (await this.app.vault.adapter.exists(target)) {
      new Notice(`http-md: ${target} already exists — choose another path.`);
      return;
    }

    const folder = parentFolderOf(target);
    if (folder !== '') {
      await this.ensureFolder(folder);
    }

    try {
      await this.app.vault.create(target, state.formatted);
      new Notice(`http-md: response saved to ${target}`);
    } catch (error) {
      new Notice(`http-md: could not save the response: ${messageOf(error)}`);
    }
  }

  private async ensureFolder(folder: string): Promise<void> {
    let current = '';
    for (const part of folder.split('/')) {
      current = current === '' ? part : `${current}/${part}`;
      if (!(await this.app.vault.adapter.exists(current))) {
        try {
          await this.app.vault.createFolder(current);
        } catch {
          // A concurrent create or an existing hidden folder is fine.
        }
      }
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
