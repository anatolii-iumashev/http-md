import { HeaderPair } from './parser/types';

export interface ResponseData {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: HeaderPair[];
  text: string;
  isBinary: boolean;
  timeMs: number;
  size: number;
  redirects: Array<{ status: number; location: string }>;
  finalUrl: string;
  transport: 'native' | 'httpie-cli';
  /** Ready-made HTTPie CLI output — shown as is. */
  rawOutput?: string;
}

const MAX_RENDER_CHARS = 1_500_000;

export function humanSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function maskSecrets(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      result = result.split(secret).join('***');
    }
  }
  return result;
}

function contentTypeOf(data: ResponseData): string {
  return data.headers
    .find((header) => header.name.toLowerCase() === 'content-type')
    ?.value.toLowerCase() ?? '';
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

function prettyBody(data: ResponseData): string {
  const contentType = contentTypeOf(data);
  const trimmed = data.text.trim();
  const looksJson = looksLikeJson(data.text);
  if (!data.isBinary && (contentType.includes('json') || (looksJson && contentType === ''))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return data.text;
    }
  }
  return data.text;
}

export function formatResponse(data: ResponseData, requestLabel: string, secrets: string[]): string {
  if (data.rawOutput !== undefined) {
    return maskSecrets(data.rawOutput, secrets);
  }

  const lines: string[] = [];
  lines.push(`${requestLabel}`);

  if (data.redirects.length > 0) {
    for (const redirect of data.redirects) {
      lines.push(`→ ${redirect.status} ${redirect.location}`);
    }
    lines.push(`→ ${data.finalUrl}`);
  }

  const version = data.httpVersion || 'HTTP/1.1';
  lines.push(`${version} ${data.status} ${data.statusText}`.trimEnd());
  for (const header of data.headers) {
    lines.push(`${header.name}: ${header.value}`);
  }
  lines.push('');

  let body = prettyBody(data);
  if (body.length > MAX_RENDER_CHARS) {
    body = body.slice(0, MAX_RENDER_CHARS) + `\n… response truncated (${humanSize(data.size)})`;
  }
  lines.push(body);

  const meta: string[] = [`${Math.round(data.timeMs)} ms`, humanSize(data.size)];
  if (data.redirects.length > 0) {
    meta.push(`redirects: ${data.redirects.length}`);
  }
  if (data.transport === 'httpie-cli') {
    meta.push('httpie-cli');
  }
  lines.push('');
  lines.push(`— ${meta.join(' · ')}`);

  return maskSecrets(lines.join('\n'), secrets);
}

export type Severity = 'ok' | 'error' | 'info';

/** File extension for a saved response, taken from the content type (body sniffed last). */
export function responseExtension(data: ResponseData): string {
  if (data.rawOutput !== undefined) {
    return 'txt';
  }
  const contentType = contentTypeOf(data);
  if (contentType.includes('json') || (contentType === '' && looksLikeJson(data.text))) {
    return 'json';
  }
  if (contentType.includes('html')) {
    return 'html';
  }
  if (contentType.includes('xml')) {
    return 'xml';
  }
  if (contentType.includes('css')) {
    return 'css';
  }
  if (contentType.includes('javascript') || contentType.includes('ecmascript')) {
    return 'js';
  }
  if (contentType.includes('csv')) {
    return 'csv';
  }
  return 'txt';
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

/** Default name offered by "Save response": sortable timestamp plus the body type. */
export function suggestedResponseFileName(data: ResponseData, at = new Date()): string {
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `response-${date}-${time}.${responseExtension(data)}`;
}

export function ghostSummary(data: ResponseData): { text: string; severity: Severity } {
  const severity: Severity =
    data.status >= 400 ? 'error' : data.status >= 300 ? 'info' : 'ok';
  const parts = [
    `${data.status}${data.statusText ? ' ' + data.statusText : ''}`,
    `${Math.round(data.timeMs)} ms`,
    humanSize(data.size),
  ];
  return { text: `▸ ${parts.join(' · ')}`, severity };
}
