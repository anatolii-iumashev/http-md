import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertVaultPath,
  isAbsolutePath,
  normalizeVaultPath,
  parentFolderOf,
  resolveEnvFilePath,
  responseSavePath,
  VaultPathError,
} from '../src/vaultPath';

test('env file: empty setting means .env in the vault root', () => {
  assert.equal(resolveEnvFilePath(''), '.env');
  assert.equal(resolveEnvFilePath('   '), '.env');
  assert.equal(resolveEnvFilePath('.env.local'), '.env.local');
  assert.equal(resolveEnvFilePath('config/secrets.env'), 'config/secrets.env');
  assert.equal(resolveEnvFilePath('./config/./secrets.env'), 'config/secrets.env');
});

test('paths: absolute and traversal values are rejected', () => {
  for (const value of ['/etc/passwd', '~/secrets', 'C:\\secrets', '..\\secrets']) {
    assert.throws(() => assertVaultPath(value), VaultPathError, value);
  }
  assert.throws(() => assertVaultPath('config/../../secrets'), /no "\.\."/);
  assert.throws(() => assertVaultPath('   '), /empty/);
  assert.equal(isAbsolutePath('/etc/passwd'), true);
  assert.equal(isAbsolutePath('notes/api.md'), false);
});

test('paths: normalization keeps forward slashes inside the vault', () => {
  assert.equal(normalizeVaultPath('/notes//api.md/'), 'notes/api.md');
  assert.equal(normalizeVaultPath('notes\\api.md'), 'notes/api.md');
  assert.equal(normalizeVaultPath('./notes/./api.md'), 'notes/api.md');
});

test('paths: the save default lives under http-md-responses', () => {
  assert.equal(
    responseSavePath('response-20261210-101500.json'),
    'http-md-responses/response-20261210-101500.json',
  );
  assert.throws(() => responseSavePath('nested/response.json'), /invalid/);
  assert.throws(() => responseSavePath('../escape.json'), /invalid/);
  assert.equal(parentFolderOf('http-md-responses/a.json'), 'http-md-responses');
  assert.equal(parentFolderOf('a.json'), '');
});
