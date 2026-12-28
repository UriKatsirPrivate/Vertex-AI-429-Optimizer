export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
}

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  unchanged: number;
}

const MAX_LCS_LINES = 1500;

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function splitLines(value: string): string[] {
  const normalized = normalizeNewlines(value);
  if (normalized.length === 0) {
    return [];
  }
  return normalized.split('\n');
}

/**
 * Extracts all backtick-fenced code blocks joined by `\n\n`,
 * or returns `markdownOrCode.trim()` when no fenced blocks are present.
 * Tracks fence lengths so nested triple-backtick blocks inside longer fences
 * (e.g. ````markdown ... ````) are preserved intact.
 */
export function extractPrimaryCode(markdownOrCode: string): string {
  const normalized = normalizeNewlines(markdownOrCode);
  const lines = normalized.split('\n');
  const blocks: string[] = [];

  let activeFence: { length: number; lines: string[] } | null = null;

  for (const line of lines) {
    if (activeFence === null) {
      const openMatch = line.match(/^[ ]{0,3}(`{3,})([^\n]*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2];
        // CommonMark: backtick fence info strings cannot contain backticks.
        if (!info.includes('`')) {
          activeFence = { length: marker.length, lines: [] };
          continue;
        }
      }
    } else {
      const closePattern = new RegExp(`^[ ]{0,3}\`{${activeFence.length},}[ \\t]*$`);
      if (closePattern.test(line)) {
        blocks.push(activeFence.lines.join('\n'));
        activeFence = null;
        continue;
      }
      activeFence.lines.push(line);
    }
  }

  // Handle streaming/unclosed fenced block gracefully
  if (activeFence !== null) {
    blocks.push(activeFence.lines.join('\n'));
  }

  if (blocks.length > 0) {
    return blocks.join('\n\n');
  }

  return normalized.trim();
}

/**
 * Computes a line-level diff between `before` and `after` using common prefix/suffix
 * trimming and an LCS dynamic-programming pass with a size guard to avoid quadratic blowup.
 */
export function computeLineDiff(before: string, after: string): DiffResult {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const oldMid = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const newMid = newLines.slice(prefixLen, newLines.length - suffixLen);

  const lines: DiffLine[] = [];
  let oldNum = 1;
  let newNum = 1;
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  const pushEqual = (text: string) => {
    lines.push({
      type: 'equal',
      text,
      oldLineNumber: oldNum++,
      newLineNumber: newNum++,
    });
    unchanged++;
  };

  const pushRemove = (text: string) => {
    lines.push({
      type: 'remove',
      text,
      oldLineNumber: oldNum++,
      newLineNumber: null,
    });
    removed++;
  };

  const pushAdd = (text: string) => {
    lines.push({
      type: 'add',
      text,
      oldLineNumber: null,
      newLineNumber: newNum++,
    });
    added++;
  };

  // 1. Common prefix
  for (let i = 0; i < prefixLen; i++) {
    pushEqual(oldLines[i]);
  }

  // 2. Differing middle section
  const m = oldMid.length;
  const n = newMid.length;

  if (m === 0 && n > 0) {
    for (let j = 0; j < n; j++) {
      pushAdd(newMid[j]);
    }
  } else if (n === 0 && m > 0) {
    for (let i = 0; i < m; i++) {
      pushRemove(oldMid[i]);
    }
  } else if (m > 0 && n > 0) {
    if (m > MAX_LCS_LINES || n > MAX_LCS_LINES) {
      // Linear fallback for very large differing sections to prevent O(m*n) memory/CPU blowup
      for (let i = 0; i < m; i++) {
        pushRemove(oldMid[i]);
      }
      for (let j = 0; j < n; j++) {
        pushAdd(newMid[j]);
      }
    } else {
      const cols = n + 1;
      const dp = new Uint32Array((m + 1) * cols);

      for (let i = m - 1; i >= 0; i--) {
        const rowOffset = i * cols;
        const nextRowOffset = (i + 1) * cols;
        for (let j = n - 1; j >= 0; j--) {
          if (oldMid[i] === newMid[j]) {
            dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
          } else {
            const down = dp[nextRowOffset + j];
            const right = dp[rowOffset + j + 1];
            dp[rowOffset + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (oldMid[i] === newMid[j]) {
          pushEqual(oldMid[i]);
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          pushRemove(oldMid[i]);
          i++;
        } else {
          pushAdd(newMid[j]);
          j++;
        }
      }

      while (i < m) {
        pushRemove(oldMid[i]);
        i++;
      }

      while (j < n) {
        pushAdd(newMid[j]);
        j++;
      }
    }
  }

  // 3. Common suffix
  for (let i = oldLines.length - suffixLen; i < oldLines.length; i++) {
    pushEqual(oldLines[i]);
  }

  return { lines, added, removed, unchanged };
}
