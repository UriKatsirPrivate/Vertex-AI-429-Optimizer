import type { ParsedArtifacts, StreamingSection } from '../types';
import {
  isFenceClose,
  matchFenceOpen,
  matchSectionHeading,
  normalizeNewlines,
  type ArtifactSectionKey,
  type FenceState,
} from './markdown';

export const parseArtifacts = (text: string): ParsedArtifacts => {
  const normalized = normalizeNewlines(text);
  const lines = normalized.split('\n');

  const conversationalLines: string[] = [];
  const sections: Record<ArtifactSectionKey, string[]> = {
    prompt: [],
    code: [],
    report: [],
    requirements: [],
    skill: [],
  };

  let currentSection: ArtifactSectionKey | null = null;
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
      fence = matchFenceOpen(line);
    } else if (isFenceClose(line, fence)) {
      fence = null;
    }

    if (currentSection === null) {
      conversationalLines.push(line);
    } else {
      sections[currentSection].push(line);
    }
  }

  const streamingSection: StreamingSection =
    normalized.trim().length === 0 ? null : (currentSection ?? 'preamble');

  return {
    conversational: conversationalLines.join('\n').trim(),
    hasArtifacts,
    streamingSection,
    prompt: sections.prompt.join('\n').trim(),
    code: sections.code.join('\n').trim(),
    report: sections.report.join('\n').trim(),
    requirements: sections.requirements.join('\n').trim(),
    skill: sections.skill.join('\n').trim(),
  };
};
