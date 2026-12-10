/**
 * Shell/HTTPie-style tokenizer.
 *
 * - spaces and tabs separate tokens;
 * - `"..."` and `'...'` keep a token whole (quotes are preserved in the token text);
 * - `\` + newline continues the command on the next line;
 * - lines starting with `#` are comments;
 * - unquoted JSON (`{"a": 1}`) is not split at spaces.
 */

export interface Token {
  text: string;
  /** 0-based absolute line number where the token starts. */
  line: number;
  /** The token is the first one on its logical line. */
  startsLine: boolean;
  /** A `\` line continuation followed the token (so the next token continues it). */
  continued: boolean;
}

export function tokenize(text: string, firstLine = 0): Token[] {
  const tokens: Token[] = [];
  let line = firstLine;
  let i = 0;
  const n = text.length;

  let cur = '';
  let curLine = line;
  let curStarted = false;
  let curStartsLine = false;
  let curContinued = false;
  let depth = 0;
  let lineHasToken = false;

  const flush = (): void => {
    if (!curStarted) {
      return;
    }
    tokens.push({
      text: cur,
      line: curLine,
      startsLine: curStartsLine,
      continued: curContinued,
    });
    cur = '';
    curStarted = false;
    curContinued = false;
    lineHasToken = true;
  };

  const append = (s: string): void => {
    if (!curStarted) {
      curStarted = true;
      curLine = line;
      curStartsLine = !lineHasToken;
    }
    cur += s;
  };

  while (i < n) {
    const ch = text[i];

    if (ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '\n') {
      if (depth > 0) {
        append('\n');
        line += 1;
        i += 1;
        continue;
      }
      flush();
      line += 1;
      lineHasToken = false;
      i += 1;
      continue;
    }

    // Line continuation: "\" + newline.
    if (ch === '\\' && (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n'))) {
      if (curStarted) {
        curContinued = true;
      }
      i += text[i + 1] === '\r' ? 3 : 2;
      line += 1;
      continue;
    }

    if (depth === 0 && (ch === ' ' || ch === '\t')) {
      flush();
      i += 1;
      continue;
    }

    if (depth === 0 && ch === '#' && !curStarted) {
      while (i < n && text[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      append(quote);
      i += 1;
      while (i < n) {
        const c = text[i];
        if (c === '\\' && quote === '"' && i + 1 < n) {
          const next = text[i + 1];
          append(next === '"' || next === '\\' ? next : '\\' + next);
          i += 2;
          continue;
        }
        if (c === '\r') {
          i += 1;
          continue;
        }
        if (c === '\n') {
          line += 1;
          append('\n');
          i += 1;
          continue;
        }
        append(c);
        i += 1;
        if (c === quote) {
          break;
        }
      }
      continue;
    }

    if (ch === '{' || ch === '[') {
      depth += 1;
      append(ch);
      i += 1;
      continue;
    }

    if (ch === '}' || ch === ']') {
      if (depth > 0) {
        depth -= 1;
      }
      append(ch);
      i += 1;
      continue;
    }

    append(ch);
    i += 1;
  }

  flush();
  return tokens;
}
