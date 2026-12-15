import type { BodyLanguage, HighlightModel, HighlightSegment } from './highlight';

/** One header line split for display; `raw` is the exact source line. */
export interface HeaderLine {
  name: string;
  value: string;
  raw: string;
  segments: HighlightSegment[];
}

/**
 * A formatted response split into the blocks the sidebar shows. The plain text
 * of every block still comes from the highlight model, so no byte is invented:
 * `raw` header lines, body text and the timing line are the original strings.
 */
export type ResponseLayout =
  | { mode: 'plain'; text: string }
  | {
      mode: 'structured';
      /** Lines before the status that are neither request, redirect nor header. */
      prelude: HighlightSegment[][];
      /** The request line and every redirect line, in order. */
      request: HighlightSegment[][];
      status?: HighlightSegment[];
      headers: HeaderLine[];
      body: { text: string; language: BodyLanguage; oversized: boolean };
      /** The `— 12 ms · 345 B` line; empty when the output has none. */
      meta: string;
    };

export type StructuredLayout = Extract<ResponseLayout, { mode: 'structured' }>;

type LineKind = 'request' | 'redirect' | 'status' | 'header' | 'meta' | 'body' | 'plain';

export function buildResponseLayout(model: HighlightModel): ResponseLayout {
  const firstBody = model.segments.findIndex((segment) => segment.kind === 'body');
  const head = firstBody === -1 ? [] : splitLines(model.segments.slice(0, firstBody));
  const structure = head.map(classify);
  if (!structure.some(isStructure)) {
    return { mode: 'plain', text: segmentsText(model.segments) };
  }

  const prelude: HighlightSegment[][] = [];
  const request: HighlightSegment[][] = [];
  const headers: HeaderLine[] = [];
  let status: HighlightSegment[] | undefined;
  for (let index = 0; index < head.length; index += 1) {
    const line = head[index];
    switch (structure[index]) {
      case 'request':
      case 'redirect':
        request.push(line);
        break;
      case 'status':
        status = line;
        break;
      case 'header':
        headers.push(headerLine(line));
        break;
      default:
        if (line.length > 0) {
          prelude.push(line);
        }
    }
  }

  return {
    mode: 'structured',
    prelude,
    request,
    status,
    headers,
    body: {
      text: segmentsText(model.segments.filter((segment) => segment.kind === 'body')),
      language: model.bodyLanguage,
      oversized: model.bodyOversized,
    },
    meta: segmentsText(model.segments.filter((segment) => segment.kind === 'meta')),
  };
}

/** Joins one line's segments; used by the view for copy actions and titles. */
export function lineText(line: HighlightSegment[]): string {
  return segmentsText(line);
}

/** Joins several lines back with the newlines that separated them. */
export function linesText(lines: HighlightSegment[][]): string {
  return lines.map(lineText).join('\n');
}

function segmentsText(segments: HighlightSegment[]): string {
  return segments.map((segment) => segment.text).join('');
}

/**
 * Splits segments into display lines. A segment ending in `\n` closes its line;
 * a blank line stays an empty entry so body text keeps its own blank lines.
 */
function splitLines(segments: HighlightSegment[]): HighlightSegment[][] {
  const lines: HighlightSegment[][] = [];
  let current: HighlightSegment[] = [];
  for (const segment of segments) {
    const pieces = segment.text.split('\n');
    for (let index = 0; index < pieces.length; index += 1) {
      if (index > 0) {
        lines.push(current);
        current = [];
      }
      if (pieces[index] !== '') {
        current.push({ kind: segment.kind, text: pieces[index] });
      }
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines;
}

function classify(line: HighlightSegment[]): LineKind {
  for (const segment of line) {
    switch (segment.kind) {
      case 'request-method':
        return 'request';
      case 'redirect-arrow':
        return 'redirect';
      case 'status-version':
        return 'status';
      case 'header-name':
        return 'header';
      case 'meta':
        return 'meta';
      case 'body':
        return 'body';
      default:
        break;
    }
  }
  return 'plain';
}

function isStructure(kind: LineKind): boolean {
  return kind === 'request' || kind === 'redirect' || kind === 'status' || kind === 'header';
}

function headerLine(line: HighlightSegment[]): HeaderLine {
  const raw = lineText(line);
  const name = line.find((segment) => segment.kind === 'header-name')?.text ?? '';
  // `headerParts()` always emits `name`, `:` and a space before the value.
  const value = raw.slice(name.length + 2);
  return { name, value, raw, segments: line };
}
