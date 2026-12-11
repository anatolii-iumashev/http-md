import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOSTS, HOST_INFO, isHost } from '../hosts.mjs';

test('each host has a distinct tag namespace and artifact', () => {
  assert.deepEqual(HOSTS, ['vscode', 'obsidian']);
  for (const host of HOSTS) {
    const info = HOST_INFO[host];
    assert.equal(info.id, host);
    assert.equal(info.tagPrefix, host, 'the tag prefix names the host');
    assert.match(info.releaseTitle('0.1.3'), /0\.1\.3$/, 'the title ends with the artifact version');
    assert.ok(info.releaseTitle('0.1.3').includes(info.label), 'the title names the host');
    assert.match(info.artifactName('0.1.3'), /^http-md-(vscode|obsidian)-0\.1\.3\.(vsix|zip)$/);
    assert.ok(info.build.length > 0, 'each host knows how to build its artifact');
    assert.ok(info.installLines('0.1.3').length > 0, 'each host has its own install line');
  }
  assert.notEqual(HOST_INFO.vscode.artifactName('0.1.3'), HOST_INFO.obsidian.artifactName('0.1.3'));
});

test('each host ships exactly one file of its own kind', () => {
  assert.equal(HOST_INFO.vscode.artifactName('0.1.3'), 'http-md-vscode-0.1.3.vsix');
  assert.equal(HOST_INFO.obsidian.artifactName('0.1.3'), 'http-md-obsidian-0.1.3.zip');
  assert.equal(HOST_INFO.vscode.releaseTitle('0.1.3'), 'http-md VS Code 0.1.3');
  assert.equal(HOST_INFO.obsidian.releaseTitle('0.1.3'), 'http-md Obsidian 0.1.3');
});

test('only the two known hosts are accepted', () => {
  assert.equal(isHost('vscode'), true);
  assert.equal(isHost('obsidian'), true);
  assert.equal(isHost('firefox'), false);
  assert.equal(isHost(undefined), false);
});
