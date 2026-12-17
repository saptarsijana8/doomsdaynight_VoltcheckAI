import type { ShapDriver } from '../types/voltcheck';

interface ShapDriversPanelProps {
  drivers: ShapDriver[];
  sohPercent: number;
}

export function ShapDriversPanel({ drivers, sohPercent }: ShapDriversPanelProps) {
  const totalLoss = Math.max(0, 100 - sohPercent);

  const getBarColor = (effect: string) => {
    if (effect === 'Significantly Accelerated') return 'bg-rose-500';
    if (effect === 'Accelerated') return 'bg-amber-500';
    if (effect === 'Protective / Positive') return 'bg-emerald-500';
    return 'bg-cyan-500';
  };

  const getEffectTextColor = (effect: string) => {
    if (effect === 'Significantly Accelerated') return 'text-rose-400';
    if (effect === 'Accelerated') return 'text-amber-400';
    if (effect === 'Protective / Positive') return 'text-emerald-400';
    return 'text-slate-300';
  };

  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#111827] p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#1E293B]">
        <div>
          <h3 className="font-display text-lg font-semibold text-slate-50">
            Degradation Attribution
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Mileage/model baseline from the real-data tree model; stress factors from transparent adjustment terms. Share of {totalLoss.toFixed(1)}% total estimated capacity loss.
          </p>
        </div>
        <span className="font-mono-tabular text-xs text-slate-400">
          Total Loss: -{totalLoss.toFixed(1)}% SoH
        </span>
      </div>

      <div className="mt-5 space-y-4">
        {drivers.map((driver) => {
          const widthPct = Math.max(4, Math.min(100, driver.impact_pct));
          return (
            <div key={driver.factor} className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-100">{driver.factor}</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-xs text-slate-400">
                    {driver.evaluated_input}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono-tabular text-xs">
                  <span className={getEffectTextColor(driver.directional_effect)}>
                    {driver.directional_effect}
                  </span>
                  <span className="text-slate-200 font-semibold">
                    {driver.attributed_soh_loss_pct.toFixed(2)}% SoH ({driver.impact_pct.toFixed(1)}%)
                  </span>
                </div>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[#0B0E17]">
                <div
                  className={`h-full rounded-full ${getBarColor(driver.directional_effect)}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
