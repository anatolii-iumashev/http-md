/**
 * A collapsible tree for a JSON body. Values are decoded with `JSON.parse`, so
 * every node can be copied back as JSON; invalid or oversized JSON yields no
 * tree and the view keeps the highlighted text instead.
 */
export type JsonNodeKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface JsonNode {
  kind: JsonNodeKind;
  /** Object key or array index; `undefined` for the root. */
  key?: string;
  /** JSON literal for a primitive: `"text"`, `42`, `true` or `null`. */
  literal?: string;
  /** Container entries, in document order. */
  children?: JsonNode[];
  /** Number of entries of a container. */
  size?: number;
  /** Decoded value, so one node or subtree can be copied as JSON. */
  value: unknown;
  /** Nesting level: the root is 0. */
  depth: number;
}

/**
 * Above this many nodes a body is shown as highlighted text instead of a tree:
 * a response with tens of thousands of rows is unusable as a tree and slow to
 * build.
 */
export const JSON_TREE_NODE_LIMIT = 5000;

export function buildJsonTree(text: string, maxNodes = JSON_TREE_NODE_LIMIT): JsonNode | undefined {
  if (text.trim() === '' || maxNodes <= 0) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const budget = { remaining: maxNodes };
  try {
    return nodeFor(value, undefined, 0, budget);
  } catch {
    // A pathological nesting depth overflows the stack; keep the plain body.
    return undefined;
  }
}

export function isJsonContainer(node: JsonNode): boolean {
  return node.children !== undefined;
}

/** JSON text for copying one node or subtree, matching the pretty body style. */
export function jsonNodeText(node: JsonNode): string {
  const text = JSON.stringify(node.value, null, 2);
  return text === undefined ? '' : text;
}

function nodeFor(
  value: unknown,
  key: string | undefined,
  depth: number,
  budget: { remaining: number },
): JsonNode | undefined {
  if (budget.remaining <= 0) {
    return undefined;
  }
  budget.remaining -= 1;

  const kind = kindOf(value);
  if (kind !== 'object' && kind !== 'array') {
    return { kind, key, literal: JSON.stringify(value), value, depth };
  }

  const children: JsonNode[] = [];
  if (kind === 'array') {
    for (const [index, item] of (value as unknown[]).entries()) {
      const child = nodeFor(item, String(index), depth + 1, budget);
      if (!child) {
        return undefined;
      }
      children.push(child);
    }
  } else {
    for (const [childKey, item] of Object.entries(value as Record<string, unknown>)) {
      const child = nodeFor(item, childKey, depth + 1, budget);
      if (!child) {
        return undefined;
      }
      children.push(child);
    }
  }
  return { kind, key, children, size: children.length, value, depth };
}

function kindOf(value: unknown): JsonNodeKind {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  switch (typeof value) {
    case 'object':
      return 'object';
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    default:
      return 'null';
  }
}
