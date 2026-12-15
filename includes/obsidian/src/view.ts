import {
  ItemView,
  Modal,
  Notice,
  TextComponent,
  WorkspaceLeaf,
  loadPrism,
  setIcon,
} from 'obsidian';
import type { App } from 'obsidian';
import { suggestedResponseFileName } from '../../vs-code/src/render';
import { FIND_MATCH_LIMIT, findMatches, stepMatch } from './find';
import type { FindMatch } from './find';
import { RenderGeneration } from './generation';
import { buildResponseHighlight } from './highlight';
import type { BodyLanguage, HighlightKind, HighlightSegment, PrismLike, PrismToken } from './highlight';
import { buildJsonTree, jsonNodeText } from './jsonTree';
import type { JsonNode, JsonNodeKind } from './jsonTree';
import { buildResponseLayout, lineText, linesText } from './layout';
import type { StructuredLayout } from './layout';
import type HttpMdPlugin from './main';
import type { CompletedRun, LastRun } from './state';
import { responseSavePath } from './vaultPath';

export const VIEW_TYPE = 'http-md-response';

/** CSS Custom Highlight names; a new render always replaces both groups. */
const FIND_ALL = 'http-md-find';
const FIND_CURRENT = 'http-md-find-current';

interface FindState {
  query: string;
  matches: FindMatch[];
  ranges: Range[];
  current: number;
  total: number;
  truncated: boolean;
}

interface SectionOptions {
  cls: string;
  title: string;
  badge?: string;
  collapsible: boolean;
  copyText?: () => string;
}

interface SectionParts {
  section: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  actions: HTMLElement;
}

export class ResponseView extends ItemView {
  private readonly generation = new RenderGeneration();
  private find: FindState = emptyFindState();
  private findBarEl?: HTMLElement;
  private findInputEl?: HTMLInputElement;
  private findCountEl?: HTMLElement;
  /** The response body, the only area the find bar searches. */
  private responseEl?: HTMLElement;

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
    this.registerDomEvent(document, 'keydown', (event) => this.handleGlobalKey(event));
    this.renderState();
  }

  /** Re-renders from the plugin's last run; no view instance is kept by the plugin. */
  renderState(): void {
    const generation = this.generation.next();
    const state = this.plugin.lastRun;
    const container = this.contentEl;
    container.empty();
    container.addClass('http-md-view');

    this.responseEl = undefined;
    this.findBarEl = undefined;
    this.findInputEl = undefined;
    this.findCountEl = undefined;
    this.find = emptyFindState();
    this.clearHighlights();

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
        void this.copyText(state.formatted, 'response copied');
      });
      const save = toolbar.createEl('button', { text: 'Save response' });
      save.addEventListener('click', () => {
        this.plugin.openSaveResponse();
      });
      const findButton = toolbar.createEl('button', { text: 'Find' });
      findButton.title = 'Find in the response (Ctrl+F / Cmd+F)';
      findButton.addEventListener('click', () => this.openFind());

      this.createFindBar(container);
      // The request line is part of the response layout, so it is shown (and
      // searched) as data instead of a separate heading.
      this.responseEl = this.renderResponse(container, state, generation);
      return;
    }

    container.createDiv({ cls: 'http-md-label', text: `✕ ${state.label}` });
    const body = container.createEl('pre', { cls: 'http-md-response http-md-response-error' });
    body.setText(state.message);
  }

  private renderResponse(
    parent: HTMLElement,
    state: CompletedRun,
    generation: number,
  ): HTMLElement {
    const model = buildResponseHighlight(state.formatted, state.data);
    const layout = buildResponseLayout(model);
    const root = parent.createDiv({ cls: 'http-md-response' });

    if (layout.mode === 'plain') {
      root.createEl('pre', { cls: 'http-md-plain', text: layout.text });
      return root;
    }

    if (layout.prelude.length > 0) {
      const prelude = root.createEl('pre', { cls: 'http-md-plain' });
      renderLines(prelude, layout.prelude);
    }

    if (layout.request.length > 0) {
      const parts = this.createSection(root, {
        cls: 'request',
        title: 'Request',
        collapsible: false,
        copyText: () => linesText(layout.request),
      });
      renderLines(parts.body.createEl('pre', { cls: 'http-md-lines' }), layout.request);
    }

    if (layout.status) {
      const parts = this.createSection(root, {
        cls: 'status',
        title: 'Status',
        collapsible: false,
        copyText: () => lineText(layout.status ?? []),
      });
      renderLines(parts.body.createEl('pre', { cls: 'http-md-lines' }), [layout.status]);
    }

    if (layout.headers.length > 0) {
      const parts = this.createSection(root, {
        cls: 'headers',
        title: 'Headers',
        badge: String(layout.headers.length),
        collapsible: true,
        copyText: () => layout.headers.map((header) => header.raw).join('\n'),
      });
      const rows = parts.body.createDiv({ cls: 'http-md-headers' });
      for (const header of layout.headers) {
        this.renderHeaderRow(rows, header.name, header.raw, header.segments);
      }
    }

    this.renderBody(root, layout, generation);

    if (layout.meta !== '') {
      root.createDiv({ cls: 'http-md-meta', text: layout.meta });
    }

    return root;
  }

  private renderBody(root: HTMLElement, layout: StructuredLayout, generation: number): void {
    const body = layout.body;
    const parts = this.createSection(root, {
      cls: 'body',
      title: 'Body',
      badge: bodyLabel(body.language),
      collapsible: true,
      copyText: () => body.text,
    });

    if (body.text === '') {
      parts.body.createDiv({ cls: 'http-md-muted http-md-placeholder', text: '(empty body)' });
      return;
    }

    const tree = body.language === 'json' && !body.oversized ? buildJsonTree(body.text) : undefined;
    if (tree) {
      this.addSectionAction(parts.actions, 'Expand all', 'Expand every JSON node', () => {
        this.setAllJsonExpanded(parts.body, true);
      });
      this.addSectionAction(parts.actions, 'Collapse all', 'Collapse every JSON node', () => {
        this.setAllJsonExpanded(parts.body, false);
      });
      const container = parts.body.createDiv({ cls: 'http-md-json' });
      this.renderJsonNode(container, tree, undefined);
      return;
    }

    const pre = parts.body.createEl('pre', { cls: 'http-md-body' });
    pre.setText(body.text);
    void this.highlightBody(pre, body, generation);
  }

  private renderHeaderRow(
    parent: HTMLElement,
    name: string,
    raw: string,
    segments: HighlightSegment[],
  ): void {
    const row = parent.createDiv({ cls: 'http-md-header-row' });
    const text = row.createSpan({ cls: 'http-md-header-text' });
    renderSegments(text, segments);
    const copy = row.createEl('button', {
      cls: 'http-md-row-copy',
      attr: { 'aria-label': `Copy header ${name}`, title: 'Copy this header' },
    });
    setIcon(copy, 'copy');
    copy.addEventListener('click', () => {
      void this.copyText(raw, `header ${name} copied`);
    });
  }

  private renderJsonNode(parent: HTMLElement, node: JsonNode, parentKind: JsonNodeKind | undefined): void {
    const wrapper = parent.createDiv({ cls: 'http-md-json-node' });
    const row = wrapper.createDiv({ cls: 'http-md-json-row' });
    const container = node.children !== undefined;

    if (container) {
      const toggle = row.createEl('button', {
        cls: 'http-md-json-toggle',
        attr: { 'aria-expanded': 'true', 'aria-label': 'Collapse or expand this value' },
      });
      setIcon(toggle, 'chevron-down');
      toggle.addEventListener('click', () => {
        this.setCollapsed(wrapper, !wrapper.hasClass('is-collapsed'));
      });
    } else {
      row.createSpan({ cls: 'http-md-json-spacer' });
    }

    if (node.key !== undefined) {
      const isIndex = parentKind === 'array';
      row.createSpan({
        cls: isIndex ? 'http-md-json-index' : 'http-md-json-key',
        text: isIndex ? node.key : JSON.stringify(node.key),
      });
      row.createSpan({ cls: 'http-md-json-punct', text: ': ' });
    }

    if (container) {
      const braces = node.kind === 'array'
        ? `[${node.size ?? 0}]`
        : `{${node.size ?? 0}}`;
      row.createSpan({ cls: 'http-md-json-summary', text: braces });
    } else {
      row.createSpan({
        cls: `http-md-json-value http-md-json-${node.kind}`,
        text: node.literal ?? '',
      });
    }

    const copy = row.createEl('button', {
      cls: 'http-md-row-copy http-md-json-copy',
      attr: { 'aria-label': 'Copy this value', title: 'Copy this value as JSON' },
    });
    setIcon(copy, 'copy');
    copy.addEventListener('click', () => {
      const name = node.key === undefined ? 'value' : `"${node.key}"`;
      void this.copyText(jsonNodeText(node), `${name} copied`);
    });

    if (!container || node.children === undefined) {
      return;
    }

    const children = wrapper.createDiv({ cls: 'http-md-json-children' });
    for (const child of node.children) {
      this.renderJsonNode(children, child, node.kind);
    }
    // The first two levels are open; deeper values stay folded until asked for.
    if (node.depth >= 2) {
      this.setCollapsed(wrapper, true);
    }
  }

  private createSection(parent: HTMLElement, options: SectionOptions): SectionParts {
    const section = parent.createDiv({ cls: `http-md-section http-md-section-${options.cls}` });
    const head = section.createDiv({ cls: 'http-md-section-head' });
    const body = section.createDiv({ cls: 'http-md-section-body' });

    if (options.collapsible) {
      const toggle = head.createEl('button', {
        cls: 'http-md-section-toggle',
        attr: { 'aria-expanded': 'true', 'aria-label': `Collapse or expand ${options.title}` },
      });
      setIcon(toggle, 'chevron-down');
      toggle.addEventListener('click', () => {
        this.setCollapsed(section, !section.hasClass('is-collapsed'));
      });
    } else {
      head.createSpan({ cls: 'http-md-section-spacer' });
    }

    head.createSpan({ cls: 'http-md-section-title', text: options.title });
    if (options.badge) {
      head.createSpan({ cls: 'http-md-section-badge', text: options.badge });
    }

    const actions = head.createDiv({ cls: 'http-md-section-actions' });
    if (options.copyText) {
      this.addSectionAction(actions, 'Copy', `Copy the ${options.title.toLowerCase()}`, () => {
        void this.copyText(options.copyText?.() ?? '', `${options.title.toLowerCase()} copied`);
      });
    }

    return { section, head, body, actions };
  }

  private addSectionAction(
    actions: HTMLElement,
    label: string,
    title: string,
    onClick: () => void,
  ): void {
    const button = actions.createEl('button', { cls: 'http-md-section-action', text: label });
    button.title = title;
    button.addEventListener('click', onClick);
  }

  /** Collapses or expands a section or a JSON node, keeping its toggle in step. */
  private setCollapsed(element: HTMLElement, collapsed: boolean): void {
    element.toggleClass('is-collapsed', collapsed);
    const toggle = element.querySelector<HTMLElement>(
      ':scope > .http-md-section-head .http-md-section-toggle, :scope > .http-md-json-row .http-md-json-toggle',
    );
    if (!toggle) {
      return;
    }
    toggle.setAttribute('aria-expanded', String(!collapsed));
    setIcon(toggle, collapsed ? 'chevron-right' : 'chevron-down');
  }

  private setAllJsonExpanded(container: HTMLElement, expanded: boolean): void {
    for (const node of Array.from(container.querySelectorAll<HTMLElement>('.http-md-json-node'))) {
      this.setCollapsed(node, !expanded);
    }
  }

  /**
   * Replaces the plain body with highlighted DOM once Prism is loaded. A render
   * that started before a newer one is discarded.
   */
  private async highlightBody(
    body: HTMLElement,
    content: { text: string; language: BodyLanguage; oversized: boolean },
    generation: number,
  ): Promise<void> {
    if (content.language === 'plain' || content.oversized) {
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

    const grammar = prism.languages[content.language];
    if (!grammar) {
      return;
    }

    let tokens: unknown;
    try {
      tokens = prism.tokenize(content.text, grammar);
    } catch {
      // Any Prism failure leaves the complete plain-text body in place.
      return;
    }
    if (!this.generation.isCurrent(generation)) {
      return;
    }
    body.empty();
    appendPrismContent(body, tokens);
    if (this.find.query !== '') {
      // The body's text nodes were replaced, so existing ranges are stale.
      this.runFind(this.find.query, this.find.current);
    }
  }

  // --- find ----------------------------------------------------------------

  private createFindBar(parent: HTMLElement): void {
    const bar = parent.createDiv({ cls: 'http-md-findbar' });
    bar.hidden = true;

    const input = bar.createEl('input', {
      cls: 'http-md-find-input',
      type: 'text',
      attr: { 'aria-label': 'Find in response', placeholder: 'Find in response' },
    });
    input.spellcheck = false;
    input.addEventListener('input', () => this.runFind(input.value, 0));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.stepFind(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.closeFind();
      }
    });

    const count = bar.createSpan({ cls: 'http-md-find-count' });
    this.addIconButton(bar, 'chevron-up', 'Previous match', () => this.stepFind(-1));
    this.addIconButton(bar, 'chevron-down', 'Next match', () => this.stepFind(1));
    this.addIconButton(bar, 'x', 'Close find', () => this.closeFind());

    this.findBarEl = bar;
    this.findInputEl = input;
    this.findCountEl = count;
  }

  private addIconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): void {
    const button = parent.createEl('button', {
      cls: 'http-md-icon-button',
      attr: { 'aria-label': label, title: label },
    });
    setIcon(button, icon);
    button.addEventListener('click', onClick);
  }

  private openFind(): void {
    if (!this.findBarEl || !this.findInputEl) {
      return;
    }
    this.findBarEl.hidden = false;
    this.findInputEl.focus();
    this.findInputEl.select();
  }

  private closeFind(): void {
    if (this.findBarEl) {
      this.findBarEl.hidden = true;
    }
    if (this.findInputEl) {
      this.findInputEl.value = '';
    }
    this.resetFind();
    this.contentEl.focus();
  }

  private runFind(query: string, start: number): void {
    this.find.query = query;
    if (!this.responseEl || query === '') {
      this.resetFind();
      return;
    }

    const nodes = collectTextNodes(this.responseEl);
    const result = findMatches(
      nodes.map((node) => node.nodeValue ?? ''),
      query,
      { limit: FIND_MATCH_LIMIT },
    );
    const ranges = result.matches.map((match) => rangeOf(nodes, match));

    this.find.matches = result.matches;
    this.find.ranges = ranges;
    this.find.total = result.total;
    this.find.truncated = result.truncated;
    this.find.current = ranges.length === 0
      ? -1
      : Math.min(Math.max(start, 0), ranges.length - 1);

    this.applyHighlights();
    if (this.find.current >= 0) {
      this.revealMatch(this.find.current);
    }
    this.updateFindCount();
  }

  private stepFind(direction: 1 | -1): void {
    if (this.find.ranges.length === 0) {
      if (this.find.query !== '') {
        this.runFind(this.find.query, 0);
      }
      return;
    }
    this.find.current = stepMatch(this.find.current, this.find.ranges.length, direction);
    this.applyHighlights();
    this.revealMatch(this.find.current);
    this.updateFindCount();
  }

  private resetFind(): void {
    this.find = emptyFindState();
    this.clearHighlights();
    if (this.findCountEl) {
      this.findCountEl.setText('');
    }
  }

  private updateFindCount(): void {
    if (!this.findCountEl) {
      return;
    }
    if (this.find.query === '') {
      this.findCountEl.setText('');
      return;
    }
    if (this.find.total === 0) {
      this.findCountEl.setText('No matches');
      return;
    }
    const total = `${this.find.total}${this.find.truncated ? '+' : ''}`;
    this.findCountEl.setText(`${this.find.current + 1} / ${total}`);
  }

  private applyHighlights(): void {
    const registry = highlightRegistry();
    if (!registry) {
      return;
    }
    if (this.find.ranges.length === 0) {
      registry.delete(FIND_ALL);
      registry.delete(FIND_CURRENT);
      return;
    }
    registry.set(FIND_ALL, new Highlight(...this.find.ranges));
    const current = this.find.ranges[this.find.current];
    if (current) {
      registry.set(FIND_CURRENT, new Highlight(current));
    } else {
      registry.delete(FIND_CURRENT);
    }
  }

  private clearHighlights(): void {
    const registry = highlightRegistry();
    if (!registry) {
      return;
    }
    registry.delete(FIND_ALL);
    registry.delete(FIND_CURRENT);
  }

  /** Brings the current match into view, opening every collapsed ancestor. */
  private revealMatch(index: number): void {
    const range = this.find.ranges[index];
    if (!range) {
      return;
    }
    let element = range.startContainer.parentElement;
    while (element && element !== this.responseEl) {
      if (element.hasClass('is-collapsed')) {
        this.setCollapsed(element, false);
      }
      element = element.parentElement;
    }
    range.startContainer.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private handleGlobalKey(event: KeyboardEvent): void {
    if (!this.containerEl.contains(document.activeElement)) {
      return;
    }
    const modifier = event.metaKey || event.ctrlKey;
    if (modifier && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      this.openFind();
    }
  }

  private async copyText(text: string, message: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      new Notice(`http-md: ${message}.`);
    } catch (error) {
      new Notice(`http-md: could not copy: ${messageOf(error)}`);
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

const BODY_LABEL: Record<BodyLanguage, string> = {
  json: 'JSON',
  markup: 'HTML/XML',
  css: 'CSS',
  javascript: 'JavaScript',
  plain: 'Text',
};

function bodyLabel(language: BodyLanguage): string {
  return BODY_LABEL[language];
}

function emptyFindState(): FindState {
  return { query: '', matches: [], ranges: [], current: -1, total: 0, truncated: false };
}

/** The part of `HighlightRegistry` used here; TypeScript's DOM lib omits the map methods. */
interface HighlightRegistryLike {
  set(name: string, highlight: Highlight): void;
  delete(name: string): void;
}

function highlightRegistry(): HighlightRegistryLike | undefined {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight !== 'function') {
    return undefined;
  }
  return CSS.highlights as unknown as HighlightRegistryLike;
}

/** Every non-empty text node the find bar searches, in document order. */
function collectTextNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = (node as Text).parentElement;
      if (!parent) {
        return NodeFilter.FILTER_REJECT;
      }
      // Section titles, badges, buttons and the find bar itself are UI, not data.
      if (parent.closest('button, .http-md-section-head, .http-md-findbar, .http-md-placeholder')) {
        return NodeFilter.FILTER_REJECT;
      }
      return (node.nodeValue ?? '') === '' ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    nodes.push(node as Text);
    node = walker.nextNode();
  }
  return nodes;
}

function rangeOf(nodes: Text[], match: FindMatch): Range {
  const range = document.createRange();
  const from = nodes[match.from.node];
  const to = nodes[match.to.node];
  range.setStart(from, Math.min(match.from.offset, from.length));
  range.setEnd(to, Math.min(match.to.offset, to.length));
  return range;
}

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
 * Appends highlighted segments. Every piece of response data becomes a text
 * node; only token wrappers are elements. No `innerHTML` is involved.
 */
function renderSegments(parent: Node, segments: HighlightSegment[]): void {
  for (const segment of segments) {
    if (segment.kind === 'plain' || segment.kind === 'body') {
      parent.appendChild(document.createTextNode(segment.text));
      continue;
    }
    const span = document.createElement('span');
    span.className = TOKEN_CLASS[segment.kind];
    span.textContent = segment.text;
    parent.appendChild(span);
  }
}

function renderLines(parent: HTMLElement, lines: HighlightSegment[][]): void {
  lines.forEach((line, index) => {
    if (index > 0) {
      parent.appendChild(document.createTextNode('\n'));
    }
    renderSegments(parent, line);
  });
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
