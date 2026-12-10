import * as http from 'node:http';
import * as https from 'node:https';
import * as zlib from 'node:zlib';
import { HeaderPair, ParsedRequest } from '../parser/types';
import type { Config } from '../config';
import type { ResponseData } from '../render';

interface RawResponse {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: HeaderPair[];
  body: Buffer;
  location?: string;
  contentType?: string;
  encoding?: string;
}

function normalizeUrl(raw: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
}

function headersToRecord(headers: HeaderPair[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (name === 'content-length' || name === 'host' || name === 'connection') {
      continue;
    }
    record[header.name] = header.value;
  }
  if (!Object.keys(record).some((name) => name.toLowerCase() === 'user-agent')) {
    record['User-Agent'] = 'http-md/0.1.0';
  }
  return record;
}

function decompress(buffer: Buffer, encoding: string | undefined): Buffer {
  const value = (encoding ?? '').toLowerCase().trim();
  try {
    switch (value) {
      case 'gzip':
      case 'x-gzip':
        return zlib.gunzipSync(buffer);
      case 'deflate':
        return zlib.inflateSync(buffer);
      case 'br':
        return zlib.brotliDecompressSync(buffer);
      default:
        return buffer;
    }
  } catch {
    return buffer;
  }
}

function isTextual(contentType: string, body: Buffer): boolean {
  const type = contentType.toLowerCase();
  if (
    type.startsWith('text/') ||
    type.includes('json') ||
    type.includes('xml') ||
    type.includes('javascript') ||
    type.includes('x-www-form-urlencoded') ||
    type.includes('graphql')
  ) {
    return true;
  }
  if (type === '') {
    return !body.includes(0);
  }
  return false;
}

function requestOnce(
  url: URL,
  method: string,
  body: string | undefined,
  headers: Record<string, string>,
  options: Config,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const agent = isHttps && !options.verifyTls
      ? new https.Agent({ rejectUnauthorized: false, keepAlive: false })
      : undefined;

    const request = (isHttps ? https : http).request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        agent,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        response.on('error', reject);
        response.on('end', () => {
          const raw = Buffer.concat(chunks);
          const responseHeaders: HeaderPair[] = [];
          for (const [name, value] of Object.entries(response.headers)) {
            if (value === undefined) {
              continue;
            }
            responseHeaders.push({
              name,
              value: Array.isArray(value) ? value.join(', ') : String(value),
            });
          }
          const headerValue = (name: string): string | undefined =>
            responseHeaders.find((header) => header.name.toLowerCase() === name)?.value;
          resolve({
            status: response.statusCode ?? 0,
            statusText: response.statusMessage ?? '',
            httpVersion: `HTTP/${response.httpVersion}`,
            headers: responseHeaders,
            body: decompress(raw, headerValue('content-encoding')),
            location: headerValue('location'),
            contentType: headerValue('content-type'),
            encoding: headerValue('content-encoding'),
          });
        });
      },
    );

    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new Error(`timeout after ${options.timeoutMs} ms`));
    });
    request.on('error', reject);

    if (body !== undefined && method !== 'HEAD') {
      request.write(body, 'utf8');
    }
    request.end();
  });
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export async function executeNative(
  request: ParsedRequest,
  config: Config,
): Promise<ResponseData> {
  const started = Date.now();

  let url = new URL(normalizeUrl(request.url));
  for (const query of request.query) {
    url.searchParams.append(query.name, query.value);
  }

  let method = request.method;
  let body = request.body;
  const headers = headersToRecord(request.headers);
  const redirects: Array<{ status: number; location: string }> = [];

  for (let hop = 0; hop < 10; hop += 1) {
    const raw = await requestOnce(url, method, body, headers, config);

    if (config.followRedirects && isRedirect(raw.status) && raw.location) {
      redirects.push({ status: raw.status, location: raw.location });
      const nextUrl = new URL(raw.location, url);
      // Do not carry credentials over to another origin.
      if (nextUrl.origin !== url.origin) {
        for (const name of Object.keys(headers)) {
          if (/^(authorization|cookie|proxy-authorization)$/i.test(name)) {
            delete headers[name];
          }
        }
      }
      url = nextUrl;
      if (
        raw.status === 303 ||
        ((raw.status === 301 || raw.status === 302) && method !== 'GET' && method !== 'HEAD')
      ) {
        method = method === 'HEAD' ? 'HEAD' : 'GET';
        body = undefined;
        delete headers['Content-Type'];
        delete headers['content-type'];
        delete headers['Content-Length'];
        delete headers['content-length'];
      }
      continue;
    }

    const contentType = raw.contentType ?? '';
    const textual = isTextual(contentType, raw.body);
    const text = textual
      ? raw.body.toString('utf8')
      : `<binary response: ${humanBytes(raw.body.length)}${contentType ? ', ' + contentType : ''}>`;

    return {
      status: raw.status,
      statusText: raw.statusText,
      httpVersion: raw.httpVersion,
      headers: raw.headers,
      text,
      isBinary: !textual,
      timeMs: Date.now() - started,
      size: raw.body.length,
      redirects,
      finalUrl: url.toString(),
      transport: 'native',
    };
  }

  throw new Error('too many redirects (more than 10)');
}

function humanBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
