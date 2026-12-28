import {
  Terminal,
  FileCode,
  FileText,
  BookOpen,
  Layers,
  Lightbulb,
} from 'lucide-react';
import type { ArtifactTab } from '../types';

export interface ArtifactTabDefinition {
  id: ArtifactTab;
  label: string;
  fullscreenLabel: string;
  Icon: typeof Terminal;
}

export const ARTIFACT_TABS: readonly ArtifactTabDefinition[] = [
  { id: 'prompt', label: 'Optimized Prompt', fullscreenLabel: 'Optimized Prompt', Icon: Terminal },
  { id: 'code', label: 'Optimized Code', fullscreenLabel: 'Optimized Code', Icon: FileCode },
  { id: 'report', label: '429 Report', fullscreenLabel: '429 Report', Icon: FileText },
  { id: 'skill', label: 'Skill', fullscreenLabel: 'Skill Files', Icon: BookOpen },
  { id: 'integration', label: 'Integration Guide', fullscreenLabel: 'Integration Guide', Icon: Layers },
  { id: 'tips', label: 'Prompt Tips', fullscreenLabel: 'Prompt Tips', Icon: Lightbulb },
];

export function getNextTabIndex(
  currentIndex: number,
  key: string,
  total: number
): number | null {
  if (total <= 0) {
    return null;
  }

  switch (key) {
    case 'ArrowRight':
      return (((currentIndex + 1) % total) + total) % total;
    case 'ArrowLeft':
      return (((currentIndex - 1) % total) + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return null;
  }
}
