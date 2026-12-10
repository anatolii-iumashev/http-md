import { executeRequest } from '../../vs-code/src/execute';
import { formatResponse } from '../../vs-code/src/render';
import {
  collectDocumentVariables,
  discoverMarkdownRequests,
  findRequestByIdentity,
} from './discovery';
import type { RequestIdentity } from './discovery';
import type { ExecutionOptions, RequestDiscoveryConfig } from './types';
import { resolveRequest, VariableResolver } from './variables';
import type { LastRun, RunSource } from './state';
import { labelFor, RunSequence } from './state';

export interface RunnerHost {
  /** Reads the note from disk, never a cached copy. */
  readNote(path: string): Promise<string>;
  /** Values of the configured env file. */
  loadEnv(): Promise<Record<string, string>>;
  executionOptions(): ExecutionOptions;
  discoveryConfig(): RequestDiscoveryConfig;
  /** Shows the run (response or error) in the sidebar view. */
  showRun(run: LastRun): Promise<void> | void;
  notifyError(message: string): void;
}

/**
 * The single send pipeline used by block buttons, the cursor command and
 * Repeat: read the note → find the request → build variables → execute →
 * format. Only the newest started run may replace the shown state.
 */
export class RequestRunner {
  private readonly sequence = new RunSequence();
  private last?: LastRun;

  constructor(private readonly host: RunnerHost) {}

  get lastRun(): LastRun | undefined {
    return this.last;
  }

  async send(source: RunSource): Promise<LastRun | undefined> {
    const runId = this.sequence.begin();

    let noteText: string;
    try {
      noteText = await this.host.readNote(source.path);
    } catch (error) {
      if (this.sequence.isCurrent(runId)) {
        this.fail(source, messageOf(error));
      }
      return undefined;
    }

    const located = discoverMarkdownRequests(noteText, this.host.discoveryConfig());
    const target = findRequestByIdentity(located, identityOf(source));
    if (!target) {
      if (this.sequence.isCurrent(runId)) {
        const reason =
          located.errors[0] ??
          'the request is no longer in this note (it was removed or changed beyond recognition)';
        this.fail(source, `http-md: ${reason}`);
      }
      return undefined;
    }

    const resolver = new VariableResolver(collectDocumentVariables(noteText), {
      loadDotenv: () => this.host.loadEnv(),
    });

    try {
      const request = await resolveRequest(target.request, resolver);
      // The shared executors read only these fields; VS Code's Config is a superset.
      const options = this.host.executionOptions() as unknown as Parameters<
        typeof executeRequest
      >[1];
      const data = await executeRequest(request, options);
      if (!this.sequence.isCurrent(runId)) {
        return undefined;
      }

      const label = labelFor(request);
      const run: LastRun = {
        kind: 'response',
        identity: source,
        label,
        formatted: formatResponse(data, label, resolver.secrets),
        data,
        finishedAt: Date.now(),
      };
      this.last = run;
      await this.host.showRun(run);
      return run;
    } catch (error) {
      if (!this.sequence.isCurrent(runId)) {
        return undefined;
      }
      this.fail(source, messageOf(error));
      return undefined;
    }
  }

  async repeat(): Promise<LastRun | undefined> {
    const last = this.last;
    if (!last) {
      return undefined;
    }
    return this.send(last.identity);
  }

  private fail(source: RunSource, message: string): void {
    const run: LastRun = {
      kind: 'error',
      identity: source,
      label: labelFor(source),
      message,
    };
    this.last = run;
    void this.host.showRun(run);
    this.host.notifyError(message);
  }
}

function identityOf(source: RunSource): RequestIdentity {
  return {
    startLine: source.startLine,
    method: source.method,
    url: source.url,
    name: source.name,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
