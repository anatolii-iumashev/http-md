import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildJsonTree, jsonNodeText } from '../src/jsonTree';
import type { JsonNode } from '../src/jsonTree';

function child(node: JsonNode, key: string): JsonNode {
  const found = node.children?.find((candidate) => candidate.key === key);
  assert.ok(found, `missing child ${key}`);
  return found;
}

test('json tree: objects and arrays become typed nodes', () => {
  const tree = buildJsonTree('{"a":1,"b":[true,null,"x"],"c":{"d":[]}}');
  assert.ok(tree);
  assert.equal(tree.kind, 'object');
  assert.equal(tree.size, 3);
  assert.equal(tree.depth, 0);

  assert.equal(child(tree, 'a').literal, '1');
  assert.equal(child(tree, 'a').kind, 'number');

  const array = child(tree, 'b');
  assert.equal(array.kind, 'array');
  assert.equal(array.size, 3);
  assert.deepEqual(array.children?.map((node) => node.kind), ['boolean', 'null', 'string']);
  assert.equal(array.children?.[2].literal, '"x"');
  assert.equal(array.children?.[1].depth, 2);

  const object = child(tree, 'c');
  assert.equal(object.size, 1);
  assert.equal(child(object, 'd').kind, 'array');
  assert.equal(child(object, 'd').size, 0);
});

test('json tree: array items are keyed by index', () => {
  const tree = buildJsonTree('["a","b"]');
  assert.ok(tree);
  assert.deepEqual(tree.children?.map((node) => node.key), ['0', '1']);
});

test('json tree: a root primitive is a single node', () => {
  const tree = buildJsonTree('42');
  assert.ok(tree);
  assert.equal(tree.kind, 'number');
  assert.equal(tree.literal, '42');
  assert.equal(tree.children, undefined);
});

test('json tree: invalid or empty JSON has no tree', () => {
  assert.equal(buildJsonTree('{not json'), undefined);
  assert.equal(buildJsonTree('   '), undefined);
  assert.equal(buildJsonTree(''), undefined);
});

test('json tree: the node limit falls back to text', () => {
  assert.ok(buildJsonTree('[[1],[2]]', 10));
  assert.equal(buildJsonTree('[[1],[2]]', 2), undefined);
});

test('json tree: copying a node emits readable JSON', () => {
  const tree = buildJsonTree('{"b":[true,null,"x"]}');
  assert.ok(tree);
  const array = child(tree, 'b');
  assert.equal(jsonNodeText(array), JSON.stringify([true, null, 'x'], null, 2));
  assert.equal(jsonNodeText(child(array, '0')), 'true');
});
