import { useEffect, useMemo, useState } from 'react';
import {
  Terminal,
  FileCode,
  FileText,
  BookOpen,
  Layers,
  Maximize2,
  Download,
  Archive,
  Code2,
  GitCompareArrows,
} from 'lucide-react';
import type { Artifacts, ArtifactTab } from '../types';
import { generateIntegrationGuide, PROMPT_TIPS_MD } from '../lib/constants';
import { extractPrimaryCode } from '../lib/diff';
import {
  buildExportFiles,
  downloadTextFile,
  downloadZipBundle,
  type ExportFile,
} from '../lib/export';
import { MarkdownRenderer } from './MarkdownRenderer';
import { CopyButton } from './CopyButton';
import { DiffViewer } from './DiffViewer';
import { ArtifactOverview } from './ArtifactOverview';

export interface ArtifactContentProps {
  tab: ArtifactTab;
  artifacts: Artifacts;
  submittedCode?: string;
  enableModelFallback?: boolean;
  enableRegionalRouting?: boolean;
  onOpenFullscreen?: (tab: ArtifactTab) => void;
}

const PROSE_CLASS = 'prose prose-invert max-w-none';
const ZIP_BUNDLE_NAME = 'vertex-ai-429-optimizer-artifacts.zip';

function EmptyState({
  icon,
  message,
}: {
  icon: React.ReactNode;
  message: string;
}) {
  return (
    <div className="text-gray-500 text-center mt-32 flex flex-col items-center gap-4">
      {icon}
      <p>{message}</p>
    </div>
  );
}

function DownloadButton({
  filename,
  content,
  label = 'Download',
}: {
  filename: string;
  content: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => downloadTextFile(filename, content)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-md transition-colors text-xs font-medium cursor-pointer"
      title={`Download ${filename}`}
    >
      <Download className="w-3.5 h-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function DownloadAllButton({ files }: { files: ExportFile[] }) {
  if (files.length === 0) return null;

  return (
    <button
      type="button"
      onClick={() => downloadZipBundle(files, ZIP_BUNDLE_NAME)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 rounded-md transition-colors text-xs font-medium cursor-pointer"
      title="Download all generated artifacts as a .zip bundle"
    >
      <Archive className="w-3.5 h-3.5" aria-hidden="true" />
      Download All (.zip)
    </button>
  );
}

function FullscreenTrigger({
  tab,
  onOpenFullscreen,
}: {
  tab: ArtifactTab;
  onOpenFullscreen?: (tab: ArtifactTab) => void;
}) {
  if (!onOpenFullscreen) return null;

  return (
    <button
      type="button"
      onClick={() => onOpenFullscreen(tab)}
      className="p-2 text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 rounded-md transition-colors cursor-pointer"
      title="Fullscreen"
      aria-label="Open fullscreen view"
    >
      <Maximize2 className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}

export function ArtifactContent({
  tab,
  artifacts,
  submittedCode,
  enableModelFallback = true,
  enableRegionalRouting = true,
  onOpenFullscreen,
}: ArtifactContentProps) {
  const [codeView, setCodeView] = useState<'code' | 'diff'>('code');
  const hasSubmittedCode = Boolean(submittedCode?.trim());

  useEffect(() => {
    if (!hasSubmittedCode) {
      setCodeView('code');
    }
  }, [hasSubmittedCode]);

  const integrationGuide = useMemo(() => {
    if (!artifacts.code && !artifacts.prompt) return '';
    return generateIntegrationGuide(artifacts);
  }, [artifacts]);

  const exportFiles = useMemo(
    () => buildExportFiles(artifacts, integrationGuide),
    [artifacts, integrationGuide]
  );

  const hasAnyArtifact = Boolean(
    artifacts.prompt ||
      artifacts.code ||
      artifacts.report ||
      artifacts.requirements ||
      artifacts.skill
  );

  const renderEmptyOrOverview = (
    icon: React.ReactNode,
    waitingMessage: string
  ) => {
    if (!hasAnyArtifact) {
      return (
        <ArtifactOverview
          enableModelFallback={enableModelFallback}
          enableRegionalRouting={enableRegionalRouting}
        />
      );
    }

    return <EmptyState icon={icon} message={waitingMessage} />;
  };

  switch (tab) {
    case 'prompt': {
      if (!artifacts.prompt) {
        return renderEmptyOrOverview(
          <Terminal className="w-12 h-12 text-gray-700" aria-hidden="true" />,
          'Optimized prompt has not arrived yet.'
        );
      }

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyButton text={artifacts.prompt} mode="raw" label="Copy Prompt" />
            <DownloadButton
              filename="optimized_prompt.md"
              content={artifacts.prompt.trim()}
            />
            <DownloadAllButton files={exportFiles} />
            <FullscreenTrigger tab="prompt" onOpenFullscreen={onOpenFullscreen} />
          </div>
          <MarkdownRenderer content={artifacts.prompt} className={PROSE_CLASS} />
        </div>
      );
    }

    case 'code': {
      if (!artifacts.code && !artifacts.requirements) {
        return renderEmptyOrOverview(
          <FileCode className="w-12 h-12 text-gray-700" aria-hidden="true" />,
          'Optimized code has not arrived yet.'
        );
      }

      return (
        <div className="space-y-6">
          {(exportFiles.length > 0 || onOpenFullscreen) && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <DownloadAllButton files={exportFiles} />
              <FullscreenTrigger tab="code" onOpenFullscreen={onOpenFullscreen} />
            </div>
          )}

          {artifacts.requirements && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-semibold text-gray-100 m-0">
                  requirements.txt
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton
                    text={artifacts.requirements}
                    mode="code"
                    label="Copy requirements.txt"
                  />
                  <DownloadButton
                    filename="requirements.txt"
                    content={extractPrimaryCode(artifacts.requirements)}
                  />
                </div>
              </div>
              <MarkdownRenderer
                content={artifacts.requirements}
                className={PROSE_CLASS}
              />
            </section>
          )}

          {artifacts.code && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-xl font-semibold text-gray-100 m-0">
                    Optimized Code
                  </h2>
                  <div
                    role="group"
                    aria-label="Code view mode"
                    className="inline-flex items-center rounded-md bg-[#161616] border border-gray-800 p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={codeView === 'code'}
                      onClick={() => setCodeView('code')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                        codeView === 'code'
                          ? 'bg-gray-800 text-white'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Code
                    </button>
                    <button
                      type="button"
                      aria-pressed={codeView === 'diff'}
                      onClick={() => setCodeView('diff')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                        codeView === 'diff'
                          ? 'bg-gray-800 text-white'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <GitCompareArrows
                        className="w-3.5 h-3.5"
                        aria-hidden="true"
                      />
                      Diff
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton
                    text={artifacts.code}
                    mode="code"
                    label="Copy Code"
                  />
                  <DownloadButton
                    filename="optimized_code.py"
                    content={extractPrimaryCode(artifacts.code)}
                  />
                </div>
              </div>

              {codeView === 'diff' ? (
                <DiffViewer
                  originalCode={submittedCode ?? ''}
                  optimizedCodeMarkdown={artifacts.code}
                />
              ) : (
                <MarkdownRenderer
                  content={artifacts.code}
                  className={PROSE_CLASS}
                />
              )}
            </section>
          )}
        </div>
      );
    }

    case 'report': {
      if (!artifacts.report) {
        return renderEmptyOrOverview(
          <FileText className="w-12 h-12 text-gray-700" aria-hidden="true" />,
          '429 error reduction report has not arrived yet.'
        );
      }

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyButton text={artifacts.report} mode="raw" label="Copy Report" />
            <DownloadButton
              filename="429_report.md"
              content={artifacts.report.trim()}
            />
            <DownloadAllButton files={exportFiles} />
            <FullscreenTrigger tab="report" onOpenFullscreen={onOpenFullscreen} />
          </div>
          <MarkdownRenderer content={artifacts.report} className={PROSE_CLASS} />
        </div>
      );
    }

    case 'skill': {
      if (!artifacts.skill) {
        return renderEmptyOrOverview(
          <BookOpen className="w-12 h-12 text-gray-700" aria-hidden="true" />,
          'SKILL.md has not arrived yet.'
        );
      }

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyButton text={artifacts.skill} mode="code" label="Copy SKILL.md" />
            <DownloadButton
              filename="SKILL.md"
              content={extractPrimaryCode(artifacts.skill)}
            />
            <DownloadAllButton files={exportFiles} />
            <FullscreenTrigger tab="skill" onOpenFullscreen={onOpenFullscreen} />
          </div>
          <MarkdownRenderer content={artifacts.skill} className={PROSE_CLASS} />
        </div>
      );
    }

    case 'integration': {
      if (!integrationGuide) {
        return renderEmptyOrOverview(
          <Layers className="w-12 h-12 text-gray-700" aria-hidden="true" />,
          'Integration guide will appear once code or prompt is generated.'
        );
      }

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyButton
              text={integrationGuide}
              mode="raw"
              label="Copy Guide"
            />
            <DownloadButton
              filename="integration_guide.md"
              content={integrationGuide.trim()}
            />
            <DownloadAllButton files={exportFiles} />
            <FullscreenTrigger
              tab="integration"
              onOpenFullscreen={onOpenFullscreen}
            />
          </div>
          <MarkdownRenderer
            content={integrationGuide}
            className={PROSE_CLASS}
          />
        </div>
      );
    }

    case 'tips': {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyButton text={PROMPT_TIPS_MD} mode="raw" label="Copy Tips" />
            <DownloadButton
              filename="prompt_tips.md"
              content={PROMPT_TIPS_MD.trim()}
            />
            <DownloadAllButton files={exportFiles} />
            <FullscreenTrigger tab="tips" onOpenFullscreen={onOpenFullscreen} />
          </div>
          <MarkdownRenderer content={PROMPT_TIPS_MD} className={PROSE_CLASS} />
        </div>
      );
    }
  }
}
