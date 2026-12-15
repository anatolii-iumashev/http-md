import { parseHttpie } from './httpie';
import { parseRest, splitRestBlocks } from './rest';
import { parseShell } from './shell';
import { ParsedRequest, ParseOutput } from './types';

export * from './types';
export { parseHttpie } from './httpie';
export { parseRest, splitRestBlocks } from './rest';
export { isShellLabel, parseShell, SHELL_LABELS } from './shell';
export { scanFences } from './markdown';
export { tokenize } from './tokenizer';

export type DialectMode = 'httpie' | 'rest' | 'shell' | 'auto';

/** Detects a block's dialect: the first meaningful line starts with `http` → HTTPie. */
export function detectDialect(source: string): 'httpie' | 'rest' {
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }
    return /^(http|httpie)\b/.test(trimmed) ? 'httpie' : 'rest';
  }
  return 'rest';
}

/**
 * Parses a block where dialects may be mixed: every
 * `###` block is detected on its own (important for `.http`).
 */
function parseAuto(source: string, firstLine: number): ParseOutput {
  const lines = source.split(/\r?\n/);
  const blocks = splitRestBlocks(lines);
  const requests: ParsedRequest[] = [];
  const errors: string[] = [];

  if (blocks.length <= 1) {
    const dialect = detectDialect(source);
    return dialect === 'httpie' ? parseHttpie(source, firstLine) : parseRest(source, firstLine);
  }

  for (const block of blocks) {
    const chunk = lines.slice(block.start, block.end + 1).join('\n');
    const offset = firstLine + block.start;
    const dialect = detectDialect(chunk);
    const parsed =
      dialect === 'httpie' ? parseHttpie(chunk, offset) : parseRest(chunk, offset);
    requests.push(...parsed.requests);
    errors.push(...parsed.errors);
  }

  return { requests, errors };
}

export function parseBlock(
  source: string,
  firstLine: number,
  mode: DialectMode,
): ParseOutput {
  switch (mode) {
    case 'httpie':
      return parseHttpie(source, firstLine);
    case 'rest':
      return parseRest(source, firstLine);
    case 'shell':
      return parseShell(source, firstLine);
    default:
      return parseAuto(source, firstLine);
  }
}
