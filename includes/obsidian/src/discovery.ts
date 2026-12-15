import type { DialectMode, ParsedRequest } from '../../vs-code/src/parser';
import { isShellLabel, parseBlock, scanFences } from '../../vs-code/src/parser';
import type { RequestDiscoveryConfig } from './types';
import { parseDotenv } from './variables';

export interface LocatedRequest {
  request: ParsedRequest;
  /** 0-based line of the request's first line in the note. */
  startLine: number;
  /** 0-based line of the request's last line. */
  endLine: number;
  index: number;
  label?: string;
}

export interface LocatedDocument {
  requests: LocatedRequest[];
  errors: string[];
}

/** Smallest piece of state needed to find a request again after an edit. */
export interface RequestIdentity {
  startLine: number;
  method: string;
  url: string;
  name?: string;
}

export function modeForLabel(label: string, config: RequestDiscoveryConfig): DialectMode {
  if (isShellLabel(label)) {
    return 'shell';
  }
  if (label === 'httpie') {
    return 'httpie';
  }
  if (label === 'rest') {
    return 'rest';
  }
  return config.httpDialect;
}

/** Finds every request in the note's supported fenced blocks. */
export function discoverMarkdownRequests(
  text: string,
  config: RequestDiscoveryConfig,
): LocatedDocument {
  const requests: LocatedRequest[] = [];
  const errors: string[] = [];
  const labels = config.fenceLabels.map((label) => label.toLowerCase());

  for (const block of scanFences(text)) {
    if (!labels.includes(block.label) || block.label === 'env') {
      continue;
    }
    const parsed = parseBlock(block.content, block.startLine, modeForLabel(block.label, config));
    for (const request of parsed.requests) {
      requests.push({
        request,
        startLine: request.startLine,
        endLine: request.endLine,
        index: requests.length,
        label: block.label,
      });
    }
    errors.push(...parsed.errors);
  }

  return { requests, errors };
}

/** The request whose lines contain `line`, or `undefined`. */
export function locateRequestAtLine(
  document: LocatedDocument,
  line: number,
): LocatedRequest | undefined {
  return (
    document.requests.find((item) => item.startLine === line) ??
    document.requests.find((item) => item.startLine <= line && line <= item.endLine)
  );
}

/** `{{name}}` variables from `env` / `dotenv` blocks in the note. */
export function collectDocumentVariables(text: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const block of scanFences(text)) {
    if (block.label === 'env' || block.label === 'dotenv') {
      Object.assign(vars, parseDotenv(block.content));
    }
  }
  return vars;
}

export function identityOf(located: LocatedRequest): RequestIdentity {
  const request = located.request;
  return {
    startLine: located.startLine,
    method: request.method,
    url: request.url,
    name: request.name,
  };
}

/**
 * Finds the request an identity points at in freshly read content.
 *
 * The start line is the primary identity, so an edited request still runs its
 * new text; when lines above it moved, the method, URL and name have to match
 * exactly one request. Anything else is ambiguous and returns `undefined`
 * rather than sending the wrong request.
 */
export function findRequestByIdentity(
  document: LocatedDocument,
  identity: RequestIdentity,
): LocatedRequest | undefined {
  const sameLine = document.requests.find((item) => item.startLine === identity.startLine);
  if (sameLine) {
    return sameLine;
  }

  const candidates = document.requests.filter((item) => {
    const request = item.request;
    return (
      request.method === identity.method &&
      request.url === identity.url &&
      request.name === identity.name
    );
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}
