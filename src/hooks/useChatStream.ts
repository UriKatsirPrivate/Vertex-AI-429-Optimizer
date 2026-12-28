import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Artifacts,
  ArtifactTab,
  ChatContent,
  ChatStreamEvent,
  Message,
  StreamingSection,
  SubmittedInputs,
} from '../types';
import { formatInitialRequestMessage } from '../lib/constants';
import { parseArtifacts } from '../lib/parser';
import { EXAMPLE_PRESETS } from '../lib/presets';
import {
  clearSessionState,
  loadSessionState,
  saveSessionState,
  type PersistedSession,
} from '../lib/session';
import { createNdjsonLineParser, formatRateLimitMessage } from '../lib/stream';

const EMPTY_ARTIFACTS: Artifacts = {
  prompt: '',
  code: '',
  report: '',
  requirements: '',
  skill: '',
};

const STREAM_FLUSH_INTERVAL_MS = 100;

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export interface UseChatStreamOptions {
  selectedModel: string;
  initialSession?: Partial<PersistedSession> | null;
}

export interface UseChatStreamResult {
  messages: Message[];
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  selectedPresetId: string;
  initialPrompt: string;
  initialCode: string;
  submittedCode: string;
  activeTab: ArtifactTab;
  setActiveTab: React.Dispatch<React.SetStateAction<ArtifactTab>>;
  artifacts: Artifacts;
  isGenerating: boolean;
  streamingSection: StreamingSection;
  fallbackNotice: string | null;
  enableModelFallback: boolean;
  setEnableModelFallback: React.Dispatch<React.SetStateAction<boolean>>;
  enableRegionalRouting: boolean;
  setEnableRegionalRouting: React.Dispatch<React.SetStateAction<boolean>>;
  handleSelectPreset: (presetId: string) => void;
  handlePromptChange: (value: string) => void;
  handleCodeChange: (value: string) => void;
  handleInitialSubmit: () => Promise<void>;
  handleChatSubmit: (e?: React.FormEvent) => Promise<void>;
  handleQuickChip: (chipText: string) => Promise<void>;
  handleRetry: (failedMessageId: string) => Promise<void>;
  handleStopGenerating: () => void;
  resetWorkspace: () => void;
}

export function useChatStream({
  selectedModel,
  initialSession,
}: UseChatStreamOptions): UseChatStreamResult {
  const defaultPreset = EXAMPLE_PRESETS[0];

  const fallbackSessionRef = useRef<Partial<PersistedSession> | null | undefined>(
    undefined
  );
  if (initialSession === undefined && fallbackSessionRef.current === undefined) {
    fallbackSessionRef.current = loadSessionState();
  }
  const hydrated =
    initialSession !== undefined ? initialSession : fallbackSessionRef.current;

  useEffect(() => {
    fallbackSessionRef.current = null;
  }, []);

  const [messages, setMessages] = useState<Message[]>(
    () => hydrated?.messages ?? []
  );
  const [input, setInput] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    () => hydrated?.selectedPresetId ?? defaultPreset.id
  );
  const [initialPrompt, setInitialPrompt] = useState<string>(
    () => hydrated?.initialPrompt ?? defaultPreset.prompt
  );
  const [initialCode, setInitialCode] = useState<string>(
    () => hydrated?.initialCode ?? defaultPreset.code
  );
  const [submittedCode, setSubmittedCode] = useState<string>(
    () => hydrated?.submittedCode ?? ''
  );
  const [history, setHistory] = useState<ChatContent[]>(
    () => hydrated?.history ?? []
  );
  const [activeTab, setActiveTab] = useState<ArtifactTab>(
    () => hydrated?.activeTab ?? 'prompt'
  );
  const [artifacts, setArtifacts] = useState<Artifacts>(
    () => hydrated?.artifacts ?? EMPTY_ARTIFACTS
  );
  const [enableModelFallback, setEnableModelFallback] = useState<boolean>(
    () => hydrated?.enableModelFallback ?? true
  );
  const [enableRegionalRouting, setEnableRegionalRouting] = useState<boolean>(
    () => hydrated?.enableRegionalRouting ?? true
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingSection, setStreamingSection] =
    useState<StreamingSection>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushPartialOnStopRef = useRef<(() => void) | null>(null);
  const skipNextPersistRef = useRef(false);

  const clearFlushTimer = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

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

  // Abort in-flight stream and clear pending flush timer on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      flushPartialOnStopRef.current = null;
      clearFlushTimer();
    };
  }, [clearFlushTimer]);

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
    clearFlushTimer();
    setIsGenerating(false);
    setStreamingSection(null);
  }, [clearFlushTimer]);

  const resetWorkspace = useCallback(() => {
    cancelActiveStream();
    skipNextPersistRef.current = true;
    clearSessionState();
    setFallbackNotice(null);
    setMessages([]);
    setArtifacts(EMPTY_ARTIFACTS);
    setHistory([]);
    setInput('');
    setSubmittedCode('');
  }, [cancelActiveStream]);

  const handleStopGenerating = useCallback(() => {
    clearFlushTimer();
    const flushPartial = flushPartialOnStopRef.current;
    flushPartialOnStopRef.current = null;
    flushPartial?.();

    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setStreamingSection(null);
  }, [clearFlushTimer]);

  const handleSend = useCallback(
    async (
      textToSend: string,
      textToDisplay?: string,
      submittedInputs?: SubmittedInputs
    ) => {
      if (isGenerating || abortControllerRef.current !== null) return;

      const userId = crypto.randomUUID();
      const assistantId = crypto.randomUUID();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (submittedInputs) {
        setSubmittedCode(submittedInputs.code);
      }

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
        if (!stopped && controller.signal.aborted) {
          return;
        }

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

        setArtifacts((prev) => {
          const nextPrompt = parsed.prompt || prev.prompt;
          const nextCode = parsed.code || prev.code;
          const nextReport = parsed.report || prev.report;
          const nextRequirements = parsed.requirements || prev.requirements;
          const nextSkill = parsed.skill || prev.skill;

          if (
            nextPrompt === prev.prompt &&
            nextCode === prev.code &&
            nextReport === prev.report &&
            nextRequirements === prev.requirements &&
            nextSkill === prev.skill
          ) {
            return prev;
          }

          return {
            prompt: nextPrompt,
            code: nextCode,
            report: nextReport,
            requirements: nextRequirements,
            skill: nextSkill,
          };
        });

        if (!stopped) {
          setStreamingSection(parsed.streamingSection);
        }
      };

      flushPartialOnStopRef.current = () => {
        flushUI(true);
      };

      const scheduleFlush = () => {
        if (flushTimerRef.current !== null) return;
        flushTimerRef.current = setTimeout(() => {
          flushTimerRef.current = null;
          if (controller.signal.aborted) return;
          flushUI(false);
        }, STREAM_FLUSH_INTERVAL_MS);
      };

      const handleEvents = (events: ChatStreamEvent[]) => {
        for (const event of events) {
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

        if (controller.signal.aborted) {
          return;
        }

        if (!response.ok || !response.body) {
          const errBody = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          if (response.status === 429) {
            throw new Error(
              formatRateLimitMessage(response.headers, errBody.error)
            );
          }
          throw new Error(
            errBody.error || `Request failed with status ${response.status}`
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const lineParser = createNdjsonLineParser();

        while (true) {
          const { value, done } = await reader.read();
          if (controller.signal.aborted) {
            return;
          }

          if (done) {
            const tail = decoder.decode();
            if (tail) {
              handleEvents(lineParser.push(tail));
            }
            handleEvents(lineParser.flush());
            break;
          }

          const chunk = decoder.decode(value, { stream: true });
          handleEvents(lineParser.push(chunk));
        }

        clearFlushTimer();

        if (controller.signal.aborted) {
          return;
        }

        if (!receivedDone) {
          throw new Error(
            'Response stream ended unexpectedly before completion. Please try again.'
          );
        }

        flushUI(false);

        if (fullText.trim().length > 0) {
          setHistory((prev) => [
            ...prev,
            { role: 'user', parts: [{ text: textToSend }] },
            { role: 'model', parts: [{ text: fullText }] },
          ]);
        }
      } catch (err: unknown) {
        clearFlushTimer();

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
    [clearFlushTimer, history, isGenerating, selectedModel]
  );

  const handleInitialSubmit = useCallback(async () => {
    if (isGenerating || abortControllerRef.current !== null) return;
    if (!initialPrompt.trim() && !initialCode.trim()) return;

    const submittedInputs: SubmittedInputs = {
      prompt: initialPrompt,
      code: initialCode,
      enableModelFallback,
      enableRegionalRouting,
    };

    const textToSend = formatInitialRequestMessage(
      initialPrompt,
      initialCode,
      enableModelFallback,
      enableRegionalRouting
    );

    const textToDisplay = `**Initial Request Submitted**\n\n**Prompt:** ${initialPrompt ? 'Provided' : 'None'}\n**Code:** ${initialCode ? 'Provided' : 'None'}\n**Model Fallback:** ${enableModelFallback ? 'Enabled' : 'Disabled'}\n**Regional Routing:** ${enableRegionalRouting ? 'Enabled' : 'Disabled'}`;

    await handleSend(textToSend, textToDisplay, submittedInputs);
  }, [
    enableModelFallback,
    enableRegionalRouting,
    handleSend,
    initialCode,
    initialPrompt,
    isGenerating,
  ]);

  const handleChatSubmit = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!input.trim() || isGenerating || abortControllerRef.current !== null) {
        return;
      }
      const userText = input;
      setInput('');
      await handleSend(userText);
    },
    [handleSend, input, isGenerating]
  );

  const handleQuickChip = useCallback(
    async (chipText: string) => {
      if (isGenerating || abortControllerRef.current !== null) return;
      await handleSend(chipText);
    },
    [handleSend, isGenerating]
  );

  const handleRetry = useCallback(
    async (failedMessageId: string) => {
      if (isGenerating || abortControllerRef.current !== null) return;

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

  return {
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
    resetWorkspace,
  };
}
