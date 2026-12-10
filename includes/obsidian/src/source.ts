import { parseBlock, scanFences } from '../../vs-code/src/parser';
import { identityOf, modeForLabel } from './discovery';
import type { RequestIdentity } from './discovery';
import type { RequestDiscoveryConfig } from './types';

export interface ClickTarget {
  /** Fence label of the block (`http`, `rest`, `httpie`). */
  label: string;
  /** Block text as it was rendered; used to recover the block after the note moved. */
  source: string;
  /** 0-based start line of the request inside the block. */
  relativeStart: number;
  /** Position of the request among the block's requests. */
  requestIndex: number;
  /** 0-based opening-fence line from `getSectionInfo`, or -1 when unknown. */
  sectionLine: number;
}

/**
 * Re-reads the note and turns what was rendered into the request that is in the
 * note right now. The element's section line identifies the block; when lines
 * above moved, identical block text finds it again. Editing the request keeps
 * working, because the fresh block content is parsed again.
 */
export function resolveClickTarget(
  noteText: string,
  target: ClickTarget,
  config: RequestDiscoveryConfig,
): RequestIdentity | undefined {
  const blocks = scanFences(noteText);
  const onLine = (block: { fenceLine: number }): boolean =>
    target.sectionLine >= 0 &&
    (block.fenceLine === target.sectionLine || block.fenceLine === target.sectionLine - 1);

  const block =
    blocks.find((item) => item.label === target.label && onLine(item)) ??
    blocks.filter((item) => item.label === target.label && item.content === target.source)[0];
  if (!block) {
    return undefined;
  }

  const parsed = parseBlock(block.content, block.startLine, modeForLabel(block.label, config));
  if (parsed.requests.length === 0) {
    return undefined;
  }

  const absolute = block.startLine + target.relativeStart;
  const request =
    parsed.requests.find((item) => item.startLine === absolute) ??
    parsed.requests[target.requestIndex];
  if (!request) {
    return undefined;
  }

  return identityOf({
    request,
    startLine: request.startLine,
    endLine: request.endLine,
    index: target.requestIndex,
  });
}
