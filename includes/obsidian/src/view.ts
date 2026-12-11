import {
  ItemView,
  Modal,
  Notice,
  TextComponent,
  WorkspaceLeaf,
  loadPrism,
} from 'obsidian';
import type { App } from 'obsidian';
import { suggestedResponseFileName } from '../../vs-code/src/render';
import { RenderGeneration } from './generation';
import { buildResponseHighlight } from './highlight';
import type { HighlightKind, HighlightModel, PrismLike, PrismToken } from './highlight';
import type HttpMdPlugin from './main';
import type { LastRun } from './state';
import { responseSavePath } from './vaultPath';

export const VIEW_TYPE = 'http-md-response';

export class ResponseView extends ItemView {
  private readonly generation = new RenderGeneration();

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
    const generation = this.generation.next();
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
      // The complete plain text is visible at once; highlight only replaces it later.
      body.setText(state.formatted);
      void this.highlight(body, buildResponseHighlight(state.formatted, state.data), generation);
      return;
    }

    container.createDiv({ cls: 'http-md-label', text: `✕ ${state.label}` });
    const body = container.createEl('pre', { cls: 'http-md-response http-md-response-error' });
    body.setText(state.message);
  }

  /**
   * Replaces the plain-text body with highlighted DOM once Prism is loaded.
   * A render that started before a newer one is discarded.
   */
  private async highlight(
    body: HTMLElement,
    model: HighlightModel,
    generation: number,
  ): Promise<void> {
    if (!this.generation.isCurrent(generation)) {
      return;
    }

    // A plain or oversized body needs no Prism: highlight only the HTTP lines now.
    if (model.bodyLanguage === 'plain') {
      const fragment = renderHighlighted(model, undefined, undefined);
      if (!this.generation.isCurrent(generation)) {
        return;
      }
      body.empty();
      body.appendChild(fragment);
      return;
    }

    let prism: PrismLike;
    try {
      prism = await loadPrismForView();
    } catch {
      return;
    }
    if (!this.generation.isCurrent(generation)) {
      return;
    }

    const grammar = prism.languages[model.bodyLanguage];
    if (!grammar) {
      return;
    }

    let fragment: DocumentFragment;
    try {
      fragment = renderHighlighted(model, prism, grammar);
    } catch {
      // Any Prism failure leaves the complete plain-text response in place.
      return;
    }
    if (!this.generation.isCurrent(generation)) {
      return;
    }
    body.empty();
    body.appendChild(fragment);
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

const TOKEN_CLASS: Record<HighlightKind, string> = {
  plain: '',
  'request-method': 'token keyword',
  'request-url': 'token string',
  'request-name': 'token comment',
  'redirect-arrow': 'token operator',
  'redirect-status': 'token number',
  'redirect-location': 'token string',
  'status-version': 'token keyword',
  'status-code': 'token number',
  'status-reason': 'token constant',
  'header-name': 'token property',
  'header-punct': 'token operator',
  'header-value': 'token string',
  meta: 'token comment',
  body: '',
};

let prismPromise: Promise<PrismLike> | undefined;

/** Loads Obsidian's bundled Prism once; a failed load is retried on the next render. */
function loadPrismForView(): Promise<PrismLike> {
  if (!prismPromise) {
    prismPromise = loadPrism().then((prism) => prism as PrismLike);
    prismPromise.catch(() => {
      prismPromise = undefined;
    });
  }
  return prismPromise;
}

/**
 * Builds the highlighted DOM off-screen. Every piece of response data becomes
 * a text node; only token wrappers are elements. No `innerHTML` is involved.
 */
function renderHighlighted(
  model: HighlightModel,
  prism: PrismLike | undefined,
  grammar: unknown,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const segment of model.segments) {
    if (segment.kind === 'body' && grammar && prism) {
      appendPrismContent(fragment, prism.tokenize(segment.text, grammar));
      continue;
    }
    if (segment.kind === 'plain' || segment.kind === 'body') {
      fragment.appendChild(document.createTextNode(segment.text));
      continue;
    }
    const span = document.createElement('span');
    span.className = TOKEN_CLASS[segment.kind];
    span.textContent = segment.text;
    fragment.appendChild(span);
  }
  return fragment;
}

function appendPrismContent(parent: Node, content: unknown): void {
  if (typeof content === 'string') {
    parent.appendChild(document.createTextNode(content));
    return;
  }
  if (Array.isArray(content)) {
    for (const item of content) {
      appendPrismContent(parent, item);
    }
    return;
  }
  if (isPrismToken(content)) {
    const span = document.createElement('span');
    const aliases = content.alias === undefined
      ? []
      : Array.isArray(content.alias)
        ? content.alias
        : [content.alias];
    span.className = ['token', content.type, ...aliases].join(' ');
    appendPrismContent(span, content.content);
    parent.appendChild(span);
    return;
  }
  parent.appendChild(document.createTextNode(String(content)));
}

function isPrismToken(value: unknown): value is PrismToken {
  return typeof value === 'object' && value !== null && 'type' in value && 'content' in value;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
