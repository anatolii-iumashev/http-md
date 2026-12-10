import { tokenize, Token } from './tokenizer';
import {
  BodyKind,
  HeaderPair,
  isHttpMethod,
  ParsedRequest,
  ParseOutput,
  QueryPair,
  stripQuotes,
} from './types';

/** HTTPie flags that take a value as a separate token. */
const VALUE_FLAGS = new Set([
  '-a',
  '--auth',
  '-A',
  '--auth-type',
  '--timeout',
  '--session',
  '--session-read-only',
  '-o',
  '--output',
  '--proxy',
  '--verify',
  '--cert',
  '--cert-key',
  '--max-redirects',
  '--style',
  '--pretty',
  '--print',
  '-p',
  '--boundary',
  '--download',
  '--download-dir',
]);

/** Known boolean flags — accepted and ignored. */
const BOOL_FLAGS = new Set([
  '-j',
  '--json',
  '-f',
  '--form',
  '--follow',
  '-F',
  '-v',
  '--verbose',
  '-h',
  '--headers',
  '-b',
  '--body',
  '--all',
  '--stream',
  '--offline',
  '-c',
  '--continue',
  '--ignore-stdin',
  '--check-status',
  '--debug',
  '--raw',
  '-s',
  '--sorted',
  '--unsorted',
  '--compress',
]);

type ItemKind = 'json' | 'query' | 'data' | 'header' | 'other';

interface ClassifiedItem {
  kind: ItemKind;
  key: string;
  value: string;
}

/** Classifies an item by its first separator: `:=`, `==`, `=`, `:`. */
export function classifyHttpieItem(token: string): ClassifiedItem {
  const ops: Array<{ op: string; kind: ItemKind }> = [
    { op: ':=', kind: 'json' },
    { op: '==', kind: 'query' },
    { op: '=', kind: 'data' },
    { op: ':', kind: 'header' },
  ];
  let best: { index: number; op: string; kind: ItemKind } | undefined;
  for (const candidate of ops) {
    const index = token.indexOf(candidate.op);
    if (index <= 0) {
      continue;
    }
    if (
      !best ||
      index < best.index ||
      (index === best.index && candidate.op.length > best.op.length)
    ) {
      best = { index, op: candidate.op, kind: candidate.kind };
    }
  }
  if (!best) {
    return { kind: 'other', key: token, value: '' };
  }
  return {
    kind: best.kind,
    key: token.slice(0, best.index),
    value: token.slice(best.index + best.op.length),
  };
}

/** Splits the token stream into separate `http …` commands. */
export function splitHttpieCommands(tokens: Token[]): Token[][] {
  const groups: Token[][] = [];
  let current: Token[] = [];
  for (const token of tokens) {
    const previous = current[current.length - 1];
    const isCommand =
      (token.text === 'http' || token.text === 'httpie') &&
      token.startsLine &&
      (!previous || !previous.continued);
    if (isCommand && current.length > 0) {
      groups.push(current);
      current = [];
    }
    current.push(token);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

function normalizeUrl(raw: string): string {
  const value = stripQuotes(raw);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    return value;
  }
  if (/^:\d+/.test(value)) {
    return 'http://localhost' + value;
  }
  if (value.startsWith('/')) {
    return 'http://localhost' + value;
  }
  if (/^[^/:\s]+:\d{2,5}(?:\/|$)/.test(value)) {
    return 'http://' + value;
  }
  if (/^\{\{/.test(value) || /^\$\{/.test(value)) {
    return value;
  }
  if (!/\s/.test(value) && value.includes('.')) {
    return 'http://' + value;
  }
  throw new Error(`could not parse URL: "${value}"`);
}

function hasHeader(headers: HeaderPair[], name: string): boolean {
  return headers.some((header) => header.name.toLowerCase() === name.toLowerCase());
}

function parseCommand(tokens: Token[]): ParsedRequest {
  const warnings: string[] = [];
  const headers: HeaderPair[] = [];
  const query: QueryPair[] = [];
  const data: Array<[string, string]> = [];
  const jsonPairs: Array<[string, unknown]> = [];

  let auth: string | undefined;
  let authType: string | undefined;
  let jsonMode = false;
  let formMode = false;

  const items: string[] = [];
  const rest = tokens.slice(1);

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    const text = token.text;

    if (!text.startsWith('-') || text === '-') {
      items.push(text);
      continue;
    }

    const eqIndex = text.startsWith('--') ? text.indexOf('=') : -1;
    const name = eqIndex > 0 ? text.slice(0, eqIndex) : text;
    const inlineValue = eqIndex > 0 ? text.slice(eqIndex + 1) : undefined;
    const takeValue = (): string | undefined => inlineValue ?? rest[++i]?.text;

    switch (name) {
      case '-j':
      case '--json':
        jsonMode = true;
        break;
      case '-f':
      case '--form':
        formMode = true;
        break;
      case '-a':
      case '--auth':
        auth = stripQuotes(takeValue() ?? '');
        break;
      case '-A':
      case '--auth-type':
        authType = (takeValue() ?? '').toLowerCase();
        break;
      default:
        if (VALUE_FLAGS.has(name)) {
          if (inlineValue === undefined) {
            i += 1;
          }
        } else if (!BOOL_FLAGS.has(name)) {
          warnings.push(`flag ${name} ignored`);
        }
        break;
    }
  }

  if (items.length === 0) {
    throw new Error('no httpie command found: expected `http …`');
  }

  let method = 'GET';
  let urlIndex = 0;
  if (isHttpMethod(items[0])) {
    method = items[0].toUpperCase();
    urlIndex = 1;
  }
  if (urlIndex >= items.length) {
    throw new Error(`line ${tokens[0].line + 1}: URL is missing after the method`);
  }

  const url = normalizeUrl(items[urlIndex]);

  for (const item of items.slice(urlIndex + 1)) {
    const classified = classifyHttpieItem(item);
    const key = stripQuotes(classified.key);
    const value = stripQuotes(classified.value);
    switch (classified.kind) {
      case 'json': {
        try {
          jsonPairs.push([key, JSON.parse(value)]);
        } catch {
          warnings.push(`value "${key}:=" is not JSON, sent as a string`);
          jsonPairs.push([key, value]);
        }
        break;
      }
      case 'query':
        query.push({ name: key, value });
        break;
      case 'data':
        data.push([key, value]);
        break;
      case 'header':
        if (value === '') {
          headers.push({ name: key, value: '' });
        } else if (key) {
          headers.push({ name: key, value });
        }
        break;
      default:
        warnings.push(`extra token "${item}" ignored`);
        break;
    }
  }

  if (auth && !hasHeader(headers, 'authorization')) {
    if (authType === 'bearer') {
      headers.push({ name: 'Authorization', value: `Bearer ${auth}` });
    } else {
      const separator = auth.indexOf(':');
      const user = separator >= 0 ? auth.slice(0, separator) : auth;
      const password = separator >= 0 ? auth.slice(separator + 1) : '';
      headers.push({
        name: 'Authorization',
        value: 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64'),
      });
    }
  }

  let body: string | undefined;
  let bodyKind: BodyKind = 'none';

  if (jsonPairs.length > 0 || (jsonMode && !formMode && data.length > 0)) {
    const payload: Record<string, unknown> = {};
    for (const [key, value] of data) {
      payload[key] = value;
    }
    for (const [key, value] of jsonPairs) {
      payload[key] = value;
    }
    body = JSON.stringify(payload, null, 2);
    bodyKind = 'json';
  } else if (data.length > 0) {
    const params = new URLSearchParams();
    for (const [key, value] of data) {
      params.append(key, value);
    }
    body = params.toString();
    bodyKind = 'form';
  }

  if (body !== undefined && !hasHeader(headers, 'content-type')) {
    headers.push({
      name: 'Content-Type',
      value:
        bodyKind === 'json'
          ? 'application/json'
          : 'application/x-www-form-urlencoded; charset=utf-8',
    });
  }

  const lastToken = tokens[tokens.length - 1];

  return {
    dialect: 'httpie',
    method,
    url,
    headers,
    query,
    body,
    bodyKind,
    startLine: tokens[0].line,
    endLine: lastToken.line,
    httpieTokens: tokens.map((token) => token.text),
    warnings,
  };
}

export function parseHttpie(source: string, firstLine = 0): ParseOutput {
  const tokens = tokenize(source, firstLine);
  const groups = splitHttpieCommands(tokens);
  const requests: ParsedRequest[] = [];
  const errors: string[] = [];

  if (groups.length === 0 && source.trim() !== '') {
    errors.push(`line ${firstLine + 1}: no httpie command found (expected \`http …\`)`);
    return { requests, errors };
  }

  for (const group of groups) {
    if (group[0].text !== 'http' && group[0].text !== 'httpie') {
      errors.push(`line ${group[0].line + 1}: a request must start with \`http\``);
      continue;
    }
    try {
      requests.push(parseCommand(group));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`line ${group[0].line + 1}: ${message}`);
    }
  }

  return { requests, errors };
}
