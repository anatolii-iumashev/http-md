import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOSTS, hostsForPaths, isHost } from '../hosts.mjs';

test('each host has its own workspace', () => {
  assert.deepEqual(hostsForPaths(['includes/vs-code/src/extension.ts']), ['vscode']);
  assert.deepEqual(hostsForPaths(['includes/obsidian/src/main.ts', 'includes/obsidian/styles.css']), [
    'obsidian',
  ]);
  assert.deepEqual(hostsForPaths(['includes/vs-code/samples/demo.md', 'includes/obsidian/README.md']), [
    'vscode',
    'obsidian',
  ]);
});

test('the shared core releases both hosts', () => {
  for (const path of [
    'includes/vs-code/src/parser/index.ts',
    'includes/vs-code/src/parser/types.ts',
    'includes/vs-code/src/execute/client.ts',
    'includes/vs-code/src/render.ts',
  ]) {
    assert.deepEqual(hostsForPaths([path]), ['vscode', 'obsidian'], `${path} feeds both builds`);
  }
});

test('the root manifests and lockfile release both hosts', () => {
  assert.deepEqual(hostsForPaths(['package.json']), ['vscode', 'obsidian']);
  assert.deepEqual(hostsForPaths(['package-lock.json']), ['vscode', 'obsidian']);
});

test('documentation, workflows and release tools release nothing', () => {
  for (const path of [
    'README.md',
    'AGENTS.md',
    'docs/rfc/github-release-automation.md',
    'docs/specs/release-automation.md',
    '.github/workflows/release-vscode.yml',
    'scripts/release/run.mjs',
    'Makefile',
  ]) {
    assert.deepEqual(hostsForPaths([path]), [], `${path} is not part of a plugin build`);
  }
});

test('an empty or unknown list affects no host', () => {
  assert.deepEqual(hostsForPaths([]), []);
  assert.deepEqual(hostsForPaths(undefined), []);
  assert.deepEqual(hostsForPaths(['', '  ']), []);
  assert.deepEqual(hostsForPaths(['includes/other/file.ts']), []);
});

test('hosts are reported once, in a stable order', () => {
  assert.deepEqual(
    hostsForPaths(['includes/vs-code/src/render.ts', 'includes/vs-code/src/extension.ts']),
    ['vscode', 'obsidian'],
  );
  assert.deepEqual(HOSTS, ['vscode', 'obsidian']);
  assert.equal(isHost('obsidian'), true);
  assert.equal(isHost('firefox'), false);
});
