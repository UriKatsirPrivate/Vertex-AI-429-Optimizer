import type React from 'react';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  FileCode,
  Terminal,
  FileText,
  Zap,
  BookOpen,
  Layers,
  Lightbulb,
  Github,
  MessageSquare,
  Sparkles,
} from 'lucide-react';

import type {
  Message,
  Artifacts,
  ArtifactTab,
  ChatContent,
  ChatStreamEvent,
  StreamingSection,
  SubmittedInputs,
} from './types';
import { parseArtifacts } from './lib/parser';
import { DEFAULT_MODEL, AVAILABLE_MODELS } from './lib/constants';
import { EXAMPLE_PRESETS } from './lib/presets';
import {
  loadSessionState,
  saveSessionState,
  clearSessionState,
} from './lib/session';
import { InitialForm } from './components/InitialForm';
import { ChatPanel } from './components/ChatPanel';
import { ArtifactContent } from './components/ArtifactContent';
import { FullscreenDialog } from './components/FullscreenDialog';

const EMPTY_ARTIFACTS: Artifacts = {
  prompt: '',
  code: '',
  report: '',
  requirements: '',
  skill: '',
};

const ARTIFACT_TABS: {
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

const GENERATED_TABS: readonly ArtifactTab[] = [
  'prompt',
  'code',
  'report',
  'skill',
  'integration',
];

const MIN_LEFT_PANEL_WIDTH = 280;
const RESIZE_KEY_STEP = 24;

function getMaxLeftPanelWidth(): number {
  const viewportWidth =
    typeof window !== 'undefined' ? window.innerWidth : 1280;
  return Math.max(
    MIN_LEFT_PANEL_WIDTH,
    Math.min(800, Math.floor(viewportWidth * 0.6))
  );
}

function clampLeftPanelWidth(width: number): number {
  return Math.min(getMaxLeftPanelWidth(), Math.max(MIN_LEFT_PANEL_WIDTH, width));
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

interface FenceState {
  char: '`' | '~';
  length: number;
}

const STREAM_SECTION_PATTERNS: Array<{
  key: Exclude<StreamingSection, 'preamble' | null>;
  pattern: RegExp;
}> = [
  { key: 'prompt', pattern: /^optimized prompt$/i },
  { key: 'code', pattern: /^optimized code$/i },
  { key: 'report', pattern: /^429 error reduction report$/i },
  { key: 'requirements', pattern: /^`?requirements\.txt`?$/i },
  { key: 'skill', pattern: /^skill files$/i },
];

function detectStreamingSection(text: string): StreamingSection {
  if (!text.trim()) {
    return null;
  }

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let fence: FenceState | null = null;
  let lastSection: Exclude<StreamingSection, 'preamble' | null> | null = null;

  for (const line of lines) {
    if (fence === null) {
      const headingMatch = line.match(
        /^[ ]{0,3}#{2,3}[ \t]+(.+?)[ \t]*#*[ \t]*$/
      );
      if (headingMatch) {
        const cleaned = headingMatch[1]
          .replace(/\*\*/g, '')
          .replace(/^\d+[.)]\s*/, '')
          .replace(/:$/, '')
          .trim();

        for (const { key, pattern } of STREAM_SECTION_PATTERNS) {
          if (pattern.test(cleaned)) {
            lastSection = key;
            break;
          }
        }
        continue;
      }

      const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2];
        const char = marker[0] as '`' | '~';
        if (!(char === '`' && info.includes('`'))) {
          fence = { char, length: marker.length };
        }
      }
    } else {
      const closePattern =
        fence.char === '`'
          ? new RegExp(`^[ ]{0,3}\`{${fence.length},}[ \\t]*$`)
          : new RegExp(`^[ ]{0,3}~{${fence.length},}[ \\t]*$`);
      if (closePattern.test(line)) {
        fence = null;
      }
    }
  }

  return lastSection ?? 'preamble';
}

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

function parseRetrySeconds(response: Response): number | null {
  const retryAfter = response.headers.get('Retry-After');
  if (retryAfter) {
    const trimmed = retryAfter.trim();
    if (/^\d+$/.test(trimmed)) {
      const seconds = Number(trimmed);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.ceil(seconds);
      }
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
        if (diffSec > 0) {
          return diffSec;
        }
      }
    }
  }

  const rateLimitReset = response.headers.get('RateLimit-Reset');
  if (rateLimitReset) {
    const trimmed = rateLimitReset.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      const seconds =
        numeric > 1_000_000_000
          ? Math.ceil(numeric - Date.now() / 1000)
          : Math.ceil(numeric);
      if (seconds > 0) {
        return seconds;
      }
    }
  }

  return null;
}

function formatRateLimitMessage(
  response: Response,
  serverError?: string
): string {
  const waitSeconds = parseRetrySeconds(response);
  if (waitSeconds !== null && waitSeconds < 86_400) {
    return `Rate limit reached — please wait ~${waitSeconds}s before retrying.`;
  }
  return (
    serverError || 'Rate limit reached — please wait a moment before retrying.'
  );
}

export default function App() {
  const defaultPreset = EXAMPLE_PRESETS[0];
  const [hydratedSession] = useState(() => loadSessionState());

  const [messages, setMessages] = useState<Message[]>(
    () => hydratedSession?.messages ?? []
  );
  const [input, setInput] = useState('');

  // Initial form state
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    () => hydratedSession?.selectedPresetId ?? defaultPreset.id
  );
  const [initialPrompt, setInitialPrompt] = useState<string>(
    () => hydratedSession?.initialPrompt ?? defaultPreset.prompt
  );
  const [initialCode, setInitialCode] = useState<string>(
    () => hydratedSession?.initialCode ?? defaultPreset.code
  );
  const [submittedCode, setSubmittedCode] = useState<string>(
    () => hydratedSession?.submittedCode ?? ''
  );

  const [history, setHistory] = useState<ChatContent[]>(
    () => hydratedSession?.history ?? []
  );
  const [availableModels, setAvailableModels] = useState<string[]>([
    ...AVAILABLE_MODELS,
  ]);
  const [selectedModel, setSelectedModel] = useState<string>(
    () => hydratedSession?.selectedModel ?? DEFAULT_MODEL
  );
  const [activeTab, setActiveTab] = useState<ArtifactTab>(
    () => hydratedSession?.activeTab ?? 'prompt'
  );
  const [fullscreenTab, setFullscreenTab] = useState<ArtifactTab | null>(null);
  const [artifacts, setArtifacts] = useState<Artifacts>(
    () => hydratedSession?.artifacts ?? EMPTY_ARTIFACTS
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingSection, setStreamingSection] =
    useState<StreamingSection>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [mobilePane, setMobilePane] = useState<'chat' | 'artifacts'>('chat');

  const [enableModelFallback, setEnableModelFallback] = useState<boolean>(
    () => hydratedSession?.enableModelFallback ?? true
  );
  const [enableRegionalRouting, setEnableRegionalRouting] = useState<boolean>(
    () => hydratedSession?.enableRegionalRouting ?? true
  );

  const [leftPanelWidth, setLeftPanelWidth] = useState(() =>
    clampLeftPanelWidth(400)
  );
  const [maxLeftPanelWidth, setMaxLeftPanelWidth] = useState(() =>
    getMaxLeftPanelWidth()
  );

  const isResizingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const flushPartialOnStopRef = useRef<(() => void) | null>(null);
  const skipNextPersistRef = useRef(false);
  const tabRefs = useRef<Partial<Record<ArtifactTab, HTMLButtonElement | null>>>(
    {}
  );

  // Best-effort fetch of server model configuration
  useEffect(() => {
    const controller = new AbortController();

    fetch('/api/config', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { models?: unknown; defaultModel?: unknown } | null) => {
        if (!data) return;

        const models = Array.isArray(data.models)
          ? data.models.filter(
              (m): m is string => typeof m === 'string' && m.length > 0
            )
          : [];

        if (models.length > 0) {
          setAvailableModels(models);
          setSelectedModel((prev) => {
            if (hydratedSession?.selectedModel && models.includes(prev)) {
              return prev;
            }
            if (
              typeof data.defaultModel === 'string' &&
              models.includes(data.defaultModel)
            ) {
              return data.defaultModel;
            }
            return models.includes(prev) ? prev : models[0];
          });
        }
      })
      .catch(() => {
        // Fall back silently to AVAILABLE_MODELS / DEFAULT_MODEL
      });

    return () => {
      controller.abort();
    };
  }, [hydratedSession]);

  // Persist non-sensitive UI workspace state to sessionStorage when idle
  useEffect(() => {
    if (isGenerating) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }

    saveSessionState({
      initialPrompt,
      initialCode,
      selectedPresetId,
      enableModelFallback,
      enableRegionalRouting,
      selectedModel,
      activeTab,
      messages,
      history,
      artifacts,
      submittedCode,
    });
  }, [
    isGenerating,
    initialPrompt,
    initialCode,
    selectedPresetId,
    enableModelFallback,
    enableRegionalRouting,
    selectedModel,
    activeTab,
    messages,
    history,
    artifacts,
    submittedCode,
  ]);

  // Abort in-flight stream and pending rAF on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      flushPartialOnStopRef.current = null;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Clamp panel width on viewport resize
  useEffect(() => {
    const handleWindowResize = () => {
      setMaxLeftPanelWidth(getMaxLeftPanelWidth());
      setLeftPanelWidth((prev) => clampLeftPanelWidth(prev));
    };

    window.addEventListener('resize', handleWindowResize);
    return () => {
      window.removeEventListener('resize', handleWindowResize);
    };
  }, []);

  // Cancel reset confirmation automatically when chat becomes empty
  useEffect(() => {
    if (messages.length === 0 && confirmingReset) {
      setConfirmingReset(false);
    }
  }, [messages.length, confirmingReset]);

  const handleResizerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isResizingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    },
    []
  );

  const handleResizerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizingRef.current) return;
      setLeftPanelWidth(clampLeftPanelWidth(e.clientX));
    },
    []
  );

  const stopResizing = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizingRef.current) return;
      isResizingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    },
    []
  );

  const handleResizerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setLeftPanelWidth((prev) => clampLeftPanelWidth(prev - RESIZE_KEY_STEP));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setLeftPanelWidth((prev) => clampLeftPanelWidth(prev + RESIZE_KEY_STEP));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setLeftPanelWidth(MIN_LEFT_PANEL_WIDTH);
      } else if (e.key === 'End') {
        e.preventDefault();
        setLeftPanelWidth(getMaxLeftPanelWidth());
      }
    },
    []
  );

  const handleSelectPreset = useCallback((presetId: string) => {
    const preset = EXAMPLE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setInitialPrompt(preset.prompt);
    setInitialCode(preset.code);
  }, []);

  const handlePromptChange = useCallback((value: string) => {
    setInitialPrompt(value);
    setSelectedPresetId('custom');
  }, []);

  const handleCodeChange = useCallback((value: string) => {
    setInitialCode(value);
    setSelectedPresetId('custom');
  }, []);

  const cancelActiveStream = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    flushPartialOnStopRef.current = null;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    setIsGenerating(false);
    setStreamingSection(null);
  }, []);

  const confirmResetChat = useCallback(() => {
    cancelActiveStream();
    skipNextPersistRef.current = true;
    clearSessionState();
    setConfirmingReset(false);
    setFallbackNotice(null);
    setMessages([]);
    setArtifacts(EMPTY_ARTIFACTS);
    setHistory([]);
    setInput('');
    setSubmittedCode('');
    setMobilePane('chat');
  }, [cancelActiveStream]);

  const handleEditInputs = useCallback(() => {
    cancelActiveStream();
    skipNextPersistRef.current = true;
    clearSessionState();
    setConfirmingReset(false);
    setFallbackNotice(null);
    setMessages([]);
    setArtifacts(EMPTY_ARTIFACTS);
    setHistory([]);
    setInput('');
    setSubmittedCode('');
    setMobilePane('chat');
  }, [cancelActiveStream]);

  const handleStopGenerating = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const flushPartial = flushPartialOnStopRef.current;
    flushPartialOnStopRef.current = null;
    flushPartial?.();

    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setStreamingSection(null);
  }, []);

  const handleSend = useCallback(
    async (
      textToSend: string,
      textToDisplay?: string,
      submittedInputs?: SubmittedInputs
    ) => {
      if (isGenerating) return;

      const userId = crypto.randomUUID();
      const assistantId = crypto.randomUUID();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (submittedInputs) {
        setSubmittedCode(submittedInputs.code);
      }

      setConfirmingReset(false);
      setFallbackNotice(null);
      setStreamingSection(null);
      setMessages((prev) => [
        ...prev,
        {
          id: userId,
          role: 'user',
          text: textToSend,
          displayText: textToDisplay || textToSend,
          ...(submittedInputs ? { submittedInputs } : {}),
        },
        {
          id: assistantId,
          role: 'model',
          text: '',
        },
      ]);
      setIsGenerating(true);

      let fullText = '';
      let receivedDone = false;

      const flushUI = (stopped = false) => {
        const parsed = parseArtifacts(fullText);
        let bubbleText = parsed.hasArtifacts
          ? parsed.conversational ||
            'Artifacts updated in the panel on the right.'
          : fullText;

        if (stopped && !bubbleText.trim()) {
          bubbleText = '*(Generation stopped.)*';
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, text: bubbleText } : m
          )
        );

        setArtifacts((prev) => ({
          prompt: parsed.prompt || prev.prompt,
          code: parsed.code || prev.code,
          report: parsed.report || prev.report,
          requirements: parsed.requirements || prev.requirements,
          skill: parsed.skill || prev.skill,
        }));

        if (!stopped) {
          setStreamingSection(detectStreamingSection(fullText));
        }
      };

      flushPartialOnStopRef.current = () => {
        flushUI(true);
      };

      const scheduleFlush = () => {
        if (rafIdRef.current !== null) return;
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          flushUI(false);
        });
      };

      const cancelScheduledFlush = () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };

      const processLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;

        let event: ChatStreamEvent;
        try {
          event = JSON.parse(trimmed) as ChatStreamEvent;
        } catch {
          throw new Error('Received malformed response chunk from server.');
        }

        switch (event.type) {
          case 'meta':
            if (event.fallbackUsed) {
              setFallbackNotice(
                `Primary model rate-limited; responded with ${event.model}`
              );
            }
            break;
          case 'chunk':
            fullText += event.text;
            scheduleFlush();
            break;
          case 'error':
            throw new Error(
              event.error || 'An error occurred during generation.'
            );
          case 'done':
            receivedDone = true;
            break;
        }
      };

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: selectedModel,
            history,
            message: textToSend,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const errBody = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          if (response.status === 429) {
            throw new Error(formatRateLimitMessage(response, errBody.error));
          }
          throw new Error(
            errBody.error || `Request failed with status ${response.status}`
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let lineBuffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            lineBuffer += decoder.decode();
            for (const trailingLine of lineBuffer.split('\n')) {
              processLine(trailingLine);
            }
            break;
          }

          lineBuffer += decoder.decode(value, { stream: true });
          const lines = lineBuffer.split('\n');
          lineBuffer = lines.pop() ?? '';

          for (const line of lines) {
            processLine(line);
          }
        }

        cancelScheduledFlush();

        if (!receivedDone) {
          throw new Error(
            'Response stream ended unexpectedly before completion. Please try again.'
          );
        }

        flushUI(false);

        setHistory((prev) => [
          ...prev,
          { role: 'user', parts: [{ text: textToSend }] },
          { role: 'model', parts: [{ text: fullText }] },
        ]);
      } catch (err: unknown) {
        cancelScheduledFlush();

        if (isAbortError(err) || controller.signal.aborted) {
          return;
        }

        const errorMessage =
          err instanceof Error && err.message
            ? err.message
            : 'An error occurred.';

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  text: `**Error:** ${errorMessage}`,
                  isError: true,
                  retryRequest: {
                    textToSend,
                    ...(textToDisplay ? { textToDisplay } : {}),
                    ...(submittedInputs ? { submittedInputs } : {}),
                  },
                }
              : m
          )
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          flushPartialOnStopRef.current = null;
          setIsGenerating(false);
          setStreamingSection(null);
        }
      }
    },
    [history, isGenerating, selectedModel]
  );

  const handleInitialSubmit = useCallback(async () => {
    if (!initialPrompt.trim() && !initialCode.trim()) return;

    const submittedInputs: SubmittedInputs = {
      prompt: initialPrompt,
      code: initialCode,
      enableModelFallback,
      enableRegionalRouting,
    };

    const textToSend = `Inputs Provided by User:

User Prompt:
${initialPrompt || 'None provided.'}

Sample Code:
${initialCode || 'None provided.'}

Configuration Preferences:
- Model Fallback: ${enableModelFallback ? 'ENABLED' : 'DISABLED'}
- Regional Routing: ${enableRegionalRouting ? 'ENABLED' : 'DISABLED'}

Please ensure the generated code and report strictly follow these configuration preferences. If a feature is DISABLED, do NOT include it in the optimized code.`;

    const textToDisplay = `**Initial Request Submitted**\n\n**Prompt:** ${initialPrompt ? 'Provided' : 'None'}\n**Code:** ${initialCode ? 'Provided' : 'None'}\n**Model Fallback:** ${enableModelFallback ? 'Enabled' : 'Disabled'}\n**Regional Routing:** ${enableRegionalRouting ? 'Enabled' : 'Disabled'}`;

    await handleSend(textToSend, textToDisplay, submittedInputs);
  }, [
    enableModelFallback,
    enableRegionalRouting,
    handleSend,
    initialCode,
    initialPrompt,
  ]);

  const handleChatSubmit = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!input.trim() || isGenerating) return;
      const userText = input;
      setInput('');
      await handleSend(userText);
    },
    [handleSend, input, isGenerating]
  );

  const handleQuickChip = useCallback(
    async (chipText: string) => {
      if (isGenerating) return;
      await handleSend(chipText);
    },
    [handleSend, isGenerating]
  );

  const handleRetry = useCallback(
    async (failedMessageId: string) => {
      if (isGenerating) return;

      const failedIndex = messages.findIndex((m) => m.id === failedMessageId);
      if (failedIndex === -1) return;
      const failedMessage = messages[failedIndex];
      const retryRequest = failedMessage.retryRequest;
      if (!retryRequest) return;

      const idsToRemove = new Set<string>([failedMessageId]);
      if (failedIndex > 0 && messages[failedIndex - 1].role === 'user') {
        idsToRemove.add(messages[failedIndex - 1].id);
      }

      setMessages((prev) => prev.filter((m) => !idsToRemove.has(m.id)));
      await handleSend(
        retryRequest.textToSend,
        retryRequest.textToDisplay,
        retryRequest.submittedInputs
      );
    },
    [handleSend, isGenerating, messages]
  );

  const handleTabListKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const currentIndex = ARTIFACT_TABS.findIndex((t) => t.id === activeTab);
      if (currentIndex === -1) return;

      let nextIndex: number | null = null;
      if (e.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % ARTIFACT_TABS.length;
      } else if (e.key === 'ArrowLeft') {
        nextIndex =
          (currentIndex - 1 + ARTIFACT_TABS.length) % ARTIFACT_TABS.length;
      } else if (e.key === 'Home') {
        nextIndex = 0;
      } else if (e.key === 'End') {
        nextIndex = ARTIFACT_TABS.length - 1;
      }

      if (nextIndex === null) return;

      e.preventDefault();
      const nextTab = ARTIFACT_TABS[nextIndex].id;
      setActiveTab(nextTab);
      const nextButton = tabRefs.current[nextTab];
      nextButton?.focus();
      nextButton?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [activeTab]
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
              onChange={(e) => setSelectedModel(e.target.value)}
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
                  onClick={confirmResetChat}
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
            onEditInputs={handleEditInputs}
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
