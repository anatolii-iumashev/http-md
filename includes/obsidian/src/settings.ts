import { PluginSettingTab, Setting } from 'obsidian';
import type { App } from 'obsidian';
import type { DialectPreference, ExecutionMode } from './types';
import type HttpMdPlugin from './main';

export interface HttpMdSettings {
  executionMode: ExecutionMode;
  httpDialect: DialectPreference;
  timeoutMs: number;
  followRedirects: boolean;
  verifyTls: boolean;
  httpieCliPath: string;
  /** Vault-relative env file; empty means `.env` in the vault root. */
  envFilePath: string;
}

export const DEFAULT_SETTINGS: HttpMdSettings = {
  executionMode: 'native',
  httpDialect: 'auto',
  timeoutMs: 30000,
  followRedirects: true,
  verifyTls: true,
  httpieCliPath: 'http',
  envFilePath: '',
};

export class HttpMdSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: HttpMdPlugin,
  ) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Execution engine')
      .setDesc('Native uses the built-in HTTP client; HTTPie CLI runs the http command.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('native', 'native')
          .addOption('httpie-cli', 'httpie-cli')
          .setValue(this.plugin.settings.executionMode)
          .onChange(async (value) => {
            this.plugin.settings.executionMode = value === 'httpie-cli' ? 'httpie-cli' : 'native';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Dialect for the http label')
      .setDesc('The rest and httpie labels keep their own dialect. Auto detects it from the first command.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('auto', 'auto')
          .addOption('httpie', 'httpie')
          .addOption('rest', 'rest')
          .setValue(this.plugin.settings.httpDialect)
          .onChange(async (value) => {
            this.plugin.settings.httpDialect =
              value === 'httpie' || value === 'rest' ? value : 'auto';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Timeout')
      .setDesc('Request timeout in milliseconds (minimum 1000).')
      .addText((text) => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1000';
        text
          .setValue(String(this.plugin.settings.timeoutMs))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (Number.isFinite(parsed) && parsed >= 1000) {
              this.plugin.settings.timeoutMs = Math.round(parsed);
              await this.plugin.saveSettings();
            }
          });
      });

    new Setting(containerEl)
      .setName('Follow redirects')
      .setDesc('Follow up to 10 HTTP redirects.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.followRedirects).onChange(async (value) => {
          this.plugin.settings.followRedirects = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Verify TLS')
      .setDesc('Verify the server certificate. Disable only for local self-signed servers.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.verifyTls).onChange(async (value) => {
          this.plugin.settings.verifyTls = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('HTTPie CLI executable')
      .setDesc('Used when the execution engine is httpie-cli.')
      .addText((text) =>
        text.setValue(this.plugin.settings.httpieCliPath).onChange(async (value) => {
          this.plugin.settings.httpieCliPath = value.trim() === '' ? 'http' : value.trim();
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Env file')
      .setDesc(
        'Vault-relative path read for {{NAME}} variables. Leave empty for .env in the vault root.',
      )
      .addText((text) =>
        text
          .setPlaceholder('.env')
          .setValue(this.plugin.settings.envFilePath)
          .onChange(async (value) => {
            this.plugin.settings.envFilePath = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Request labels are fixed to http, rest and httpie in 0.1.0. Bash, sh, shell and zsh blocks are also scanned for an http command.',
    });
  }
}
