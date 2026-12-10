import {
  ItemView,
  Modal,
  Notice,
  TextComponent,
  WorkspaceLeaf,
} from 'obsidian';
import type { App } from 'obsidian';
import { suggestedResponseFileName } from '../../vs-code/src/render';
import type HttpMdPlugin from './main';
import type { LastRun } from './state';
import { responseSavePath } from './vaultPath';

export const VIEW_TYPE = 'http-md-response';

export class ResponseView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: HttpMdPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'http-md response';
  }

  override getIcon(): string {
    return 'send';
  }

  override async onOpen(): Promise<void> {
    this.renderState();
  }

  /** Re-renders from the plugin's last run; no view instance is kept by the plugin. */
  renderState(): void {
    const state = this.plugin.lastRun;
    const container = this.contentEl;
    container.empty();
    container.addClass('http-md-view');

    const toolbar = container.createDiv({ cls: 'http-md-toolbar' });
    const repeat = toolbar.createEl('button', { text: 'Repeat' });
    repeat.addEventListener('click', () => {
      void this.plugin.repeat();
    });
    const goTo = toolbar.createEl('button', { text: 'Go to request' });
    goTo.addEventListener('click', () => {
      void this.plugin.goToRequest();
    });

    if (!state) {
      container.createDiv({
        cls: 'http-md-empty',
        text: 'Send a request from a note to see the response here.',
      });
      return;
    }

    if (state.kind === 'response') {
      const copy = toolbar.createEl('button', { text: 'Copy response' });
      copy.addEventListener('click', () => {
        void this.copy(state);
      });
      const save = toolbar.createEl('button', { text: 'Save response' });
      save.addEventListener('click', () => {
        this.plugin.openSaveResponse();
      });

      container.createDiv({ cls: 'http-md-label', text: state.label });
      const body = container.createEl('pre', { cls: 'http-md-response' });
      body.setText(state.formatted);
      return;
    }

    container.createDiv({ cls: 'http-md-label', text: `✕ ${state.label}` });
    const body = container.createEl('pre', { cls: 'http-md-response http-md-response-error' });
    body.setText(state.message);
  }

  private async copy(state: LastRun): Promise<void> {
    if (state.kind !== 'response') {
      return;
    }
    try {
      await navigator.clipboard.writeText(state.formatted);
      new Notice('http-md: response copied.');
    } catch (error) {
      new Notice(`http-md: could not copy the response: ${messageOf(error)}`);
    }
  }
}

export class SaveResponseModal extends Modal {
  private value: string;

  constructor(
    app: App,
    defaultPath: string,
    private readonly onSubmit: (path: string) => void,
  ) {
    super(app);
    this.value = defaultPath;
  }

  override onOpen(): void {
    this.titleEl.setText('Save response');
    this.contentEl.createEl('p', {
      text: 'Save inside the vault. The path is relative to the vault root; the file is never overwritten silently.',
    });
    const input = new TextComponent(this.contentEl);
    input.setValue(this.value).onChange((value) => {
      this.value = value;
    });
    input.inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const path = this.value;
        this.close();
        this.onSubmit(path);
      }
    });
    input.inputEl.focus();

    const buttons = this.contentEl.createDiv({ cls: 'http-md-modal-buttons' });
    const save = buttons.createEl('button', { text: 'Save', cls: 'mod-cta' });
    save.addEventListener('click', () => {
      const path = this.value;
      this.close();
      this.onSubmit(path);
    });
    const cancel = buttons.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

export function savePathForDefault(state: LastRun & { kind: 'response' }): string {
  return responseSavePath(suggestedResponseFileName(state.data, new Date(state.finishedAt)));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
