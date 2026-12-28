import { useEffect, useId, useRef } from 'react';
import {
  Terminal,
  FileCode,
  FileText,
  BookOpen,
  Layers,
  Lightbulb,
  X,
} from 'lucide-react';
import type { Artifacts, ArtifactTab } from '../types';
import { ArtifactContent } from './ArtifactContent';

export interface FullscreenDialogProps {
  tab: ArtifactTab | null;
  artifacts: Artifacts;
  submittedCode?: string;
  enableModelFallback?: boolean;
  enableRegionalRouting?: boolean;
  onSelectTab: (tab: ArtifactTab) => void;
  onRequestClose: () => void;
}

const FULLSCREEN_TABS: {
  id: ArtifactTab;
  label: string;
  Icon: typeof Terminal;
}[] = [
  { id: 'prompt', label: 'Optimized Prompt', Icon: Terminal },
  { id: 'code', label: 'Optimized Code', Icon: FileCode },
  { id: 'report', label: '429 Report', Icon: FileText },
  { id: 'skill', label: 'Skill', Icon: BookOpen },
  { id: 'integration', label: 'Integration Guide', Icon: Layers },
  { id: 'tips', label: 'Prompt Tips', Icon: Lightbulb },
];

export function FullscreenDialog({
  tab,
  artifacts,
  submittedCode,
  enableModelFallback,
  enableRegionalRouting,
  onSelectTab,
  onRequestClose,
}: FullscreenDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const tabRefs = useRef<Partial<Record<ArtifactTab, HTMLButtonElement | null>>>(
    {}
  );
  const titleId = useId();
  const panelId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (tab !== null) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [tab]);

  useEffect(() => {
    if (tab !== null) {
      tabRefs.current[tab]?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      });
    }
  }, [tab]);

  const handleClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onRequestClose();
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) => {
    let nextIndex: number | null = null;

    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % FULLSCREEN_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex =
        (currentIndex - 1 + FULLSCREEN_TABS.length) % FULLSCREEN_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = FULLSCREEN_TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = FULLSCREEN_TABS[nextIndex].id;
      onSelectTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const activeMeta = tab
    ? FULLSCREEN_TABS.find((item) => item.id === tab) ?? null
    : null;
  const ActiveIcon = activeMeta?.Icon;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      className="open:flex flex-col m-0 p-0 max-w-none max-h-none w-screen h-screen bg-[#0e0e0e] text-gray-100 border-0"
    >
      <div className="h-14 border-b border-gray-800 flex items-center justify-between gap-4 px-4 sm:px-6 shrink-0 bg-[#121212]">
        <h1
          id={titleId}
          className="sr-only lg:not-sr-only lg:flex items-center gap-2 text-sm text-gray-200 font-semibold m-0 shrink-0"
        >
          {ActiveIcon && (
            <ActiveIcon className="w-4 h-4 text-blue-400" aria-hidden="true" />
          )}
          <span>{activeMeta?.label ?? 'Artifact View'}</span>
        </h1>

        <div
          role="tablist"
          aria-label="Fullscreen artifact tabs"
          className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto"
        >
          {FULLSCREEN_TABS.map(({ id, label, Icon }, index) => {
            const isSelected = tab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={`${panelId}-tab-${id}`}
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => onSelectTab(id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`relative flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-gray-800 text-white after:content-[""] after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-blue-500'
                    : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800/50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          autoFocus
          onClick={() => dialogRef.current?.close()}
          className="p-2 hover:bg-gray-800 rounded-md text-gray-400 hover:text-white transition-colors shrink-0 cursor-pointer"
          aria-label="Close fullscreen view"
          title="Close Fullscreen"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <div
        role="tabpanel"
        aria-labelledby={tab ? `${panelId}-tab-${tab}` : undefined}
        className="flex-1 overflow-y-auto p-6 sm:p-8"
      >
        <div className="max-w-5xl mx-auto">
          {tab !== null && (
            <ArtifactContent
              tab={tab}
              artifacts={artifacts}
              submittedCode={submittedCode}
              enableModelFallback={enableModelFallback}
              enableRegionalRouting={enableRegionalRouting}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}
