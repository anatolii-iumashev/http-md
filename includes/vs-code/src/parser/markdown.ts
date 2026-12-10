export interface FencedBlock {
  /** First word of the info string, lowercased (`http`, `rest`, `httpie`, `env`). */
  label: string;
  /** Full info string without the fences. */
  info: string;
  /** 0-based line of the opening fence. */
  fenceLine: number;
  /** 0-based first content line. */
  startLine: number;
  /** 0-based last content line (inclusive). */
  endLine: number;
  content: string;
  closed: boolean;
  /** Fence length in characters. */
  fenceLength: number;
  /** Fence character: ` or ~. */
  fenceChar: string;
}

function labelOf(info: string): string {
  const first = (info.trim().split(/\s+/)[0] ?? '').toLowerCase();
  let label = first;
  if (label.startsWith('{')) {
    label = label.replace(/^\{\.?/, '').replace(/\}$/, '');
  }
  if (label.startsWith('#')) {
    label = label.slice(1);
  }
  return label;
}

/**
 * Finds all Markdown fenced blocks, taking fences of different lengths
 * into account (a four-backtick block may contain a three-backtick block).
 */
export function scanFences(text: string): FencedBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: FencedBlock[] = [];

  let open:
    | {
        char: string;
        length: number;
        label: string;
        info: string;
        fenceLine: number;
        startLine: number;
      }
    | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (!open) {
      const match = /^(\s{0,3})(`{3,}|~{3,})(.*)$/.exec(line);
      if (!match) {
        continue;
      }
      const fence = match[2];
      const info = match[3].trim();
      open = {
        char: fence[0],
        length: fence.length,
        label: labelOf(info),
        info,
        fenceLine: i,
        startLine: i + 1,
      };
      continue;
    }

    const charPattern = open.char === '`' ? '`' : '~';
    const closing = new RegExp(`^\\s{0,3}${charPattern}{${open.length},}\\s*$`);
    if (closing.test(line)) {
      blocks.push({
        label: open.label,
        info: open.info,
        fenceLine: open.fenceLine,
        startLine: open.startLine,
        endLine: i - 1,
        content: lines.slice(open.startLine, i).join('\n'),
        closed: true,
        fenceLength: open.length,
        fenceChar: open.char,
      });
      open = undefined;
    }
  }

  if (open) {
    blocks.push({
      label: open.label,
      info: open.info,
      fenceLine: open.fenceLine,
      startLine: open.startLine,
      endLine: lines.length - 1,
      content: lines.slice(open.startLine).join('\n'),
      closed: false,
      fenceLength: open.length,
      fenceChar: open.char,
    });
  }

  return blocks;
}
