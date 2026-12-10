import * as vscode from 'vscode';
import { getConfig } from './config';
import { registerCommands } from './commands';
import { Renderer, RESPONSE_LANGUAGE } from './display';
import { RequestLensProvider } from './lenses';

function fileFilters(config: ReturnType<typeof getConfig>): vscode.DocumentFilter[] {
  const filters: vscode.DocumentFilter[] = [{ scheme: 'file', pattern: '**/*.http' }];
  if (config.registerRestLanguage) {
    filters.push({ scheme: 'file', pattern: '**/*.rest' });
  }
  if (config.registerHttpieLanguage) {
    filters.push({ scheme: 'file', pattern: '**/*.httpie' });
  }
  return filters;
}

export function activate(context: vscode.ExtensionContext): void {
  const config = getConfig();
  const renderer = new Renderer();
  const markdownLens = new RequestLensProvider();
  const fileLens = new RequestLensProvider();
  const lenses = [markdownLens, fileLens];

  context.subscriptions.push(
    renderer,
    vscode.languages.registerCodeLensProvider({ language: 'markdown' }, markdownLens),
    ...fileFilters(config).map((filter) =>
      vscode.languages.registerCodeLensProvider(filter, fileLens),
    ),
    vscode.languages.registerCodeLensProvider({ language: RESPONSE_LANGUAGE }, renderer),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('httpMd')) {
        for (const lens of lenses) {
          lens.refresh();
        }
        renderer.refreshStatusVisibility();
      }
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      renderer.clearDocument(event.document.uri);
    }),
    vscode.window.onDidChangeVisibleTextEditors(() => renderer.refreshDecorations()),
  );

  registerCommands(context, { renderer, lenses, secrets: context.secrets });
}

export function deactivate(): void {
  // nothing: all resources are released via context.subscriptions
}
