import * as vscode from 'vscode';
import { getConfig } from './config';
import { locateRequests } from './requests';

function shortUrl(url: string): string {
  const stripped = url.replace(/^https?:\/\//i, '');
  return stripped.length > 60 ? stripped.slice(0, 57) + '…' : stripped;
}

export class RequestLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const config = getConfig();
    if (!config.showCodeLens) {
      return [];
    }

    const located = locateRequests(document, config);
    return located.requests.map((item) => {
      const request = item.request;
      const description = request.name
        ? `"${request.name}"`
        : `${request.method} ${shortUrl(request.url)}`;
      const prefix =
        located.requests.length > 1 ? `▶ Send ${item.index + 1}` : '▶ Send';
      const range = new vscode.Range(item.startLine, 0, item.startLine, 0);
      return new vscode.CodeLens(range, {
        title: `${prefix} · ${description}`,
        tooltip: `${request.method} ${request.url}`,
        command: 'httpMd.send',
        arguments: [document.uri, item.startLine],
      });
    });
  }
}
