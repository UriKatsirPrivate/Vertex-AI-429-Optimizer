import type React from 'react';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  Zap,
  Github,
  MessageSquare,
  Sparkles,
} from 'lucide-react';

import type { Artifacts, ArtifactTab, StreamingSection } from './types';
import { DEFAULT_MODEL } from './lib/constants';
import { ARTIFACT_TABS, getNextTabIndex } from './lib/tabs';
import { loadSessionState, type PersistedSession } from './lib/session';
import { useServerConfig } from './hooks/useServerConfig';
import { usePanelResize } from './hooks/usePanelResize';
import { useChatStream } from './hooks/useChatStream';
import { InitialForm } from './components/InitialForm';
import { ChatPanel } from './components/ChatPanel';
import { ArtifactContent } from './components/ArtifactContent';
import { FullscreenDialog } from './components/FullscreenDialog';

const GENERATED_TABS: readonly ArtifactTab[] = [
  'prompt',
  'code',
  'report',
  'skill',
  'integration',
];

function mapStreamingSectionToTab(
  section: StreamingSection
): ArtifactTab | null {
  switch (section) {
    case 'prompt':
      return 'prompt';
    case 'code':
    case 'requirements':
      return 'code';
    case 'report':
      return 'report';
    case 'skill':
      return 'skill';
    default:
      return null;
  }
}

function isTabReady(tab: ArtifactTab, artifacts: Artifacts): boolean {
  switch (tab) {
    case 'prompt':
      return Boolean(artifacts.prompt);
    case 'code':
      return Boolean(artifacts.code || artifacts.requirements);
    case 'report':
      return Boolean(artifacts.report);
    case 'skill':
      return Boolean(artifacts.skill);
    case 'integration':
      return Boolean(artifacts.code || artifacts.prompt);
    case 'tips':
      return false;
  }
}

export default function App() {
  const initialSessionRef = useRef<Partial<PersistedSession> | null | undefined>(
    undefined
  );
  if (initialSessionRef.current === undefined) {
    initialSessionRef.current = loadSessionState();
  }
  const initialSession = initialSessionRef.current;

  useEffect(() => {
    initialSessionRef.current = null;
  }, []);

  const { availableModels, selectedModel, fallbackModel, handleSelectModel } =
    useServerConfig({
      initialModel: initialSession?.selectedModel ?? DEFAULT_MODEL,
      hasHydratedModel: Boolean(initialSession?.selectedModel),
    });

  const {
    leftPanelWidth,
    maxLeftPanelWidth,
    MIN_LEFT_PANEL_WIDTH,
    handleResizerPointerDown,
    handleResizerPointerMove,
    stopResizing,
    handleResizerKeyDown,
  } = usePanelResize();

  const {
    messages,
    input,
    setInput,
    selectedPresetId,
    initialPrompt,
    initialCode,
    submittedCode,
    activeTab,
    setActiveTab,
    artifacts,
    isGenerating,
    streamingSection,
    fallbackNotice,
    enableModelFallback,
    setEnableModelFallback,
    enableRegionalRouting,
    setEnableRegionalRouting,
    handleSelectPreset,
    handlePromptChange,
    handleCodeChange,
    handleInitialSubmit,
    handleChatSubmit,
    handleQuickChip,
    handleRetry,
    handleStopGenerating,
    resetWorkspace: resetChatWorkspace,
  } = useChatStream({
    selectedModel,
    initialSession,
  });

  const [fullscreenTab, setFullscreenTab] = useState<ArtifactTab | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [mobilePane, setMobilePane] = useState<'chat' | 'artifacts'>('chat');

  const tabRefs = useRef<Partial<Record<ArtifactTab, HTMLButtonElement | null>>>(
    {}
  );

  // Cancel reset confirmation automatically when chat becomes empty or starts generating
  useEffect(() => {
    if ((messages.length === 0 || isGenerating) && confirmingReset) {
      setConfirmingReset(false);
    }
  }, [messages.length, isGenerating, confirmingReset]);

  const resetWorkspace = useCallback(() => {
    resetChatWorkspace();
    setConfirmingReset(false);
    setMobilePane('chat');
  }, [resetChatWorkspace]);

  const handleTabListKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const currentIndex = ARTIFACT_TABS.findIndex((t) => t.id === activeTab);
      if (currentIndex === -1) return;

      const nextIndex = getNextTabIndex(
        currentIndex,
        e.key,
        ARTIFACT_TABS.length
      );
      if (nextIndex === null) return;

      e.preventDefault();
      const nextTab = ARTIFACT_TABS[nextIndex].id;
      setActiveTab(nextTab);
      const nextButton = tabRefs.current[nextTab];
      nextButton?.focus();
      nextButton?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [activeTab, setActiveTab]
  );

  const streamingTab = isGenerating
    ? mapStreamingSectionToTab(streamingSection)
    : null;
  const readyArtifactCount = GENERATED_TABS.filter((tab) =>
    isTabReady(tab, artifacts)
  ).length;
  const hasGeneratedArtifacts = readyArtifactCount > 0;

  return (
    <div className="flex flex-col md:flex-row h-screen bg-[#0e0e0e] text-gray-100 font-sans overflow-hidden">
      {/* Mobile Pane Switcher (< md) */}
      <div className="md:hidden h-12 border-b border-gray-800 bg-[#121212] px-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Zap className="w-4 h-4 text-blue-500 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-xs truncate">429 Optimizer</span>
        </div>
        <div
          role="group"
          aria-label="Workspace view"
          className="inline-flex items-center rounded-lg bg-gray-900 border border-gray-800 p-0.5 shrink-0"
        >
          <button
            type="button"
            aria-pressed={mobilePane === 'chat'}
            onClick={() => setMobilePane('chat')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mobilePane === 'chat'
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            Chat
          </button>
          <button
            type="button"
            aria-pressed={mobilePane === 'artifacts'}
            onClick={() => setMobilePane('artifacts')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mobilePane === 'artifacts'
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Artifacts
            {isGenerating ? (
              <span
                className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse"
                aria-hidden="true"
              />
            ) : readyArtifactCount > 0 ? (
              <span className="inline-flex items-center justify-center min-w-[1.1rem] h-4 px-1 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                {readyArtifactCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* Left Panel - Chat */}
      <div
        style={
          { '--left-panel-width': `${leftPanelWidth}px` } as React.CSSProperties
        }
        className={`${
          mobilePane === 'chat' ? 'flex' : 'hidden'
        } md:flex flex-1 md:flex-none flex-col bg-[#171717] w-full md:w-[var(--left-panel-width)] shrink-0 min-h-0`}
      >
        {/* Header */}
        <div className="h-14 border-b border-gray-800 flex items-center justify-between gap-2 px-3.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Zap
              className="w-5 h-5 text-blue-500 shrink-0 hidden md:block"
              aria-hidden="true"
            />
            <h1 className="font-semibold text-sm truncate hidden md:block">
              429 Optimizer
            </h1>

            <select
              id="model-select"
              aria-label="Gemini model"
              value={selectedModel}
              onChange={(e) => handleSelectModel(e.target.value)}
              disabled={messages.length > 0}
              title={
                messages.length > 0
                  ? 'Reset chat to change model'
                  : 'Select Gemini model'
              }
              className="bg-gray-800/90 text-gray-200 text-xs rounded-full px-2.5 py-1 border border-gray-700 focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors max-w-[155px] truncate"
            >
              {availableModels.map((modelName) => (
                <option key={modelName} value={modelName}>
                  {modelName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {confirmingReset && messages.length > 0 ? (
              <div
                role="group"
                aria-label="Confirm reset chat"
                className="flex items-center gap-1.5 bg-gray-800/90 border border-gray-700 rounded-md px-2 py-1 text-xs"
              >
                <span className="text-gray-300">Reset?</span>
                <button
                  type="button"
                  onClick={resetWorkspace}
                  className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-medium transition-colors cursor-pointer"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-200 transition-colors cursor-pointer"
                >
                  No
                </button>
              </div>
            ) : (
              <>
                <a
                  href="https://github.com/UriKatsirPrivate/Vertex-AI-429-Optimizer"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 hover:bg-gray-800 rounded-md text-gray-400 hover:text-gray-200 transition-colors"
                  title="GitHub Repository"
                  aria-label="GitHub Repository"
                >
                  <Github className="w-4 h-4" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    if (messages.length > 0) {
                      setConfirmingReset(true);
                    }
                  }}
                  disabled={messages.length === 0}
                  className="p-1.5 hover:bg-gray-800 rounded-md text-gray-400 hover:text-gray-200 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  title={
                    messages.length > 0 ? 'Reset Chat' : 'No active chat to reset'
                  }
                  aria-label="Reset Chat"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Initial Form or Active Chat Thread */}
        {messages.length === 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-4">
            <InitialForm
              initialPrompt={initialPrompt}
              initialCode={initialCode}
              selectedPresetId={selectedPresetId}
              enableModelFallback={enableModelFallback}
              enableRegionalRouting={enableRegionalRouting}
              fallbackModel={fallbackModel}
              isGenerating={isGenerating}
              onSelectPreset={handleSelectPreset}
              onPromptChange={handlePromptChange}
              onCodeChange={handleCodeChange}
              onModelFallbackChange={setEnableModelFallback}
              onRegionalRoutingChange={setEnableRegionalRouting}
              onSubmit={() => {
                void handleInitialSubmit();
              }}
            />
          </div>
        ) : (
          <ChatPanel
            messages={messages}
            input={input}
            isGenerating={isGenerating}
            streamingSection={streamingSection}
            fallbackNotice={fallbackNotice}
            hasGeneratedArtifacts={hasGeneratedArtifacts}
            onInputChange={setInput}
            onSubmit={(e) => {
              void handleChatSubmit(e);
            }}
            onStopGenerating={handleStopGenerating}
            onRetry={(failedId) => {
              void handleRetry(failedId);
            }}
            onEditInputs={resetWorkspace}
            onQuickChip={(chip) => {
              void handleQuickChip(chip);
            }}
          />
        )}
      </div>

      {/* Pointer & Keyboard Accessible Resizer (md+) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize chat and artifacts panels"
        aria-valuenow={leftPanelWidth}
        aria-valuemin={MIN_LEFT_PANEL_WIDTH}
        aria-valuemax={maxLeftPanelWidth}
        tabIndex={0}
        onPointerDown={handleResizerPointerDown}
        onPointerMove={handleResizerPointerMove}
        onPointerUp={stopResizing}
        onPointerCancel={stopResizing}
        onKeyDown={handleResizerKeyDown}
        className="hidden md:flex group relative w-2 cursor-col-resize items-center justify-center shrink-0 z-10 select-none touch-none bg-[#0e0e0e] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div className="w-px h-full bg-gray-800 group-hover:bg-blue-500 group-focus-visible:bg-blue-500 transition-colors" />
        <div
          aria-hidden="true"
          className="absolute w-1 h-8 rounded-full bg-transparent group-hover:bg-blue-400/90 group-focus-visible:bg-blue-400/90 transition-colors"
        />
      </div>

      {/* Right Panel - Artifacts */}
      <div
        className={`${
          mobilePane === 'artifacts' ? 'flex' : 'hidden'
        } md:flex flex-1 flex-col bg-[#0e0e0e] min-w-0 min-h-0`}
      >
        {/* WAI-ARIA Tabs */}
        <div
          role="tablist"
          aria-label="Generated artifacts"
          onKeyDown={handleTabListKeyDown}
          className="h-14 border-b border-gray-800 flex items-center px-3 md:px-4 gap-1.5 shrink-0 bg-[#121212] overflow-x-auto"
        >
          {ARTIFACT_TABS.map(({ id, label, Icon }) => {
            const isSelected = activeTab === id;
            const isStreamingThisTab = streamingTab === id;
            const ready = !isStreamingThisTab && isTabReady(id, artifacts);

            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                id={`artifact-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={(e) => {
                  setActiveTab(id);
                  e.currentTarget.scrollIntoView({
                    block: 'nearest',
                    inline: 'nearest',
                  });
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  isSelected
                    ? 'bg-gray-800 text-white'
                    : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800/50'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{label}</span>
                {isStreamingThisTab && (
                  <>
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse"
                      aria-hidden="true"
                    />
                    <span className="sr-only"> (streaming)</span>
                  </>
                )}
                {ready && (
                  <>
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                      aria-hidden="true"
                    />
                    <span className="sr-only"> (ready)</span>
                  </>
                )}
              </button>
            );
          })}
        </div>

        {/* Tabpanel Content */}
        <div className="flex-1 overflow-y-auto p-4 md:p-8 relative">
          <div
            role="tabpanel"
            aria-labelledby={`artifact-tab-${activeTab}`}
            tabIndex={0}
            className="max-w-5xl mx-auto focus:outline-none"
          >
            <ArtifactContent
              tab={activeTab}
              artifacts={artifacts}
              submittedCode={submittedCode}
              enableModelFallback={enableModelFallback}
              enableRegionalRouting={enableRegionalRouting}
              onOpenFullscreen={setFullscreenTab}
            />
          </div>
        </div>
      </div>

      {/* Fullscreen Modal */}
      <FullscreenDialog
        tab={fullscreenTab}
        artifacts={artifacts}
        submittedCode={submittedCode}
        enableModelFallback={enableModelFallback}
        enableRegionalRouting={enableRegionalRouting}
        onSelectTab={setFullscreenTab}
        onRequestClose={() => setFullscreenTab(null)}
      />
    </div>
  );
}
