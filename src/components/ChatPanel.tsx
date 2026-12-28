import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import {
  Send,
  Square,
  Bot,
  User,
  Info,
  RotateCcw,
  Pencil,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { Message, StreamingSection } from '../types';
import { REFINEMENT_CHIPS } from '../lib/presets';
import { MarkdownRenderer } from './MarkdownRenderer';

const MAX_FOLLOWUP_CHARS = 100_000;
const SHOW_COUNT_THRESHOLD = 50_000;
const WARN_CHARS = 80_000;

export interface ChatPanelProps {
  messages: Message[];
  input: string;
  isGenerating: boolean;
  streamingSection: StreamingSection;
  fallbackNotice: string | null;
  hasGeneratedArtifacts: boolean;
  onInputChange: (value: string) => void;
  onSubmit: (e?: React.FormEvent) => void;
  onStopGenerating: () => void;
  onRetry: (failedMessageId: string) => void;
  onEditInputs: () => void;
  onQuickChip: (chipText: string) => void;
}

function getStreamingStatusLabel(section: StreamingSection): string {
  switch (section) {
    case 'prompt':
      return 'Streaming Optimized Prompt...';
    case 'code':
      return 'Streaming Optimized Code...';
    case 'report':
      return 'Streaming 429 Report...';
    case 'requirements':
      return 'Streaming requirements.txt...';
    case 'skill':
      return 'Streaming SKILL.md...';
    case 'preamble':
    case null:
    default:
      return 'Thinking & verifying with Google Search...';
  }
}

export function ChatPanel({
  messages,
  input,
  isGenerating,
  streamingSection,
  fallbackNotice,
  hasGeneratedArtifacts,
  onInputChange,
  onSubmit,
  onStopGenerating,
  onRetry,
  onEditInputs,
  onQuickChip,
}: ChatPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);

  const handleScroll = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 80;
  }, []);

  useEffect(() => {
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({
        behavior: isGenerating ? 'auto' : 'smooth',
      });
    }
  }, [messages, isGenerating]);

  const hasSuccessfulReply = messages.some(
    (msg) => msg.role === 'model' && !msg.isError && msg.text.trim().length > 0
  );

  const isOverLimit = input.length > MAX_FOLLOWUP_CHARS;
  const charCountClass = isOverLimit
    ? 'text-red-400 font-medium'
    : input.length > WARN_CHARS
      ? 'text-amber-400'
      : 'text-gray-500';

  return (
    <>
      {/* Scrollable Message Thread */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto p-4 space-y-5"
      >
        {fallbackNotice && (
          <div
            role="status"
            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-700/60 text-amber-200 text-xs"
          >
            <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{fallbackNotice}</span>
          </div>
        )}

        {messages.map((msg) => {
          const isWaitingForFirstChunk =
            msg.role === 'model' && msg.text === '' && isGenerating;

          const bubbleClasses =
            msg.role === 'user'
              ? 'bg-blue-600 text-white'
              : msg.isError
                ? 'border border-red-800/70 bg-red-950/30 text-gray-200'
                : 'bg-gray-800 text-gray-200';

          return (
            <div
              key={msg.id}
              className={`flex gap-3 ${
                msg.role === 'user' ? 'flex-row-reverse' : ''
              }`}
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  msg.role === 'user' ? 'bg-blue-600' : 'bg-gray-700'
                }`}
              >
                {msg.role === 'user' ? (
                  <User className="w-4 h-4 text-white" aria-hidden="true" />
                ) : (
                  <Bot className="w-4 h-4 text-white" aria-hidden="true" />
                )}
              </div>

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${bubbleClasses}`}
              >
                {msg.submittedInputs ? (
                  <div className="space-y-2">
                    <div className="font-medium text-xs uppercase tracking-wider text-blue-100">
                      Initial Request
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-700/80 text-blue-50 border border-blue-400/30">
                        Model Fallback:{' '}
                        {msg.submittedInputs.enableModelFallback
                          ? 'Enabled'
                          : 'Disabled'}
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-700/80 text-blue-50 border border-blue-400/30">
                        Regional Routing:{' '}
                        {msg.submittedInputs.enableRegionalRouting
                          ? 'Enabled'
                          : 'Disabled'}
                      </span>
                    </div>

                    {msg.submittedInputs.prompt.trim() && (
                      <details className="group rounded-lg bg-blue-950/35 border border-blue-400/25 px-2.5 py-1.5">
                        <summary className="cursor-pointer text-xs font-medium text-blue-50 select-none flex items-center justify-between gap-2">
                          <span>Submitted Prompt</span>
                          <span className="text-[11px] text-blue-200/80 group-open:hidden">
                            Expand
                          </span>
                          <span className="text-[11px] text-blue-200/80 hidden group-open:inline">
                            Collapse
                          </span>
                        </summary>
                        <pre className="mt-2 pt-2 border-t border-blue-400/20 text-xs text-blue-50/95 whitespace-pre-wrap break-words font-sans max-h-48 overflow-y-auto">
                          {msg.submittedInputs.prompt}
                        </pre>
                      </details>
                    )}

                    {msg.submittedInputs.code.trim() && (
                      <details className="group rounded-lg bg-blue-950/35 border border-blue-400/25 px-2.5 py-1.5">
                        <summary className="cursor-pointer text-xs font-medium text-blue-50 select-none flex items-center justify-between gap-2">
                          <span>Submitted Code</span>
                          <span className="text-[11px] text-blue-200/80 group-open:hidden">
                            Expand
                          </span>
                          <span className="text-[11px] text-blue-200/80 hidden group-open:inline">
                            Collapse
                          </span>
                        </summary>
                        <pre className="mt-2 pt-2 border-t border-blue-400/20 text-xs text-blue-50/95 whitespace-pre-wrap break-words font-mono max-h-56 overflow-y-auto">
                          {msg.submittedInputs.code}
                        </pre>
                      </details>
                    )}
                  </div>
                ) : isWaitingForFirstChunk ? (
                  <div
                    className="flex items-center gap-2 py-1"
                    role="status"
                    aria-label="Generating response"
                  >
                    <div className="w-2 h-2 bg-gray-500 rounded-full animate-bounce" />
                    <div
                      className="w-2 h-2 bg-gray-500 rounded-full animate-bounce"
                      style={{ animationDelay: '150ms' }}
                    />
                    <div
                      className="w-2 h-2 bg-gray-500 rounded-full animate-bounce"
                      style={{ animationDelay: '300ms' }}
                    />
                  </div>
                ) : (
                  <>
                    <MarkdownRenderer
                      content={msg.displayText || msg.text}
                      className="prose prose-invert prose-sm max-w-none"
                    />
                    {msg.isError && !isGenerating && (
                      <div className="flex flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-red-800/40">
                        {msg.retryRequest && (
                          <button
                            type="button"
                            onClick={() => onRetry(msg.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-900/50 hover:bg-red-800/60 text-red-100 border border-red-700/60 transition-colors cursor-pointer"
                          >
                            <RotateCcw
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            />
                            Retry
                          </button>
                        )}
                        {!hasGeneratedArtifacts && (
                          <button
                            type="button"
                            onClick={onEditInputs}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition-colors cursor-pointer"
                          >
                            <Pencil
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            />
                            Edit Inputs
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Persistent Live Streaming Status Bar */}
      {isGenerating && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-2 bg-blue-950/35 border-t border-blue-900/50 flex items-center gap-2 text-xs text-blue-200 shrink-0"
        >
          <Loader2
            className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0"
            aria-hidden="true"
          />
          <span className="truncate">
            {getStreamingStatusLabel(streamingSection)}
          </span>
        </div>
      )}

      {/* Refinement Quick-Action Chips */}
      {!isGenerating && hasSuccessfulReply && REFINEMENT_CHIPS.length > 0 && (
        <div className="px-4 pt-2.5 pb-1 bg-[#171717] border-t border-gray-800 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <Sparkles
              className="w-3.5 h-3.5 text-gray-500 shrink-0"
              aria-hidden="true"
            />
            {REFINEMENT_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => onQuickChip(chip)}
                className="px-2.5 py-1 rounded-full text-xs text-gray-300 bg-gray-800/90 hover:bg-gray-700 hover:text-white border border-gray-700/80 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Follow-up Composer */}
      <div
        className={`p-3.5 bg-[#171717] shrink-0 ${
          !isGenerating && hasSuccessfulReply && REFINEMENT_CHIPS.length > 0
            ? ''
            : 'border-t border-gray-800'
        }`}
      >
        <form onSubmit={onSubmit} className="relative">
          <textarea
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!isGenerating && input.trim() && !isOverLimit) {
                  onSubmit();
                }
              }
            }}
            placeholder="Ask for tweaks or refinements..."
            aria-label="Follow-up message"
            className="w-full bg-gray-800 text-gray-200 text-sm rounded-xl pl-3.5 pr-12 py-2.5 border border-gray-700 focus:outline-none focus:border-blue-500 resize-none h-20 block"
          />

          {isGenerating ? (
            <button
              type="button"
              onClick={onStopGenerating}
              aria-label="Stop generating"
              title="Stop generating"
              className="absolute right-2.5 bottom-2.5 p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() || isOverLimit}
              aria-label="Send message"
              className="absolute right-2.5 bottom-2.5 p-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </form>

        {input.length > SHOW_COUNT_THRESHOLD && (
          <div className={`mt-1 text-right text-[11px] tabular-nums ${charCountClass}`}>
            {input.length.toLocaleString()} / {MAX_FOLLOWUP_CHARS.toLocaleString()} chars
          </div>
        )}
      </div>
    </>
  );
}
