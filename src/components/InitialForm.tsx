import type React from 'react';
import { useRef, useState } from 'react';
import { Send, Upload, AlertCircle } from 'lucide-react';
import {
  MAX_TEXT_CHARS,
  WARN_TEXT_CHARS,
  getCharCountClass,
  formatInitialRequestMessage,
} from '../lib/constants';
import { EXAMPLE_PRESETS } from '../lib/presets';
import { ToggleSwitch } from './ToggleSwitch';

const MAX_UPLOAD_BYTES = 500_000;
const ALLOWED_EXTENSIONS = /\.(py|txt)$/i;

export interface InitialFormProps {
  initialPrompt: string;
  initialCode: string;
  selectedPresetId: string;
  enableModelFallback: boolean;
  enableRegionalRouting: boolean;
  fallbackModel: string | null;
  isGenerating: boolean;
  onSelectPreset: (presetId: string) => void;
  onPromptChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onModelFallbackChange: (enabled: boolean) => void;
  onRegionalRoutingChange: (enabled: boolean) => void;
  onSubmit: () => void;
}

export function InitialForm({
  initialPrompt,
  initialCode,
  selectedPresetId,
  enableModelFallback,
  enableRegionalRouting,
  fallbackModel,
  isGenerating,
  onSelectPreset,
  onPromptChange,
  onCodeChange,
  onModelFallbackChange,
  onRegionalRoutingChange,
  onSubmit,
}: InitialFormProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const matchedPreset = EXAMPLE_PRESETS.find(
    (preset) => preset.id === selectedPresetId
  );
  const selectValue = matchedPreset ? matchedPreset.id : 'custom';

  const formattedRequestLength = formatInitialRequestMessage(
    initialPrompt,
    initialCode,
    enableModelFallback,
    enableRegionalRouting
  ).length;
  const isOverCombinedLimit = formattedRequestLength > MAX_TEXT_CHARS;
  const isNearCombinedLimit =
    !isOverCombinedLimit && formattedRequestLength > WARN_TEXT_CHARS;
  const isEmpty = !initialPrompt.trim() && !initialCode.trim();
  const canSubmit = !isEmpty && !isOverCombinedLimit && !isGenerating;

  const fallbackDescription = fallbackModel
    ? `Degrades to ${fallbackModel} when the primary model is rate-limited.`
    : 'Degrades to a secondary model tier when the primary model is rate-limited.';

  const handlePresetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const presetId = e.target.value;
    if (presetId === 'custom') return;
    setUploadError(null);
    onSelectPreset(presetId);
  };

  const readCodeFile = (file: File) => {
    if (!ALLOWED_EXTENSIONS.test(file.name)) {
      setUploadError('Only .py and .txt files can be loaded.');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        'Selected file exceeds the 500 KB upload size limit. Please choose a smaller file.'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setUploadError('Could not read file contents as text.');
        return;
      }
      if (reader.result.length > MAX_TEXT_CHARS) {
        setUploadError(
          `File has ${reader.result.length.toLocaleString()} characters, exceeding the ${MAX_TEXT_CHARS.toLocaleString()} character limit.`
        );
        return;
      }
      setUploadError(null);
      onCodeChange(reader.result);
    };
    reader.onerror = () => {
      setUploadError('Failed to read the selected file.');
    };
    reader.readAsText(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      readCodeFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      readCodeFile(file);
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (canSubmit) {
      onSubmit();
    }
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      className="flex flex-col gap-4 h-full min-h-0"
    >
      {/* Top Bar: Load Example Preset */}
      <div className="flex items-center gap-2 shrink-0">
        <label
          htmlFor="example-preset-select"
          className="text-xs text-gray-400 uppercase tracking-wider font-semibold shrink-0"
        >
          Load Example
        </label>
        <select
          id="example-preset-select"
          value={selectValue}
          onChange={handlePresetChange}
          title={matchedPreset?.description ?? 'Custom inputs'}
          className="flex-1 min-w-0 bg-gray-800 text-gray-200 text-xs rounded-lg px-2.5 py-2 border border-gray-700 focus:outline-none focus:border-blue-500 transition-colors"
        >
          {selectValue === 'custom' && <option value="custom">Custom</option>}
          {EXAMPLE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      {/* User Prompt */}
      <div className="shrink-0">
        <div className="flex items-center justify-between mb-1.5 gap-2">
          <label
            htmlFor="initial-prompt"
            className="block text-xs text-gray-400 uppercase tracking-wider font-semibold"
          >
            User Prompt
          </label>
          <div className="flex items-center gap-2.5">
            <span
              className={`text-[11px] tabular-nums ${getCharCountClass(initialPrompt.length)}`}
              aria-live="polite"
            >
              {initialPrompt.length.toLocaleString()} chars
            </span>
            <button
              type="button"
              onClick={() => onPromptChange('')}
              disabled={!initialPrompt}
              className="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Clear
            </button>
          </div>
        </div>
        <textarea
          id="initial-prompt"
          value={initialPrompt}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder="Describe your optimization goal or prompt..."
          className="w-full bg-gray-800 text-gray-200 text-sm leading-relaxed rounded-xl px-3.5 py-2.5 border border-gray-700 focus:outline-none focus:border-blue-500 resize-y h-28 min-h-24"
        />
      </div>

      {/* Sample Code with Upload & Drag-and-Drop */}
      <div className="flex-1 flex flex-col min-h-[200px]">
        <div className="flex items-center justify-between mb-1.5 gap-2 shrink-0">
          <label
            htmlFor="initial-code"
            className="block text-xs text-gray-400 uppercase tracking-wider font-semibold shrink-0"
          >
            Sample Code
          </label>
          <div className="flex items-center gap-2.5">
            <span
              className={`text-[11px] tabular-nums ${getCharCountClass(initialCode.length)}`}
              aria-live="polite"
            >
              {initialCode.length.toLocaleString()} chars
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
              title="Upload a .py or .txt file"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              Upload
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".py,.txt"
              onChange={handleFileInputChange}
              className="hidden"
              aria-label="Upload .py or .txt code file"
            />
            <button
              type="button"
              onClick={() => {
                setUploadError(null);
                onCodeChange('');
              }}
              disabled={!initialCode}
              className="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Clear
            </button>
          </div>
        </div>
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`relative flex-1 flex flex-col min-h-0 rounded-xl transition-all ${
            isDragging ? 'ring-2 ring-blue-500' : ''
          }`}
        >
          <textarea
            id="initial-code"
            value={initialCode}
            onChange={(e) => {
              if (uploadError) setUploadError(null);
              onCodeChange(e.target.value);
            }}
            placeholder="Paste your current implementation or drop a .py / .txt file here..."
            className={`w-full flex-1 min-h-[160px] bg-gray-800 text-gray-200 text-xs leading-relaxed rounded-xl px-3.5 py-2.5 border focus:outline-none focus:border-blue-500 resize-y font-mono block ${
              isDragging ? 'border-blue-500 bg-gray-800/90' : 'border-gray-700'
            }`}
          />
          {isDragging && (
            <div className="pointer-events-none absolute inset-0 rounded-xl bg-blue-950/70 border border-dashed border-blue-400 flex items-center justify-center text-xs font-medium text-blue-200">
              Drop .py or .txt file to load
            </div>
          )}
        </div>
        {uploadError && (
          <p
            role="alert"
            className="mt-1.5 flex items-center gap-1.5 text-xs text-red-400 shrink-0"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{uploadError}</span>
          </p>
        )}
      </div>

      {/* Resilience Strategies */}
      <div className="flex flex-col gap-3 p-3.5 bg-gray-800/50 rounded-xl border border-gray-700/50 shrink-0">
        <h2 className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
          Resilience Strategies
        </h2>

        <ToggleSwitch
          label="Model Fallback"
          description={fallbackDescription}
          checked={enableModelFallback}
          onChange={(e) => onModelFallbackChange(e.target.checked)}
          className="w-full"
        />

        <ToggleSwitch
          label="Regional Routing"
          description="Uses the global endpoint with a regional failover loop."
          checked={enableRegionalRouting}
          onChange={(e) => onRegionalRoutingChange(e.target.checked)}
          className="w-full"
        />
      </div>

      {isNearCombinedLimit && (
        <p
          role="status"
          className="text-xs text-amber-400 shrink-0 tabular-nums"
        >
          Approaching request limit ({formattedRequestLength.toLocaleString()} /{' '}
          {MAX_TEXT_CHARS.toLocaleString()} chars including formatting).
        </p>
      )}

      {isOverCombinedLimit && (
        <p
          role="alert"
          className="flex items-center gap-1.5 text-xs text-red-400 shrink-0 tabular-nums"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Formatted request exceeds the {MAX_TEXT_CHARS.toLocaleString()}{' '}
            character limit ({formattedRequestLength.toLocaleString()} /{' '}
            {MAX_TEXT_CHARS.toLocaleString()} —{' '}
            {(formattedRequestLength - MAX_TEXT_CHARS).toLocaleString()} over).
          </span>
        </p>
      )}

      <button
        type="submit"
        disabled={!canSubmit}
        className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded-lg transition-colors text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed shrink-0"
      >
        <Send className="w-4 h-4" aria-hidden="true" />
        Generate Artifacts
      </button>
    </form>
  );
}
