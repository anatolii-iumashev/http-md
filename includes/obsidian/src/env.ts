import { normalizePath } from 'obsidian';
import type { App } from 'obsidian';
import { parseDotenv } from './variables';
import { resolveEnvFilePath } from './vaultPath';

interface EnvFileCache {
  mtime: number;
  vars: Record<string, string>;
}

/**
 * Reads the configured env file from the vault. Hidden dotfiles are read
 * through the adapter API, which the Vault API cannot see.
 */
export class VaultEnv {
  private readonly cache = new Map<string, EnvFileCache>();

  constructor(
    private readonly app: App,
    private readonly configuredPath: () => string,
  ) {}

  async load(): Promise<Record<string, string>> {
    const file = normalizePath(resolveEnvFilePath(this.configuredPath()));
    const adapter = this.app.vault.adapter;

    if (!(await adapter.exists(file))) {
      return {};
    }
    const mtime = (await adapter.stat(file))?.mtime ?? 0;
    const cached = this.cache.get(file);
    if (cached && cached.mtime === mtime) {
      return cached.vars;
    }

    const vars = parseDotenv(await adapter.read(file));
    this.cache.set(file, { mtime, vars });
    return vars;
  }
}
