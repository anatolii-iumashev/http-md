/**
 * Vault path rules, kept free of Obsidian imports so they can be unit-tested.
 * Paths are vault-relative, forward-slash separated, without `.` or `..`.
 */

export function isAbsolutePath(value: string): boolean {
  return (
    value.startsWith('/') ||
    value.startsWith('~') ||
    value.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(value)
  );
}

/** Collapses separators, drops `.` segments and trims leading/trailing slashes. */
export function normalizeVaultPath(value: string): string {
  const slashed = value.trim().replace(/\\/g, '/');
  return slashed
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/');
}

export class VaultPathError extends Error {}

/** Normalizes a user-supplied path, rejecting anything outside the vault. */
export function assertVaultPath(value: string, what = 'Path'): string {
  const trimmed = value.trim().replace(/\\/g, '/');
  if (trimmed === '') {
    throw new VaultPathError(`${what} is empty.`);
  }
  if (isAbsolutePath(trimmed)) {
    throw new VaultPathError(`${what} must be relative to the vault, not absolute: ${value.trim()}`);
  }
  const segments = trimmed.split('/').filter((part) => part !== '' && part !== '.');
  if (segments.some((part) => part === '..')) {
    throw new VaultPathError(`${what} must stay inside the vault (no ".."): ${value.trim()}`);
  }
  const normalized = segments.join('/');
  if (normalized === '') {
    throw new VaultPathError(`${what} is empty.`);
  }
  return normalized;
}

/** The env file: an empty setting means `.env` in the vault root. */
export function resolveEnvFilePath(configured: string): string {
  return configured.trim() === '' ? '.env' : assertVaultPath(configured, 'Env file path');
}

/** Default location offered by "Save response". */
export function responseSavePath(fileName: string): string {
  const name = fileName.trim();
  if (name === '' || name === '.' || name === '..' || /[\\/]/.test(name)) {
    throw new VaultPathError(`Response file name is invalid: ${fileName}`);
  }
  return assertVaultPath(`http-md-responses/${name}`, 'Response path');
}

export function parentFolderOf(vaultPath: string): string {
  const index = vaultPath.lastIndexOf('/');
  return index < 0 ? '' : vaultPath.slice(0, index);
}
