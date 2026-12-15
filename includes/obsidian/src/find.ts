/**
 * Text search across the sidebar's rendered text nodes. The view hands over the
 * text of every node in document order; matches are returned as offsets both in
 * the joined text and in the nodes, so a match may span several highlighted
 * tokens. Nothing here touches the DOM.
 */
export interface FindPosition {
  node: number;
  offset: number;
}

export interface FindMatch {
  /** Offset in the joined text. */
  start: number;
  end: number;
  from: FindPosition;
  to: FindPosition;
}

export interface FindResult {
  matches: FindMatch[];
  /** Matches found, including the ones beyond `limit`. */
  total: number;
  truncated: boolean;
}

export interface FindOptions {
  caseSensitive?: boolean;
  limit?: number;
}

/** A response is a few thousand rows at most; more matches than this are not useful. */
export const FIND_MATCH_LIMIT = 500;

export function findMatches(
  texts: string[],
  query: string,
  options: FindOptions = {},
): FindResult {
  const caseSensitive = options.caseSensitive === true;
  const needle = caseSensitive ? query : query.toLowerCase();
  if (needle === '') {
    return { matches: [], total: 0, truncated: false };
  }

  const limit = options.limit ?? FIND_MATCH_LIMIT;
  const haystack = texts.join('');
  const starts: number[] = [];
  let total = 0;
  for (const text of texts) {
    starts.push(total);
    total += text.length;
  }

  const matches: FindMatch[] = [];
  let found = 0;
  for (let index = 0; index + needle.length <= haystack.length; index += 1) {
    if (!matchesAt(haystack, index, needle, caseSensitive)) {
      continue;
    }
    found += 1;
    if (matches.length < limit) {
      const end = index + needle.length;
      matches.push({
        start: index,
        end,
        from: positionOf(texts, starts, index),
        // `end - 1` is inside the last matching character, so the end offset stays
        // within that text node.
        to: endPositionOf(texts, starts, end - 1),
      });
    }
    index += needle.length - 1;
  }

  return { matches, total: found, truncated: found > matches.length };
}

/** Wraps from the last match to the first and back. */
export function stepMatch(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0 || current < 0) {
    return 0;
  }
  return (current + direction + total) % total;
}

function matchesAt(haystack: string, index: number, needle: string, caseSensitive: boolean): boolean {
  for (let offset = 0; offset < needle.length; offset += 1) {
    const character = haystack[index + offset];
    if (caseSensitive ? character !== needle[offset] : character.toLowerCase() !== needle[offset]) {
      return false;
    }
  }
  return true;
}

function positionOf(texts: string[], starts: number[], offset: number): FindPosition {
  for (let node = 0; node < texts.length; node += 1) {
    const length = texts[node].length;
    if (length > 0 && offset < starts[node] + length) {
      return { node, offset: offset - starts[node] };
    }
  }
  return endOfLastNode(texts);
}

function endPositionOf(texts: string[], starts: number[], offset: number): FindPosition {
  const position = positionOf(texts, starts, offset);
  return { node: position.node, offset: position.offset + 1 };
}

function endOfLastNode(texts: string[]): FindPosition {
  for (let node = texts.length - 1; node >= 0; node -= 1) {
    if (texts[node].length > 0) {
      return { node, offset: texts[node].length };
    }
  }
  return { node: 0, offset: 0 };
}
