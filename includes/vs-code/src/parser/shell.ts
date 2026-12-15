import { parseHttpie } from './httpie';
import { BodyKind, ParsedRequest, ParseOutput } from './types';

/**
 * Fenced-block labels read as shell scripts that may contain an HTTPie command.
 * A block without an `http …` command is not a request block and stays silent.
 */
export const SHELL_LABELS = ['bash', 'sh', 'shell', 'zsh'] as const;

export function isShellLabel(label: string): boolean {
  return (SHELL_LABELS as readonly string[]).includes(label.toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Lexer                                                              */
/* ------------------------------------------------------------------ */

type Operator = 'pipe' | 'and' | 'or' | 'seq' | 'bg' | 'newline';

interface WordToken {
  kind: 'word';
  text: string;
  offset: number;
}

interface OperatorToken {
  kind: 'op';
  op: Operator;
  offset: number;
  length: number;
}

interface HeredocToken {
  kind: 'heredoc';
  body: string;
  offset: number;
}

type ShellToken = WordToken | OperatorToken | HeredocToken;

interface Word {
  text: string;
  offset: number;
}

interface Segment {
  words: Word[];
  heredoc?: string;
  /** Offset right after the previous pipeline/statement operator. */
  start: number;
  /** Offset of the operator that closes the segment. */
  end: number;
}

interface Statement {
  segments: Segment[];
  /** Offset of the first character after the previous statement terminator. */
  start: number;
}

function readWord(source: string, start: number): { text: string; next: number } {
  const n = source.length;
  let i = start;
  while (i < n) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      break;
    }
    if (ch === '|' || ch === '&' || ch === ';') {
      break;
    }
    if (ch === '\\') {
      i += i + 1 < n ? 2 : 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        const inside = source[i];
        if (inside === quote) {
          i += 1;
          break;
        }
        if (quote === '"' && inside === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return { text: source.slice(start, i), next: i };
}

/**
 * Reads a `<<DELIM` / `<<-DELIM` heredoc starting at `start` (the first `<`).
 * `resume` points right after the delimiter, so the rest of the command line
 * (`| http …`) is still lexed; the body is skipped by jumping to `bodyEnd`
 * when the lexer reaches the end of that line.
 */
function readHeredoc(
  source: string,
  start: number,
): { token: HeredocToken; resume: number; bodyEnd: number } {
  const n = source.length;
  let i = start + 2;
  let stripTabs = false;
  if (source[i] === '-') {
    stripTabs = true;
    i += 1;
  }
  while (i < n && (source[i] === ' ' || source[i] === '\t')) {
    i += 1;
  }

  const delimiterStart = i;
  const word = readWord(source, i);
  const delimiter = decodeWord(source.slice(delimiterStart, word.next));
  const resume = word.next;

  let lineEnd = source.indexOf('\n', resume);
  if (lineEnd === -1) {
    lineEnd = n;
  }
  const bodyStart = Math.min(lineEnd + 1, n);

  const bodyLines: string[] = [];
  let bodyEnd = n;
  let cursor = bodyStart;
  while (cursor <= n) {
    let nextLineEnd = source.indexOf('\n', cursor);
    if (nextLineEnd === -1) {
      nextLineEnd = n;
    }
    const line = source.slice(cursor, nextLineEnd);
    const comparable = stripTabs ? line.replace(/^\t+/, '') : line;
    if (comparable === delimiter) {
      bodyEnd = Math.min(nextLineEnd + 1, n);
      break;
    }
    bodyLines.push(comparable);
    if (nextLineEnd >= n) {
      bodyEnd = n;
      break;
    }
    cursor = nextLineEnd + 1;
  }

  return {
    token: { kind: 'heredoc', body: bodyLines.join('\n'), offset: bodyStart },
    resume,
    bodyEnd,
  };
}

function lex(source: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  const n = source.length;
  let i = 0;
  let atWordStart = true;
  /** Offset after a heredoc's terminator line, jumped to at the line end. */
  let heredocBodyEnd: number | undefined;

  while (i < n) {
    const ch = source[i];

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      atWordStart = true;
      continue;
    }

    if (ch === '\\' && source[i + 1] === '\n') {
      i += 2;
      atWordStart = true;
      continue;
    }

    if (ch === '\n') {
      tokens.push({ kind: 'op', op: 'newline', offset: i, length: 1 });
      i += 1;
      if (heredocBodyEnd !== undefined) {
        i = heredocBodyEnd;
        heredocBodyEnd = undefined;
      }
      atWordStart = true;
      continue;
    }

    if (ch === '#' && atWordStart) {
      while (i < n && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '|') {
      if (source[i + 1] === '|') {
        tokens.push({ kind: 'op', op: 'or', offset: i, length: 2 });
        i += 2;
      } else {
        tokens.push({ kind: 'op', op: 'pipe', offset: i, length: 1 });
        i += 1;
      }
      atWordStart = true;
      continue;
    }

    if (ch === '&') {
      if (source[i + 1] === '&') {
        tokens.push({ kind: 'op', op: 'and', offset: i, length: 2 });
        i += 2;
      } else {
        tokens.push({ kind: 'op', op: 'bg', offset: i, length: 1 });
        i += 1;
      }
      atWordStart = true;
      continue;
    }

    if (ch === ';') {
      tokens.push({ kind: 'op', op: 'seq', offset: i, length: 1 });
      i += 1;
      atWordStart = true;
      continue;
    }

    if (ch === '<' && source[i + 1] === '<') {
      const heredoc = readHeredoc(source, i);
      tokens.push(heredoc.token);
      i = heredoc.resume;
      if (heredocBodyEnd === undefined) {
        heredocBodyEnd = heredoc.bodyEnd;
      }
      atWordStart = true;
      continue;
    }

    const word = readWord(source, i);
    tokens.push({ kind: 'word', text: word.text, offset: i });
    i = word.next;
    atWordStart = false;
  }

  return tokens;
}

function splitStatements(tokens: ShellToken[], end: number): Statement[] {
  const statements: Statement[] = [];
  let segments: Segment[] = [];
  let current: Segment | undefined;
  let cursor = 0;
  let statementStart = 0;

  const open = (offset: number): Segment => {
    if (!current) {
      current = { words: [], start: cursor, end: offset };
    }
    current.end = offset;
    return current;
  };

  const closeSegment = (offset: number): void => {
    if (current) {
      const segment = current;
      segment.end = offset;
      segments.push(segment);
      current = undefined;
    }
  };

  const closeStatement = (offset: number): void => {
    closeSegment(offset);
    if (segments.length > 0) {
      statements.push({ segments, start: statementStart });
    }
    segments = [];
    statementStart = offset;
  };

  for (const token of tokens) {
    if (token.kind === 'word') {
      open(token.offset).words.push({ text: token.text, offset: token.offset });
      continue;
    }
    if (token.kind === 'heredoc') {
      open(token.offset).heredoc = token.body;
      continue;
    }
    if (token.op === 'pipe') {
      closeSegment(token.offset);
      cursor = token.offset + token.length;
      continue;
    }
    cursor = token.offset + token.length;
    closeStatement(token.offset);
  }
  closeStatement(end);

  return statements;
}

/* ------------------------------------------------------------------ */
/* Word decoding and stdin bodies                                     */
/* ------------------------------------------------------------------ */

/** Decodes the shell quoting of one raw word (`'a'`, `"a"`, `a\ b`). */
function decodeWord(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "'") {
      i += 1;
      while (i < raw.length && raw[i] !== "'") {
        out += raw[i];
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < raw.length && raw[i] !== '"') {
        if (raw[i] === '\\' && i + 1 < raw.length) {
          const next = raw[i + 1];
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            out += next;
            i += 2;
            continue;
          }
          out += raw[i];
          i += 1;
          continue;
        }
        out += raw[i];
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '\\' && i + 1 < raw.length) {
      out += raw[i + 1];
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function interpretEscapes(value: string): string {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\\\/g, '\\');
}

/** Command name without a path (`/bin/echo` → `echo`). */
function commandName(raw: string): string {
  const decoded = decodeWord(raw);
  const slash = decoded.lastIndexOf('/');
  return slash >= 0 ? decoded.slice(slash + 1) : decoded;
}

function echoBody(args: Word[]): string | undefined {
  let interpret = false;
  let index = 0;
  for (; index < args.length; index += 1) {
    const raw = args[index].text;
    if (raw === '--') {
      index += 1;
      break;
    }
    if (/^-[neE]+$/.test(raw)) {
      if (raw.includes('e')) {
        interpret = true;
      }
      if (raw.includes('E')) {
        interpret = false;
      }
      continue;
    }
    break;
  }

  let value = args
    .slice(index)
    .map((word) => decodeWord(word.text))
    .join(' ');
  if (interpret) {
    value = interpretEscapes(value);
  }
  return value === '' ? undefined : value;
}

function printfBody(args: Word[]): string | undefined {
  let index = 0;
  if (args[index]?.text === '--') {
    index += 1;
  }
  const formatWord = args[index];
  if (!formatWord) {
    return undefined;
  }
  const format = decodeWord(formatWord.text);
  const values = args.slice(index + 1).map((word) => decodeWord(word.text));

  let out = '';
  let valueIndex = 0;
  for (let i = 0; i < format.length; i += 1) {
    const ch = format[i];
    if (ch === '\\' && i + 1 < format.length) {
      const next = format[i + 1];
      const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\' };
      out += escapes[next] ?? next;
      i += 1;
      continue;
    }
    if (ch === '%' && i + 1 < format.length) {
      const next = format[i + 1];
      if (next === 's') {
        out += values[valueIndex] ?? '';
        valueIndex += 1;
        i += 1;
        continue;
      }
      if (next === '%') {
        out += '%';
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out === '' ? undefined : out;
}

/** Body a pipeline segment writes to the next command's stdin. */
function pipedBody(segment: Segment | undefined): string | undefined {
  if (!segment || segment.words.length === 0) {
    return undefined;
  }
  const name = commandName(segment.words[0].text);
  const args = segment.words.slice(1);
  if (name === 'echo') {
    return echoBody(args);
  }
  if (name === 'printf') {
    return printfBody(args);
  }
  if (name === 'cat' && segment.heredoc !== undefined) {
    return segment.heredoc;
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Requests                                                           */
/* ------------------------------------------------------------------ */

function bodyKindFor(headers: ParsedRequest['headers'], body: string): BodyKind {
  const contentType = (
    headers.find((header) => header.name.toLowerCase() === 'content-type')?.value ?? ''
  ).toLowerCase();
  if (contentType.includes('json')) {
    return 'json';
  }
  if (contentType.includes('x-www-form-urlencoded')) {
    return 'form';
  }
  const trimmed = body.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      return 'raw';
    }
  }
  return 'raw';
}

function attachStdinBody(request: ParsedRequest, body: string): void {
  request.body = body;
  const kind = bodyKindFor(request.headers, body);
  request.bodyKind = kind;
  request.bodyFromStdin = true;
  const hasContentType = request.headers.some(
    (header) => header.name.toLowerCase() === 'content-type',
  );
  if (!hasContentType) {
    if (kind === 'json') {
      request.headers.push({ name: 'Content-Type', value: 'application/json' });
    } else if (kind === 'form') {
      request.headers.push({
        name: 'Content-Type',
        value: 'application/x-www-form-urlencoded; charset=utf-8',
      });
    }
  }
}

function firstLineOf(source: string): { lineOf: (offset: number) => number } {
  const lineStarts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\n') {
      lineStarts.push(i + 1);
    }
  }
  const lineOf = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low;
  };
  return { lineOf };
}

function requestCommand(segment: Segment): Word | undefined {
  for (const word of segment.words) {
    const name = commandName(word.text);
    if (name === 'http' || name === 'httpie') {
      return word;
    }
    // Skip leading `VAR=value` assignments and `env`/`command` wrappers.
    if (/^[A-Za-z_]\w*=/.test(word.text) || name === 'env' || name === 'command') {
      continue;
    }
    return undefined;
  }
  return undefined;
}

/**
 * Parses a shell block: every pipeline segment that runs `http` / `httpie`
 * becomes a request, and a body piped into it (`echo … | http …`) is sent as
 * the request body.
 */
export function parseShell(source: string, firstLine = 0): ParseOutput {
  const requests: ParsedRequest[] = [];
  const errors: string[] = [];
  const { lineOf } = firstLineOf(source);
  const absolute = (offset: number): number => firstLine + lineOf(offset);

  for (const statement of splitStatements(lex(source), source.length)) {
    for (let index = 0; index < statement.segments.length; index += 1) {
      const segment = statement.segments[index];
      const command = requestCommand(segment);
      if (!command) {
        continue;
      }

      const parsed = parseHttpie(
        source.slice(command.offset, segment.end),
        absolute(command.offset),
      );
      if (parsed.errors.length > 0) {
        errors.push(...parsed.errors);
        continue;
      }

      const body = segment.heredoc ?? pipedBody(statement.segments[index - 1]);
      const firstSegment = statement.segments[0];
      const firstWord = firstSegment?.words[0];
      const startLine = absolute(firstWord ? firstWord.offset : statement.start);

      for (const request of parsed.requests) {
        if (body !== undefined) {
          attachStdinBody(request, body);
        }
        request.startLine = Math.min(request.startLine, startLine);
        requests.push(request);
      }
    }
  }

  return { requests, errors };
}
