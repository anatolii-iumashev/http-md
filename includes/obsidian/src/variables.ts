import type { ParsedRequest } from '../../vs-code/src/parser/types';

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

export interface VariableResolverOptions {
  /** Values of the vault env file; note variables win over these. */
  loadDotenv?: () => Promise<Record<string, string>>;
  /** Process environment lookup; defaults to `process.env`. */
  readEnv?: (name: string) => string | undefined;
}

/**
 * Substitutes `${env:NAME}`, `${secret:NAME}` and `{{name}}` into request
 * values. Obsidian has no secret storage: `${secret:NAME}` is rejected with
 * a message naming the sources it does support.
 */
export class VariableResolver {
  private readonly secretValues: string[] = [];
  private dotenvPromise?: Promise<Record<string, string>>;

  constructor(
    private readonly documentVariables: Record<string, string> = {},
    private readonly options: VariableResolverOptions = {},
  ) {}

  get secrets(): string[] {
    return this.secretValues;
  }

  async resolve(value: string): Promise<string> {
    if (/\$\{secret:([^}]+)\}/.test(value)) {
      const name = /\$\{secret:([^}]+)\}/.exec(value)?.[1].trim() ?? '';
      throw new Error(
        `secret "${name}" is not available in Obsidian. Use {{${name}}} from .env or a note env block, or \${env:${name}}.`,
      );
    }

    let result = value.replace(/\$\{env:([^}]+)\}/g, (_match, name: string) => {
      const key = name.trim();
      const envValue = this.options.readEnv ? this.options.readEnv(key) : process.env[key];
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
            `variable "{{${name}}}" not found. Declare it in .env or in a note env block.`,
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
      this.dotenvPromise = this.options.loadDotenv ? this.options.loadDotenv() : Promise.resolve({});
    }
    return this.dotenvPromise;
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
