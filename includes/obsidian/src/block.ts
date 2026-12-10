import { Notice } from 'obsidian';
import type { MarkdownPostProcessorContext } from 'obsidian';
import { parseBlock } from '../../vs-code/src/parser';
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
  const container = el.createDiv({ cls: 'http-md-block' });
  const pre = container.createEl('pre', { cls: 'http-md-source' });
  pre.createEl('code', { text: source });

  const config = plugin.discoveryConfig();
  const parsed = parseBlock(source, 0, modeForLabel(label, config));
  const actions = container.createDiv({ cls: 'http-md-actions' });

  if (parsed.requests.length === 0) {
    const reason = parsed.errors[0] ?? 'No HTTP request found in this block.';
    container.createDiv({ cls: 'http-md-error', text: reason });
    return;
  }

  parsed.requests.forEach((request, requestIndex) => {
    const description = request.name
      ? `${request.method} ${shortUrl(request.url)} · ${request.name}`
      : `${request.method} ${shortUrl(request.url)}`;
    const button = actions.createEl('button', {
      cls: 'http-md-send',
      text: `▶ Send · ${description}`,
    });
    button.addEventListener('click', () => {
      void sendFromBlock(plugin, label, source, request.startLine, requestIndex, el, ctx);
    });
  });

  if (parsed.errors.length > 0) {
    container.createDiv({ cls: 'http-md-error', text: parsed.errors[0] });
  }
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
