import { Artifacts, ParsedArtifacts } from '../types';

type ArtifactKey = keyof Artifacts;

interface FenceState {
  char: '`' | '~';
  length: number;
}

const SECTION_PATTERNS: Array<{ key: ArtifactKey; pattern: RegExp }> = [
  { key: 'prompt', pattern: /^optimized prompt$/i },
  { key: 'code', pattern: /^optimized code$/i },
  { key: 'report', pattern: /^429 error reduction report$/i },
  { key: 'requirements', pattern: /^`?requirements\.txt`?$/i },
  { key: 'skill', pattern: /^skill files$/i },
];

function matchSectionHeading(line: string): ArtifactKey | null {
  const headingMatch = line.match(/^[ ]{0,3}#{2,3}[ \t]+(.+?)[ \t]*#*[ \t]*$/);
  if (!headingMatch) {
    return null;
  }

  const cleaned = headingMatch[1]
    .replace(/\*\*/g, '')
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

function updateFenceState(line: string, current: FenceState | null): FenceState | null {
  if (current === null) {
    const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
    if (!openMatch) {
      return null;
    }

    const marker = openMatch[1];
    const info = openMatch[2];
    const char = marker[0] as '`' | '~';

    // Per CommonMark, backtick fence info strings cannot contain backticks (prevents matching inline code).
    if (char === '`' && info.includes('`')) {
      return null;
    }

    return { char, length: marker.length };
  }

  const closePattern =
    current.char === '`'
      ? new RegExp(`^[ ]{0,3}\`{${current.length},}[ \\t]*$`)
      : new RegExp(`^[ ]{0,3}~{${current.length},}[ \\t]*$`);

  if (closePattern.test(line)) {
    return null;
  }

  return current;
}

export const parseArtifacts = (text: string): ParsedArtifacts => {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const conversationalLines: string[] = [];
  const sections: Record<ArtifactKey, string[]> = {
    prompt: [],
    code: [],
    report: [],
    requirements: [],
    skill: [],
  };

  let currentSection: ArtifactKey | null = null;
  let hasArtifacts = false;
  let fence: FenceState | null = null;

  for (const line of lines) {
    if (fence === null) {
      const matchedSection = matchSectionHeading(line);
      if (matchedSection !== null) {
        currentSection = matchedSection;
        hasArtifacts = true;
        continue;
      }
    }

    fence = updateFenceState(line, fence);

    if (currentSection === null) {
      conversationalLines.push(line);
    } else {
      sections[currentSection].push(line);
    }
  }

  return {
    conversational: conversationalLines.join('\n').trim(),
    hasArtifacts,
    prompt: sections.prompt.join('\n').trim(),
    code: sections.code.join('\n').trim(),
    report: sections.report.join('\n').trim(),
    requirements: sections.requirements.join('\n').trim(),
    skill: sections.skill.join('\n').trim(),
  };
};
