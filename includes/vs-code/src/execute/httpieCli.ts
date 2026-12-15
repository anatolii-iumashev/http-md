import { spawn } from 'node:child_process';
import { ParsedRequest } from '../parser/types';
import type { Config } from '../config';
import type { ResponseData } from '../render';

function buildArgs(request: ParsedRequest, config: Config): string[] {
  const args: string[] = [
    '--ignore-stdin',
    '--pretty=none',
    '--print=hb',
    `--timeout=${Math.max(1, Math.round(config.timeoutMs / 1000))}`,
  ];
  if (config.followRedirects) {
    args.push('--follow');
  }
  if (!config.verifyTls) {
    args.push('--verify=no');
  }

  if (request.httpieTokens && request.httpieTokens.length > 0) {
    const tokens =
      request.httpieTokens[0] === 'http' || request.httpieTokens[0] === 'httpie'
        ? request.httpieTokens.slice(1)
        : request.httpieTokens;
    args.push(...tokens);
    // The body was piped into the command (`echo … | http …`), so it is not
    // part of the tokens and every stdin effect is disabled.
    if (request.bodyFromStdin && request.body !== undefined) {
      args.push('--raw', request.body);
    }
    return args;
  }

  if (request.method !== 'GET') {
    args.push(request.method);
  }
  args.push(request.url);
  for (const query of request.query) {
    args.push(`${query.name}==${query.value}`);
  }
  for (const header of request.headers) {
    args.push(`${header.name}:${header.value}`);
  }
  if (request.body !== undefined) {
    args.push('--raw', request.body);
  }
  return args;
}

export async function executeHttpieCli(
  request: ParsedRequest,
  config: Config,
): Promise<ResponseData> {
  const started = Date.now();
  const args = buildArgs(request, config);

  return new Promise((resolve, reject) => {
    const child = spawn(config.httpieCliPath, args, {
      shell: false,
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout after ${config.timeoutMs} ms (httpie-cli)`));
    }, config.timeoutMs + 2000);

    child.stdout.on('data', (chunk: Buffer) => stdout.push(Buffer.from(chunk)));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(Buffer.from(chunk)));

    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT') {
        reject(
          new Error(
            `HTTPie CLI not found at "${config.httpieCliPath}". Install httpie or switch httpMd.executionMode to "native".`,
          ),
        );
        return;
      }
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(stdout).toString('utf8');
      const err = Buffer.concat(stderr).toString('utf8');
      if (!out && (code !== 0 || err)) {
        reject(new Error(err.trim() || `httpie exited with code ${code}`));
        return;
      }

      const statusMatch = /^HTTP\/[\d.]+\s+(\d{3})\s*(.*)$/m.exec(out);
      const status = statusMatch ? Number(statusMatch[1]) : 0;
      const statusText = statusMatch ? statusMatch[2].trim() : '';

      resolve({
        status,
        statusText,
        httpVersion: 'HTTP/1.1',
        headers: [],
        text: out,
        isBinary: false,
        timeMs: Date.now() - started,
        size: Buffer.byteLength(out, 'utf8'),
        redirects: [],
        finalUrl: request.url,
        transport: 'httpie-cli',
        rawOutput: out,
      });
    });
  });
}
