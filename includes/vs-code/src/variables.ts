import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { getConfig } from './config';
import { ParsedRequest } from './parser/types';

interface EnvFileCache {
  mtimeMs: number;
  vars: Record<string, string>;
}

const envFileCache = new Map<string, EnvFileCache>();

const SENSITIVE_NAME = /(token|secret|passw|api[-_]?key|auth|cookie|session)/i;

/** Parses dotenv-like text (`KEY=VALUE`, quotes, `export`). */
export function parseDotenv(text: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const match = /^(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/.exec(line);
    if (!match) {
      continue;
    }
    let value = match[2].trim();
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) {
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    }
    vars[match[1]] = value;
  }
  return vars;
}

async function readEnvFile(file: string): Promise<Record<string, string>> {
  try {
    const stat = await fs.stat(file);
    const cached = envFileCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.vars;
    }
    const text = await fs.readFile(file, 'utf8');
    const vars = parseDotenv(text);
    envFileCache.set(file, { mtimeMs: stat.mtimeMs, vars });
    return vars;
  } catch {
    return {};
  }
}

async function replaceAsync(
  source: string,
  regex: RegExp,
  replacer: (match: string, group: string) => Promise<string>,
): Promise<string> {
  const tasks: Array<Promise<string>> = [];
  source.replace(regex, (match: string, group: string) => {
    tasks.push(replacer(match, group));
    return match;
  });
  const values = await Promise.all(tasks);
  let index = 0;
  return source.replace(regex, () => values[index++] ?? '');
}

/**
 * Substitutes variables into request values:
 * `${env:NAME}`, `${secret:NAME}`, `{{name}}`.
 */
export class VariableResolver {
  private readonly secretValues: string[] = [];
  private dotenvPromise?: Promise<Record<string, string>>;

  constructor(
    private readonly uri: vscode.Uri | undefined,
    private readonly documentVariables: Record<string, string> = {},
    private readonly secretStorage?: vscode.SecretStorage,
  ) {}

  get secrets(): string[] {
    return this.secretValues;
  }

  async resolve(value: string): Promise<string> {
    let result = await replaceAsync(value, /\$\{secret:([^}]+)\}/g, async (_match, name) => {
      const key = name.trim();
      const secret = await this.secretStorage?.get(key);
      if (secret === undefined) {
        throw new Error(`secret "${key}" not found in SecretStorage`);
      }
      this.secretValues.push(secret);
      return secret;
    });

    result = result.replace(/\$\{env:([^}]+)\}/g, (_match, name: string) => {
      const key = name.trim();
      const envValue = process.env[key];
      if (envValue === undefined) {
        throw new Error(`environment variable "${key}" is not set`);
      }
      return envValue;
    });

    if (result.includes('{{')) {
      const vars = { ...(await this.dotenv()), ...this.documentVariables };
      result = result.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_match, name: string) => {
        if (!(name in vars)) {
          throw new Error(
            `variable "{{${name}}}" not found. Declare it in .env.http-md or in a Markdown env block.`,
          );
        }
        const replacement = vars[name];
        if (SENSITIVE_NAME.test(name) && replacement.length >= 6) {
          this.secretValues.push(replacement);
        }
        return replacement;
      });
    }

    return result;
  }

  private dotenv(): Promise<Record<string, string>> {
    if (!this.dotenvPromise) {
      this.dotenvPromise = this.loadDotenv();
    }
    return this.dotenvPromise;
  }

  private async loadDotenv(): Promise<Record<string, string>> {
    const folder = this.uri ? vscode.workspace.getWorkspaceFolder(this.uri) : undefined;
    const root = folder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) {
      return {};
    }
    const vars: Record<string, string> = {};
    const files = [...getConfig().envFiles].reverse();
    for (const name of files) {
      Object.assign(vars, await readEnvFile(path.join(root, name)));
    }
    return vars;
  }
}

/** Substitutes variables into every request field. */
export async function resolveRequest(
  request: ParsedRequest,
  resolver: VariableResolver,
): Promise<ParsedRequest> {
  const headers = [];
  for (const header of request.headers) {
    headers.push({
      name: await resolver.resolve(header.name),
      value: await resolver.resolve(header.value),
    });
  }

  const query = [];
  for (const param of request.query) {
    query.push({
      name: await resolver.resolve(param.name),
      value: await resolver.resolve(param.value),
    });
  }

  const tokens = request.httpieTokens
    ? await Promise.all(request.httpieTokens.map((token) => resolver.resolve(token)))
    : undefined;

  return {
    ...request,
    url: await resolver.resolve(request.url),
    headers,
    query,
    body: request.body === undefined ? undefined : await resolver.resolve(request.body),
    httpieTokens: tokens,
  };
}
