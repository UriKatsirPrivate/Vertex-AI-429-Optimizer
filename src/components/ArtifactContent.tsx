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
  DEFAULT_ZIP_FILENAME,
  downloadTextFile,
  downloadZipBundle,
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
  getContent,
  label = 'Download',
}: {
  filename: string;
  getContent: () => string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => downloadTextFile(filename, getContent())}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-md transition-colors text-xs font-medium cursor-pointer"
      title={`Download ${filename}`}
    >
      <Download className="w-3.5 h-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function DownloadAllButton({
  visible,
  onDownloadAll,
}: {
  visible: boolean;
  onDownloadAll: () => void;
}) {
  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={onDownloadAll}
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

interface ArtifactDocumentViewProps {
  tab: ArtifactTab;
  content: string;
  copyMode: 'code' | 'raw';
  copyLabel: string;
  downloadFilename: string;
  getDownloadContent: () => string;
  hasAnyArtifact: boolean;
  onDownloadAll: () => void;
  onOpenFullscreen?: (tab: ArtifactTab) => void;
}

function ArtifactDocumentView({
  tab,
  content,
  copyMode,
  copyLabel,
  downloadFilename,
  getDownloadContent,
  hasAnyArtifact,
  onDownloadAll,
  onOpenFullscreen,
}: ArtifactDocumentViewProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <CopyButton text={content} mode={copyMode} label={copyLabel} />
        <DownloadButton
          filename={downloadFilename}
          getContent={getDownloadContent}
        />
        <DownloadAllButton
          visible={hasAnyArtifact}
          onDownloadAll={onDownloadAll}
        />
        <FullscreenTrigger tab={tab} onOpenFullscreen={onOpenFullscreen} />
      </div>
      <MarkdownRenderer content={content} className={PROSE_CLASS} />
    </div>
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

  const hasIntegrationInputs = Boolean(artifacts.code || artifacts.prompt);

  const integrationGuide = useMemo(() => {
    if (tab !== 'integration' || !hasIntegrationInputs) return '';
    return generateIntegrationGuide(artifacts);
  }, [tab, hasIntegrationInputs, artifacts]);

  const hasAnyArtifact = Boolean(
    artifacts.prompt ||
      artifacts.code ||
      artifacts.report ||
      artifacts.requirements ||
      artifacts.skill
  );

  const handleDownloadAll = () => {
    const guide =
      integrationGuide ||
      (hasIntegrationInputs ? generateIntegrationGuide(artifacts) : '');
    const files = buildExportFiles(artifacts, guide);
    if (files.length === 0) return;
    downloadZipBundle(files, DEFAULT_ZIP_FILENAME);
  };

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
        <ArtifactDocumentView
          tab="prompt"
          content={artifacts.prompt}
          copyMode="raw"
          copyLabel="Copy Prompt"
          downloadFilename="optimized_prompt.md"
          getDownloadContent={() => artifacts.prompt.trim()}
          hasAnyArtifact={hasAnyArtifact}
          onDownloadAll={handleDownloadAll}
          onOpenFullscreen={onOpenFullscreen}
        />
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
          {(hasAnyArtifact || onOpenFullscreen) && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <DownloadAllButton
                visible={hasAnyArtifact}
                onDownloadAll={handleDownloadAll}
              />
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
                    getContent={() => extractPrimaryCode(artifacts.requirements)}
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
                    getContent={() => extractPrimaryCode(artifacts.code)}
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
        <ArtifactDocumentView
          tab="report"
          content={artifacts.report}
          copyMode="raw"
          copyLabel="Copy Report"
          downloadFilename="429_report.md"
          getDownloadContent={() => artifacts.report.trim()}
          hasAnyArtifact={hasAnyArtifact}
          onDownloadAll={handleDownloadAll}
          onOpenFullscreen={onOpenFullscreen}
        />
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
        <ArtifactDocumentView
          tab="skill"
          content={artifacts.skill}
          copyMode="code"
          copyLabel="Copy SKILL.md"
          downloadFilename="SKILL.md"
          getDownloadContent={() => extractPrimaryCode(artifacts.skill)}
          hasAnyArtifact={hasAnyArtifact}
          onDownloadAll={handleDownloadAll}
          onOpenFullscreen={onOpenFullscreen}
        />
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
        <ArtifactDocumentView
          tab="integration"
          content={integrationGuide}
          copyMode="raw"
          copyLabel="Copy Guide"
          downloadFilename="integration_guide.md"
          getDownloadContent={() => integrationGuide.trim()}
          hasAnyArtifact={hasAnyArtifact}
          onDownloadAll={handleDownloadAll}
          onOpenFullscreen={onOpenFullscreen}
        />
      );
    }

    case 'tips': {
      return (
        <ArtifactDocumentView
          tab="tips"
          content={PROMPT_TIPS_MD}
          copyMode="raw"
          copyLabel="Copy Tips"
          downloadFilename="prompt_tips.md"
          getDownloadContent={() => PROMPT_TIPS_MD.trim()}
          hasAnyArtifact={hasAnyArtifact}
          onDownloadAll={handleDownloadAll}
          onOpenFullscreen={onOpenFullscreen}
        />
      );
    }
  }
}
