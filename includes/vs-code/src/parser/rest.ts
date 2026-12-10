import { BodyKind, HeaderPair, isHttpMethod, ParsedRequest, ParseOutput } from './types';

export interface BlockRange {
  start: number;
  end: number;
}

/** Splits lines into blocks at the `###` separator. */
export function splitRestBlocks(lines: string[]): BlockRange[] {
  const blocks: BlockRange[] = [];
  let start = 0;
  for (let i = 0; i <= lines.length; i += 1) {
    const isSeparator = i < lines.length && /^\s*###/.test(lines[i]);
    if (i === lines.length || isSeparator) {
      if (i > start) {
        blocks.push({ start, end: i - 1 });
      }
      start = i + 1;
    }
  }
  return blocks;
}

const HEADER_RE = /^\s*([A-Za-z][\w-]*)\s*:\s*(.*)$/;
const NAME_RE = /^\s*(?:#|\/\/)\s*@name\s+(.+?)\s*$/;

function bodyKindFor(contentType: string | undefined, body: string): BodyKind {
  if (body.trim() === '') {
    return 'none';
  }
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('json')) {
    return 'json';
  }
  if (type.includes('x-www-form-urlencoded')) {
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

function parseBlock(lines: string[], block: BlockRange): ParsedRequest {
  let i = block.start;
  let name: string | undefined;

  // Skip blank lines and comments, picking up `# @name` along the way.
  while (i <= block.end) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    if (/^\s*(#|\/\/)/.test(line)) {
      const nameMatch = NAME_RE.exec(line);
      if (nameMatch) {
        name = nameMatch[1];
      }
      i += 1;
      continue;
    }
    break;
  }

  if (i > block.end) {
    throw new Error(`line ${block.start + 1}: empty request block`);
  }

  const requestLine = lines[i].trim();
  let method = 'GET';
  let url: string;

  const withMethod = /^([A-Za-z]+)\s+(\S+)\s*$/.exec(requestLine);
  if (withMethod && isHttpMethod(withMethod[1])) {
    method = withMethod[1].toUpperCase();
    url = withMethod[2];
    i += 1;
  } else {
    const bareUrl = /^(\S+)\s*$/.exec(requestLine);
    if (!bareUrl || /^\s*[A-Za-z][\w-]*\s*:/.test(requestLine)) {
      throw new Error(`line ${i + 1}: expected a request line "METHOD URL"`);
    }
    url = bareUrl[1];
    i += 1;
  }

  const headers: HeaderPair[] = [];
  while (i <= block.end) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      break;
    }
    if (/^\s*(#|\/\/)/.test(line)) {
      i += 1;
      continue;
    }
    const headerMatch = HEADER_RE.exec(line);
    if (!headerMatch) {
      break;
    }
    headers.push({ name: headerMatch[1], value: headerMatch[2].trim() });
    i += 1;
  }

  const bodyLines = lines.slice(i, block.end + 1);
  const bodyText = bodyLines.join('\n').replace(/\s+$/, '');
  const contentType = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value;
  const body = bodyText.trim() === '' ? undefined : bodyText;

  let endLine = block.end;
  while (endLine > block.start && lines[endLine].trim() === '') {
    endLine -= 1;
  }

  return {
    dialect: 'rest',
    method,
    url,
    headers,
    query: [],
    body,
    bodyKind: bodyKindFor(contentType, bodyText),
    name,
    startLine: block.start,
    endLine,
    warnings: [],
  };
}

export function parseRest(source: string, firstLine = 0): ParseOutput {
  const lines = source.split(/\r?\n/);
  const requests: ParsedRequest[] = [];
  const errors: string[] = [];

  for (const block of splitRestBlocks(lines)) {
    try {
      const request = parseBlock(lines, block);
      request.startLine += firstLine;
      request.endLine += firstLine;
      requests.push(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = /^line (\d+):/.exec(message);
      errors.push(
        line ? message.replace(/^line \d+:/, `line ${Number(line[1]) + firstLine}:`) : message,
      );
    }
  }

  return { requests, errors };
}
