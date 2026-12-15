import { loadPrism, Notice } from 'obsidian';
import type { MarkdownPostProcessorContext } from 'obsidian';
import { isShellLabel, parseBlock } from '../../vs-code/src/parser';
import type { ParseOutput } from '../../vs-code/src/parser';
import { modeForLabel } from './discovery';
import type HttpMdPlugin from './main';
import { resolveClickTarget } from './source';

function shortUrl(url: string): string {
  const stripped = url.replace(/^https?:\/\//i, '');
  return stripped.length > 60 ? stripped.slice(0, 57) + '…' : stripped;
}

/**
 * Reading-view block: the source text plus one Send button per parsed request.
 * Rendering never sends anything; a click re-reads the note and runs the
 * request that is there now.
 */
export function renderRequestBlock(
  plugin: HttpMdPlugin,
  label: string,
  source: string,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
): void {
  const config = plugin.discoveryConfig();
  const parsed = parseBlock(source, 0, modeForLabel(label, config));

  if (parsed.requests.length === 0) {
    // A shell block without an `http …` command is a plain code block: keep it
    // readable instead of reporting an error.
    if (isShellLabel(label)) {
      renderShellSource(el, label, source);
      return;
    }
    const container = el.createDiv({ cls: 'http-md-block' });
    const pre = container.createEl('pre', { cls: 'http-md-source' });
    pre.createEl('code', { text: source });
    container.createDiv({
      cls: 'http-md-error',
      text: parsed.errors[0] ?? 'No HTTP request found in this block.',
    });
    return;
  }

  const container = el.createDiv({ cls: 'http-md-block' });
  const pre = container.createEl('pre', { cls: 'http-md-source' });
  pre.createEl('code', { text: source });

  appendSendButtons(plugin, label, source, parsed, container, el, ctx);

  if (parsed.errors.length > 0) {
    container.createDiv({ cls: 'http-md-error', text: parsed.errors[0] });
  }
}

/** Plain-looking code for a shell block that holds no request. */
function renderShellSource(el: HTMLElement, label: string, source: string): void {
  const pre = el.createEl('pre', { cls: `language-${label}` });
  const code = pre.createEl('code', { cls: `language-${label}`, text: source });
  void highlightSource(code, source, label);
}

/**
 * The block processor replaces Obsidian's own renderer, so a shell block
 * without a request is highlighted here with Obsidian's bundled Prism.
 */
async function highlightSource(code: HTMLElement, source: string, label: string): Promise<void> {
  try {
    const prism = await loadPrism();
    const language = label === 'sh' || label === 'shell' || label === 'zsh' ? 'bash' : label;
    const grammar = prism.languages?.[language] ?? prism.languages?.bash;
    if (!grammar || typeof prism.highlight !== 'function') {
      return;
    }
    // Prism escapes the source itself, so this never injects markup.
    code.innerHTML = prism.highlight(source, grammar, language);
  } catch {
    // Highlighting is a nicety; the plain source stays.
  }
}

function appendSendButtons(
  plugin: HttpMdPlugin,
  label: string,
  source: string,
  parsed: ParseOutput,
  container: HTMLElement,
  anchor: HTMLElement,
  ctx: MarkdownPostProcessorContext,
): void {
  const actions = container.createDiv({ cls: 'http-md-actions' });

  parsed.requests.forEach((request, requestIndex) => {
    const description = request.name
      ? `${request.method} ${shortUrl(request.url)} · ${request.name}`
      : `${request.method} ${shortUrl(request.url)}`;
    const button = actions.createEl('button', {
      cls: 'http-md-send',
      text: `▶ Send · ${description}`,
    });
    button.addEventListener('click', () => {
      void sendFromBlock(plugin, label, source, request.startLine, requestIndex, anchor, ctx);
    });
  });
}

async function sendFromBlock(
  plugin: HttpMdPlugin,
  label: string,
  source: string,
  relativeStart: number,
  requestIndex: number,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
): Promise<void> {
  const section = ctx.getSectionInfo(el);
  const identity = resolveClickTarget(
    await plugin.readNote(ctx.sourcePath),
    {
      label,
      source,
      relativeStart,
      requestIndex,
      sectionLine: section ? section.lineStart : -1,
    },
    plugin.discoveryConfig(),
  );
  if (!identity) {
    new Notice('http-md: this request is no longer in the note — reopen the note and try again.');
    return;
  }
  await plugin.send({ ...identity, path: ctx.sourcePath });
}
