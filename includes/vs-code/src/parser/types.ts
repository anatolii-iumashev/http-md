export type Dialect = 'httpie' | 'rest';

export type BodyKind = 'none' | 'json' | 'form' | 'raw';

export interface HeaderPair {
  name: string;
  value: string;
}

export interface QueryPair {
  name: string;
  value: string;
}

export interface ParsedRequest {
  dialect: Dialect;
  method: string;
  url: string;
  headers: HeaderPair[];
  query: QueryPair[];
  body?: string;
  bodyKind: BodyKind;
  /** Label from `# @name` (REST Client) or `--name` — used for the CodeLens. */
  name?: string;
  /** 0-based number of the request's first line in the source document. */
  startLine: number;
  /** 0-based number of the request's last line. */
  endLine: number;
  /** Raw HTTPie tokens — used in httpie-cli mode. */
  httpieTokens?: string[];
  /** The body was piped into the command (`echo … | http …`) rather than written as items. */
  bodyFromStdin?: boolean;
  warnings: string[];
}

export interface ParseOutput {
  requests: ParsedRequest[];
  errors: string[];
}

export const METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'TRACE',
  'CONNECT',
] as const;

export function isHttpMethod(value: string): boolean {
  return (METHODS as readonly string[]).includes(value.toUpperCase());
}

/** Strips matching quotes "..." / '...' when they wrap the whole value. */
export function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' || first === "'") && first === last) {
      return value.slice(1, -1);
    }
  }
  return value;
}
