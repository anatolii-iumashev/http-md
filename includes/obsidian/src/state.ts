import type { ResponseData } from '../../vs-code/src/render';

/** Where a request came from: the note path plus its position and identity. */
export interface RunSource {
  path: string;
  /** 0-based line of the request's first line in the note. */
  startLine: number;
  method: string;
  url: string;
  name?: string;
}

export interface CompletedRun {
  kind: 'response';
  identity: RunSource;
  label: string;
  formatted: string;
  data: ResponseData;
  finishedAt: number;
}

export interface FailedRun {
  kind: 'error';
  identity: RunSource;
  label: string;
  message: string;
}

export type LastRun = CompletedRun | FailedRun;

/**
 * Monotonic run IDs: only the newest started request may replace the shown
 * response. An older one that finishes later is dropped.
 */
export class RunSequence {
  private current = 0;

  begin(): number {
    this.current += 1;
    return this.current;
  }

  isCurrent(id: number): boolean {
    return id === this.current;
  }
}

export function labelFor(source: { method: string; url: string; name?: string }): string {
  return source.name
    ? `${source.method} ${source.url} · ${source.name}`
    : `${source.method} ${source.url}`;
}
