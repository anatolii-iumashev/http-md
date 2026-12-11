import type { ResponseData } from '../../vs-code/src/render';

/**
 * Semantic classes for the HTTP structure of a formatted response. They map
 * to standard Prism token classes so Obsidian's light and dark themes colour
 * the response without a custom palette.
 */
export type HighlightKind =
  | 'plain'
  | 'request-method'
  | 'request-url'
  | 'request-name'
  | 'redirect-arrow'
  | 'redirect-status'
  | 'redirect-location'
  | 'status-version'
  | 'status-code'
  | 'status-reason'
  | 'header-name'
  | 'header-punct'
  | 'header-value'
  | 'meta'
  | 'body';

export interface HighlightSegment {
  kind: HighlightKind;
  text: string;
}

/** Body grammars Obsidian's bundled Prism can tokenize. */
export type BodyLanguage = 'json' | 'markup' | 'css' | 'javascript' | 'plain';

export interface HighlightModel {
  /** Concatenating every `text` yields the input `formatted` exactly. */
  segments: HighlightSegment[];
  bodyLanguage: BodyLanguage;
  /** True when the body stayed plain because it exceeds the tokenize limit. */
  bodyOversized: boolean;
}

/** The part of the lazily loaded Prism object the DOM renderer uses. */
export interface PrismToken {
  type: string;
  content: string | PrismToken | Array<string | PrismToken>;
  alias?: string | string[];
}

export interface PrismLike {
  languages: Record<string, unknown>;
  tokenize(text: string, grammar: unknown): string | PrismToken | Array<string | PrismToken>;
}

/** Bodies longer than this are never handed to Prism, so the view stays responsive. */
export const BODY_TOKENIZE_LIMIT = 200_000;

interface ParsedOutput {
  segments: HighlightSegment[];
  bodyText: string;
  /** Content type seen in raw HTTPie headers, when it has one. */
  contentType?: string;
  /** Raw output with no recognisable HTTP structure: keep everything as text. */
  plainOnly?: boolean;
}

const STATUS_LINE = /^(HTTP\/[\d.]+)( +)(\d{3})(.*)$/;
const HEADER_LINE = /^([^:]+)(:)( )(.*)$/;
const REQUEST_LINE = /^([A-Z]+)( +)(\S+)(?: · (.*))?$/;

/**
 * Builds the highlight model for a formatted response. Native output uses the
 * known layout of `formatResponse()` to find the body; raw HTTPie CLI output
 * is scanned for its own status and header lines. Unknown input stays plain.
 */
export function buildResponseHighlight(formatted: string, data: ResponseData): HighlightModel {
  const parsed =
    data.rawOutput !== undefined
      ? parseRawOutput(formatted)
      : parseNativeOutput(formatted);
  return finish(parsed, data);
}

function finish(parsed: ParsedOutput, data: ResponseData): HighlightModel {
  const contentType = parsed.contentType ?? headerValue(data.headers, 'content-type');
  const bodyOversized = parsed.bodyText.length > BODY_TOKENIZE_LIMIT;
  const bodyLanguage =
    parsed.plainOnly || bodyOversized
      ? 'plain'
      : bodyLanguageFor(contentType, parsed.bodyText, data.isBinary);
  return { segments: parsed.segments, bodyLanguage, bodyOversized };
}

function headerValue(headers: ResponseData['headers'], name: string): string {
  return headers.find((header) => header.name.toLowerCase() === name)?.value.toLowerCase() ?? '';
}

function bodyLanguageFor(contentType: string, body: string, isBinary: boolean): BodyLanguage {
  if (isBinary) {
    return 'plain';
  }
  const trimmed = body.trim();
  const looksJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  if (contentType.includes('json')) {
    return 'json';
  }
  if (contentType.includes('html') || contentType.includes('xml') || contentType.includes('svg')) {
    return 'markup';
  }
  if (contentType.includes('css')) {
    return 'css';
  }
  if (contentType.includes('javascript') || contentType.includes('ecmascript')) {
    return 'javascript';
  }
  if (contentType === '') {
    if (looksJson) {
      return 'json';
    }
    if (trimmed.startsWith('<')) {
      return 'markup';
    }
  }
  return 'plain';
}

// --- native output ---------------------------------------------------------

function parseNativeOutput(formatted: string): ParsedOutput {
  const lines = formatted.split('\n');
  if (lines.length < 4) {
    return plainOutput(formatted);
  }

  const partsFor: HighlightSegment[][] = [];
  let index = 0;

  partsFor.push(requestParts(lines[index]));
  index += 1;

  while (index < lines.length && lines[index].startsWith('→')) {
    partsFor.push(redirectParts(lines[index]));
    index += 1;
  }

  if (index >= lines.length || !STATUS_LINE.test(lines[index])) {
    return plainOutput(formatted);
  }
  partsFor.push(statusParts(lines[index]));
  index += 1;

  while (index < lines.length && lines[index] !== '' && HEADER_LINE.test(lines[index])) {
    partsFor.push(headerParts(lines[index]));
    index += 1;
  }

  if (index >= lines.length || lines[index] !== '') {
    return plainOutput(formatted);
  }
  // The blank line between the headers and the body.
  partsFor.push([{ kind: 'plain', text: '' }]);
  index += 1;

  const bodyStart = index;
  const metaIndex = lines.length - 1;
  if (metaIndex <= bodyStart || !lines[metaIndex].startsWith('— ') || lines[metaIndex - 1] !== '') {
    return plainOutput(formatted);
  }

  const bodyText = lines.slice(bodyStart, metaIndex - 1).join('\n');
  const segments: HighlightSegment[] = [];
  for (let line = 0; line < bodyStart; line += 1) {
    pushLine(segments, partsFor[line], true);
  }
  segments.push({ kind: 'body', text: bodyText });
  segments.push({ kind: 'plain', text: '\n\n' });
  segments.push({ kind: 'meta', text: lines[metaIndex] });

  return { segments, bodyText };
}

function requestParts(line: string): HighlightSegment[] {
  const match = REQUEST_LINE.exec(line);
  if (!match) {
    return [{ kind: 'plain', text: line }];
  }
  const parts: HighlightSegment[] = [
    { kind: 'request-method', text: match[1] },
    { kind: 'plain', text: match[2] },
    { kind: 'request-url', text: match[3] },
  ];
  if (match[4] !== undefined) {
    parts.push({ kind: 'plain', text: ' · ' });
    parts.push({ kind: 'request-name', text: match[4] });
  }
  return parts;
}

function redirectParts(line: string): HighlightSegment[] {
  const withStatus = /^(→)( +)(\d{3})( +)(.*)$/.exec(line);
  if (withStatus) {
    return [
      { kind: 'redirect-arrow', text: withStatus[1] },
      { kind: 'plain', text: withStatus[2] },
      { kind: 'redirect-status', text: withStatus[3] },
      { kind: 'plain', text: withStatus[4] },
      { kind: 'redirect-location', text: withStatus[5] },
    ];
  }
  const finalUrl = /^(→)( +)(.*)$/.exec(line);
  if (finalUrl) {
    return [
      { kind: 'redirect-arrow', text: finalUrl[1] },
      { kind: 'plain', text: finalUrl[2] },
      { kind: 'redirect-location', text: finalUrl[3] },
    ];
  }
  return [{ kind: 'plain', text: line }];
}

function statusParts(line: string): HighlightSegment[] {
  const match = STATUS_LINE.exec(line);
  if (!match) {
    return [{ kind: 'plain', text: line }];
  }
  const parts: HighlightSegment[] = [
    { kind: 'status-version', text: match[1] },
    { kind: 'plain', text: match[2] },
    { kind: 'status-code', text: match[3] },
  ];
  if (match[4] !== '') {
    const rest = /^( +)(.*)$/.exec(match[4]);
    if (rest) {
      parts.push({ kind: 'plain', text: rest[1] });
      if (rest[2] !== '') {
        parts.push({ kind: 'status-reason', text: rest[2] });
      }
    }
  }
  return parts;
}

function headerParts(line: string): HighlightSegment[] {
  const match = HEADER_LINE.exec(line);
  if (!match) {
    return [{ kind: 'plain', text: line }];
  }
  return [
    { kind: 'header-name', text: match[1] },
    { kind: 'header-punct', text: match[2] },
    { kind: 'plain', text: match[3] },
    { kind: 'header-value', text: match[4] },
  ];
}

// --- raw HTTPie CLI output -------------------------------------------------

function parseRawOutput(formatted: string): ParsedOutput {
  const lines = formatted.split('\n');
  const segments: HighlightSegment[] = [];
  const bodyLines: string[] = [];
  let contentType: string | undefined;
  let recognized = false;
  let mode: 'header' | 'body' = 'body';

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const hasNewline = index < lines.length - 1;

    if (STATUS_LINE.test(line)) {
      recognized = true;
      mode = 'header';
      pushLine(segments, statusParts(line), hasNewline);
      continue;
    }

    if (mode === 'header') {
      if (line === '') {
        mode = 'body';
        pushLine(segments, [{ kind: 'plain', text: '' }], hasNewline);
        continue;
      }
      const header = HEADER_LINE.exec(line);
      if (header) {
        if (contentType === undefined && header[1].toLowerCase() === 'content-type') {
          contentType = header[4].trim().toLowerCase();
        }
        pushLine(segments, headerParts(line), hasNewline);
        continue;
      }
      mode = 'body';
    }

    bodyLines.push(line);
    pushLine(segments, [{ kind: 'body', text: line }], hasNewline);
  }

  return {
    segments: mergeBodySegments(segments),
    bodyText: bodyLines.join('\n'),
    contentType,
    plainOnly: !recognized,
  };
}

function mergeBodySegments(segments: HighlightSegment[]): HighlightSegment[] {
  const merged: HighlightSegment[] = [];
  for (const segment of segments) {
    const previous = merged[merged.length - 1];
    if (segment.kind === 'body' && previous?.kind === 'body') {
      previous.text += segment.text;
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

// --- helpers ---------------------------------------------------------------

function plainOutput(formatted: string): ParsedOutput {
  return { segments: [{ kind: 'plain', text: formatted }], bodyText: formatted };
}

function pushLine(segments: HighlightSegment[], parts: HighlightSegment[], newline: boolean): void {
  if (parts.length === 0) {
    if (newline) {
      segments.push({ kind: 'plain', text: '\n' });
    }
    return;
  }
  const last = parts[parts.length - 1];
  segments.push(...parts.slice(0, -1));
  segments.push({ kind: last.kind, text: newline ? `${last.text}\n` : last.text });
}
