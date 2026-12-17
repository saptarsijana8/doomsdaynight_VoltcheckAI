import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DegradationPoint } from '../types/voltcheck';

interface DegradationChartProps {
  data: DegradationPoint[];
  currentCycles: number;
  currentSoh: number;
}

export function DegradationChart({ data, currentCycles, currentSoh }: DegradationChartProps) {
  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#111827] p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#1E293B]">
        <div>
          <h3 className="font-display text-lg font-semibold text-slate-50">
            8-Year State of Health Trajectory
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Projected capacity retention across 2,000 equivalent cycles compared against illustrative aging bands
          </p>
        </div>
        <div className="font-mono-tabular text-xs text-cyan-400">
          Current Position: {Math.round(currentCycles)} cycles · {currentSoh.toFixed(1)}% SoH
        </div>
      </div>

      <div className="mt-5 h-[280px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
            <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="cycles"
              stroke="#64748B"
              tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              tickFormatter={(v) => `${v}c`}
            />
            <YAxis
              domain={[50, 100]}
              stroke="#64748B"
              tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              tickFormatter={(v) => `${v}%`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#161F30',
                borderColor: '#334155',
                borderRadius: '8px',
                fontFamily: 'JetBrains Mono, monospace',
                fontSize: '12px',
                color: '#F8FAFC',
              }}
              labelFormatter={(label, payload) => {
                const yr = payload?.[0]?.payload?.year ?? '';
                return `${label} cycles (Year ${yr})`;
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: '12px', fontFamily: 'DM Sans, sans-serif', paddingTop: '8px' }}
            />
            <ReferenceLine
              y={80}
              stroke="#F59E0B"
              strokeDasharray="4 4"
              label={{
                value: '80% End-of-First-Life',
                position: 'insideBottomLeft',
                fill: '#F59E0B',
                fontSize: 10,
                fontFamily: 'JetBrains Mono',
              }}
            />
            <Line
              type="monotone"
              dataKey="gentle_ac_soh"
              name="Gentle AC Reference"
              stroke="#10B981"
              strokeDasharray="5 4"
              strokeWidth={1.75}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="mixed_soh"
              name="Mixed Charging Reference"
              stroke="#94A3B8"
              strokeDasharray="5 4"
              strokeWidth={1.75}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="heavy_dcfc_soh"
              name="Heavy DCFC + Heat Reference"
              stroke="#EF4444"
              strokeDasharray="5 4"
              strokeWidth={1.75}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="evaluated_vehicle_soh"
              name="Evaluated Vehicle"
              stroke="#06B6D4"
              strokeWidth={2.75}
              dot={{ r: 3.5, fill: '#06B6D4', stroke: '#07090E', strokeWidth: 1.5 }}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
