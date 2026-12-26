export type DiffToken = {
  kind: "equal" | "added" | "removed";
  text: string;
};

/** Upper bound on the LCS DP matrix (`m * n`) to keep diffing fast on very long texts. */
export const MAX_DIFF_CELLS = 160_000;

function tokenizeWords(text: string): string[] {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

/**
 * Computes a word-level diff between `before` and `after` using Longest Common Subsequence (LCS).
 * Preserves original word tokens and degrades gracefully when texts exceed `MAX_DIFF_CELLS`.
 */
export function diffWords(before: string, after: string): DiffToken[] {
  const beforeTokens = tokenizeWords(before);
  const afterTokens = tokenizeWords(after);

  if (beforeTokens.length === 0 && afterTokens.length === 0) return [];
  if (beforeTokens.length === 0) {
    return afterTokens.map((text) => ({ kind: "added", text }));
  }
  if (afterTokens.length === 0) {
    return beforeTokens.map((text) => ({ kind: "removed", text }));
  }

  // Trim matching prefix and suffix in O(n) to shrink the DP problem.
  let prefixLen = 0;
  const minLen = Math.min(beforeTokens.length, afterTokens.length);
  while (prefixLen < minLen && beforeTokens[prefixLen] === afterTokens[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    beforeTokens[beforeTokens.length - 1 - suffixLen] ===
      afterTokens[afterTokens.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const prefix: DiffToken[] = beforeTokens
    .slice(0, prefixLen)
    .map((text) => ({ kind: "equal", text }));
  const suffix: DiffToken[] =
    suffixLen > 0
      ? beforeTokens
          .slice(beforeTokens.length - suffixLen)
          .map((text) => ({ kind: "equal", text }))
      : [];

  const a = beforeTokens.slice(prefixLen, beforeTokens.length - suffixLen);
  const b = afterTokens.slice(prefixLen, afterTokens.length - suffixLen);

  if (a.length === 0 && b.length === 0) {
    return [...prefix, ...suffix];
  }
  if (a.length === 0) {
    return [...prefix, ...b.map((text): DiffToken => ({ kind: "added", text })), ...suffix];
  }
  if (b.length === 0) {
    return [...prefix, ...a.map((text): DiffToken => ({ kind: "removed", text })), ...suffix];
  }

  // Guard against quadratic blowup on very long inputs.
  if (a.length * b.length > MAX_DIFF_CELLS) {
    return [
      ...prefix,
      ...a.map((text): DiffToken => ({ kind: "removed", text })),
      ...b.map((text): DiffToken => ({ kind: "added", text })),
      ...suffix,
    ];
  }

  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const dp = new Uint32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const middle: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      middle.push({ kind: "equal", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      middle.push({ kind: "removed", text: a[i] });
      i += 1;
    } else {
      middle.push({ kind: "added", text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    middle.push({ kind: "removed", text: a[i] });
    i += 1;
  }
  while (j < n) {
    middle.push({ kind: "added", text: b[j] });
    j += 1;
  }

  return [...prefix, ...middle, ...suffix];
}
