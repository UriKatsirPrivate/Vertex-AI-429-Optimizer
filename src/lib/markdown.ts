export type ArtifactSectionKey = 'prompt' | 'code' | 'report' | 'requirements' | 'skill';

export interface FenceState {
  char: '`' | '~';
  length: number;
  info: string;
  closePattern: RegExp;
}

const SECTION_PATTERNS: ReadonlyArray<{ key: ArtifactSectionKey; pattern: RegExp }> = [
  { key: 'prompt', pattern: /^optimized prompt$/i },
  { key: 'code', pattern: /^optimized code$/i },
  { key: 'report', pattern: /^429 error reduction report$/i },
  { key: 'requirements', pattern: /^`?requirements\.txt`?$/i },
  { key: 'skill', pattern: /^skill files$/i },
];

/**
 * Normalizes CRLF (`\r\n`) and legacy CR (`\r`) line endings to LF (`\n`) in a single pass.
 */
export function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

/**
 * Matches a CommonMark fenced code block opening line (` ``` ` or ` ~~~ `).
 * Rejects backtick fences whose info string contains another backtick (per CommonMark).
 * Pre-compiles the matching closing-fence pattern once on the returned `FenceState`.
 */
export function matchFenceOpen(line: string): FenceState | null {
  const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
  if (!openMatch) {
    return null;
  }

  const marker = openMatch[1];
  const rawInfo = openMatch[2];
  const char = marker[0] as '`' | '~';

  if (char === '`' && rawInfo.includes('`')) {
    return null;
  }

  const length = marker.length;
  const closePattern = new RegExp(`^[ ]{0,3}${char}{${length},}[ \\t]*$`);

  return {
    char,
    length,
    info: rawInfo.trim(),
    closePattern,
  };
}

/**
 * Tests whether `line` closes the active fenced code block `fence`.
 */
export function isFenceClose(line: string, fence: FenceState): boolean {
  return fence.closePattern.test(line);
}

/**
 * Deterministically strips optional CommonMark ATX closing `#` sequences and trailing
 * spaces/tabs in O(n) time with zero regex backtracking.
 */
function stripTrailingAtxHashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === ' ' || raw[end - 1] === '\t')) {
    end--;
  }

  let hashStart = end;
  while (hashStart > 0 && raw[hashStart - 1] === '#') {
    hashStart--;
  }

  if (
    hashStart < end &&
    (hashStart === 0 || raw[hashStart - 1] === ' ' || raw[hashStart - 1] === '\t')
  ) {
    end = hashStart;
    while (end > 0 && (raw[end - 1] === ' ' || raw[end - 1] === '\t')) {
      end--;
    }
  }

  return raw.slice(0, end);
}

/**
 * Matches a level-2 or level-3 ATX markdown heading against the 5 known artifact sections.
 * Runs in strict linear time (no backtracking/ReDoS on pathological trailing whitespace).
 */
export function matchSectionHeading(line: string): ArtifactSectionKey | null {
  const headingMatch = line.match(/^[ ]{0,3}#{2,3}[ \t]+(.+)$/);
  if (!headingMatch) {
    return null;
  }

  const headingText = stripTrailingAtxHashes(headingMatch[1]);
  if (!headingText) {
    return null;
  }

  const cleaned = headingText
    .replace(/\*\*/g, '')
    .trim()
    .replace(/^\d+[.)]\s*/, '')
    .replace(/:$/, '')
    .trim();

  for (const { key, pattern } of SECTION_PATTERNS) {
    if (pattern.test(cleaned)) {
      return key;
    }
  }

  return null;
}
