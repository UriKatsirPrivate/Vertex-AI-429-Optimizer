import { ShieldCheck } from 'lucide-react';
import { STRATEGY_SUMMARIES, type StrategySummary } from '../lib/presets';

export interface ArtifactOverviewProps {
  enableModelFallback: boolean;
  enableRegionalRouting: boolean;
}

function getStrategyStatus(
  strategy: StrategySummary,
  enableModelFallback: boolean,
  enableRegionalRouting: boolean
): { label: string; pillClass: string; isDisabled: boolean } {
  if (strategy.toggleKey === 'modelFallback') {
    return enableModelFallback
      ? {
          label: 'Enabled',
          pillClass:
            'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60',
          isDisabled: false,
        }
      : {
          label: 'Disabled',
          pillClass: 'bg-gray-800/80 text-gray-400 border border-gray-700/70',
          isDisabled: true,
        };
  }

  if (strategy.toggleKey === 'regionalRouting') {
    return enableRegionalRouting
      ? {
          label: 'Enabled',
          pillClass:
            'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60',
          isDisabled: false,
        }
      : {
          label: 'Disabled',
          pillClass: 'bg-gray-800/80 text-gray-400 border border-gray-700/70',
          isDisabled: true,
        };
  }

  return {
    label: 'Always on',
    pillClass: 'bg-blue-950/70 text-blue-300 border border-blue-800/60',
    isDisabled: false,
  };
}

export function ArtifactOverview({
  enableModelFallback,
  enableRegionalRouting,
}: ArtifactOverviewProps) {
  return (
    <div className="space-y-8 py-2">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 text-blue-400 text-xs font-semibold uppercase tracking-wider">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>Vertex AI HTTP 429 Prevention</span>
        </div>
        <h2 className="text-2xl font-semibold text-gray-100 tracking-tight">
          Rate-Limit Resilience Playbook
        </h2>
        <p className="text-sm text-gray-400 max-w-2xl leading-relaxed">
          Click <strong className="text-gray-200 font-medium">Generate Artifacts</strong> on the
          left to rewrite your prompt and code with the active resilience
          strategies below and stream production-ready deliverables into these
          tabs.
        </p>
      </header>

      <section aria-label="Resilience strategies" className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {STRATEGY_SUMMARIES.map((strategy) => {
            const status = getStrategyStatus(
              strategy,
              enableModelFallback,
              enableRegionalRouting
            );

            return (
              <div
                key={strategy.id}
                className={`rounded-xl border border-gray-800 bg-[#141414] p-4 flex flex-col gap-2 transition-opacity ${
                  status.isDisabled ? 'opacity-60' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-gray-800/90 text-gray-300 font-mono text-xs font-semibold shrink-0">
                      {strategy.number}
                    </span>
                    <h3 className="text-sm font-semibold text-gray-100 leading-snug">
                      {strategy.title}
                    </h3>
                  </div>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${status.pillClass}`}
                  >
                    {status.label}
                  </span>
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  {strategy.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
