/** Execution settings the Obsidian host passes to the shared executors. */
export type ExecutionMode = 'native' | 'httpie-cli';

export interface ExecutionOptions {
  executionMode: ExecutionMode;
  timeoutMs: number;
  followRedirects: boolean;
  verifyTls: boolean;
  httpieCliPath: string;
}

/** Which dialect the `http` label uses. */
export type DialectPreference = 'auto' | 'httpie' | 'rest';

export interface RequestDiscoveryConfig {
  fenceLabels: string[];
  httpDialect: DialectPreference;
}
