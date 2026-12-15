import * as vscode from 'vscode';

export type ExecutionMode = 'native' | 'httpie-cli';
export type ResultDisplay = 'ghost' | 'output' | 'editor';

export interface Config {
  executionMode: ExecutionMode;
  showCodeLens: boolean;
  resultDisplay: ResultDisplay;
  timeoutMs: number;
  followRedirects: boolean;
  verifyTls: boolean;
  httpieCliPath: string;
  fenceLabels: string[];
  httpDialect: 'auto' | 'httpie' | 'rest';
  registerHttpieLanguage: boolean;
  registerRestLanguage: boolean;
  envFiles: string[];
  showStatusBar: boolean;
}

export function getConfig(): Config {
  const config = vscode.workspace.getConfiguration('httpMd');
  return {
    executionMode: config.get<ExecutionMode>('executionMode', 'native'),
    showCodeLens: config.get<boolean>('showCodeLens', true),
    resultDisplay: config.get<ResultDisplay>('resultDisplay', 'editor'),
    timeoutMs: config.get<number>('timeoutMs', 30000),
    followRedirects: config.get<boolean>('followRedirects', true),
    verifyTls: config.get<boolean>('verifyTls', true),
    httpieCliPath: config.get<string>('httpieCliPath', 'http'),
    fenceLabels: config.get<string[]>('fenceLabels', [
      'http',
      'rest',
      'httpie',
      'bash',
      'sh',
      'shell',
      'zsh',
    ]),
    httpDialect: config.get<'auto' | 'httpie' | 'rest'>('httpDialect', 'auto'),
    registerHttpieLanguage: config.get<boolean>('registerHttpieLanguage', true),
    registerRestLanguage: config.get<boolean>('registerRestLanguage', true),
    envFiles: config.get<string[]>('envFiles', ['.env.http-md', '.env']),
    showStatusBar: config.get<boolean>('showStatusBar', true),
  };
}
