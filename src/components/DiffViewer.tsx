import { useMemo } from 'react';
import { GitCompareArrows, Info } from 'lucide-react';
import { computeLineDiff, extractPrimaryCode } from '../lib/diff';

export interface DiffViewerProps {
  originalCode: string;
  optimizedCodeMarkdown: string;
}

export function DiffViewer({
  originalCode,
  optimizedCodeMarkdown,
}: DiffViewerProps) {
  const diff = useMemo(
    () =>
      computeLineDiff(originalCode, extractPrimaryCode(optimizedCodeMarkdown)),
    [originalCode, optimizedCodeMarkdown]
  );

  if (!originalCode.trim()) {
    return (
      <div className="rounded-lg border border-gray-800 bg-[#141414] p-6 text-center space-y-2">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-gray-800/80 text-gray-400">
          <Info className="w-5 h-5" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium text-gray-200">
          No original sample code to diff against
        </p>
        <p className="text-xs text-gray-400 max-w-md mx-auto">
          No original sample code was submitted with this request. Include
          sample code in your initial prompt to inspect a line-by-line diff
          against the optimized output.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-gray-800 bg-[#141414] overflow-hidden font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#181818] border-b border-gray-800 font-sans">
        <div className="flex items-center gap-2 text-gray-200 text-xs font-semibold">
          <GitCompareArrows
            className="w-4 h-4 text-blue-400 shrink-0"
            aria-hidden="true"
          />
          <span>Original vs. Optimized Code</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span
            className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-800/60 text-emerald-300 font-medium"
            aria-label={`${diff.added} lines added`}
          >
            +{diff.added}
          </span>
          <span
            className="px-2 py-0.5 rounded bg-rose-950/70 border border-rose-800/60 text-rose-300 font-medium"
            aria-label={`${diff.removed} lines removed`}
          >
            -{diff.removed}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
        <table
          className="w-full border-collapse"
          aria-label="Original versus optimized code diff"
        >
          <tbody>
            {diff.lines.map((line, index) => {
              const rowClass =
                line.type === 'add'
                  ? 'bg-emerald-950/45 text-emerald-200'
                  : line.type === 'remove'
                    ? 'bg-rose-950/45 text-rose-200'
                    : 'text-gray-300';

              const sign =
                line.type === 'add'
                  ? '+'
                  : line.type === 'remove'
                    ? '-'
                    : ' ';

              const signClass =
                line.type === 'add'
                  ? 'text-emerald-400'
                  : line.type === 'remove'
                    ? 'text-rose-400'
                    : 'text-gray-600';

              return (
                <tr
                  key={`${line.type}-${line.oldLineNumber ?? 'n'}-${line.newLineNumber ?? 'n'}-${index}`}
                  className={rowClass}
                >
                  <td className="w-11 px-2 py-0.5 text-right select-none text-gray-500 border-r border-gray-800/70 align-top tabular-nums">
                    {line.oldLineNumber ?? ''}
                  </td>
                  <td className="w-11 px-2 py-0.5 text-right select-none text-gray-500 border-r border-gray-800/70 align-top tabular-nums">
                    {line.newLineNumber ?? ''}
                  </td>
                  <td
                    className={`w-6 px-1.5 py-0.5 text-center select-none font-semibold align-top ${signClass}`}
                    aria-hidden="true"
                  >
                    {sign}
                  </td>
                  <td className="px-3 py-0.5 whitespace-pre align-top">
                    {line.text || ' '}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
