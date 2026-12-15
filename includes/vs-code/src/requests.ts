import * as path from 'node:path';
import * as vscode from 'vscode';
import { Config } from './config';
import { DialectMode, isShellLabel, ParsedRequest, parseBlock, scanFences } from './parser';
import { parseDotenv } from './variables';

export interface LocatedRequest {
  request: ParsedRequest;
  startLine: number;
  endLine: number;
  index: number;
}

export interface LocatedDocument {
  requests: LocatedRequest[];
  errors: string[];
}

export const HTTP_FILE_EXTENSIONS = ['.http', '.rest', '.httpie'] as const;

const cache = new WeakMap<
  vscode.TextDocument,
  { version: number; configKey: string; result: LocatedDocument }
>();

function configKey(config: Config): string {
  return `${config.fenceLabels.join(',')}|${config.httpDialect}`;
}

function isMarkdown(document: vscode.TextDocument): boolean {
  const ext = path.extname(document.uri.path).toLowerCase();
  return document.languageId === 'markdown' || ext === '.md' || ext === '.markdown' || ext === '.mdx';
}

function modeForLabel(label: string, config: Config): DialectMode {
  if (isShellLabel(label)) {
    return 'shell';
  }
  if (label === 'httpie') {
    return 'httpie';
  }
  if (label === 'rest') {
    return 'rest';
  }
  return config.httpDialect;
}

function collectMarkdown(
  document: vscode.TextDocument,
  config: Config,
): LocatedDocument {
  const requests: LocatedRequest[] = [];
  const errors: string[] = [];
  const labels = config.fenceLabels.map((label) => label.toLowerCase());

  for (const block of scanFences(document.getText())) {
    if (!labels.includes(block.label) || block.label === 'env') {
      continue;
    }
    const parsed = parseBlock(block.content, block.startLine, modeForLabel(block.label, config));
    for (const request of parsed.requests) {
      requests.push({
        request,
        startLine: request.startLine,
        endLine: request.endLine,
        index: requests.length,
      });
    }
    errors.push(...parsed.errors);
  }

  return { requests, errors };
}

function collectFile(document: vscode.TextDocument, config: Config): LocatedDocument {
  const ext = path.extname(document.uri.path).toLowerCase();
  let mode: DialectMode;
  if (ext === '.httpie') {
    mode = 'httpie';
  } else if (ext === '.rest') {
    mode = 'rest';
  } else {
    mode = config.httpDialect;
  }

  const parsed = parseBlock(document.getText(), 0, mode);
  return {
    requests: parsed.requests.map((request, index) => ({
      request,
      startLine: request.startLine,
      endLine: request.endLine,
      index,
    })),
    errors: parsed.errors,
  };
}

export function locateRequests(
  document: vscode.TextDocument,
  config: Config,
): LocatedDocument {
  const cached = cache.get(document);
  if (cached && cached.version === document.version && cached.configKey === configKey(config)) {
    return cached.result;
  }
  const result = isMarkdown(document) ? collectMarkdown(document, config) : collectFile(document, config);
  cache.set(document, { version: document.version, configKey: configKey(config), result });
  return result;
}

/** `{{name}}` variables from `env` blocks in the current Markdown document. */
export function collectDocumentVariables(document: vscode.TextDocument): Record<string, string> {
  if (!isMarkdown(document)) {
    return {};
  }
  const vars: Record<string, string> = {};
  for (const block of scanFences(document.getText())) {
    if (block.label === 'env' || block.label === 'dotenv') {
      Object.assign(vars, parseDotenv(block.content));
    }
  }
  return vars;
}
