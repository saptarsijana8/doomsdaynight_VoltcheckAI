import type { VerdictType } from '../types/voltcheck';

interface SohArcGaugeProps {
  sohPercent: number;
  usableKwh: number;
  nominalKwh: number;
  verdict: VerdictType;
}

export function SohArcGauge({ sohPercent, usableKwh, nominalKwh, verdict }: SohArcGaugeProps) {
  const radius = 84;
  const strokeWidth = 14;
  const cx = 110;
  const cy = 104;

  // 240 degree sweep from 150deg to 390deg
  const startAngle = 150;
  const totalSweep = 240;

  const polarToCartesian = (angleDeg: number, r = radius) => {
    const rad = (angleDeg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const describeArc = (start: number, end: number) => {
    const s = polarToCartesian(start);
    const e = polarToCartesian(end);
    const largeArc = end - start <= 180 ? '0' : '1';
    return `M ${s.x} ${s.y} A ${radius} ${radius} 0 ${largeArc} 1 ${e.x} ${e.y}`;
  };

  // Scale gauge range from 50% -> 100% for crisp visual resolution
  const normalized = Math.max(0, Math.min(1, (sohPercent - 50) / 50));
  const valueEndAngle = startAngle + totalSweep * normalized;

  // 80.0% End-of-First-Life threshold marker
  const eolNormalized = (80 - 50) / 50;
  const eolAngle = startAngle + totalSweep * eolNormalized;
  const eolInner = polarToCartesian(eolAngle, radius - 11);
  const eolOuter = polarToCartesian(eolAngle, radius + 11);

  const arcColor =
    verdict === 'Buy'
      ? '#10B981'
      : verdict === 'Negotiate'
        ? '#F59E0B'
        : '#EF4444';

  return (
    <div className="flex flex-col items-center justify-center">
      <svg
        viewBox="0 0 220 176"
        className="w-full max-w-[230px]"
        role="img"
        aria-label={`Predicted State of Health ${sohPercent.toFixed(1)} percent`}
      >
        <path
          d={describeArc(startAngle, startAngle + totalSweep)}
          fill="none"
          stroke="#1E293B"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />

        {normalized > 0.01 && (
          <path
            d={describeArc(startAngle, valueEndAngle)}
            fill="none"
            stroke={arcColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        )}

        {/* 80% Industry End-of-First-Life Threshold Marker */}
        <line
          x1={eolInner.x}
          y1={eolInner.y}
          x2={eolOuter.x}
          y2={eolOuter.y}
          stroke="#F8FAFC"
          strokeWidth={2}
        />
        <text
          x={eolOuter.x - 10}
          y={eolOuter.y - 6}
          fill="#94A3B8"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
          textAnchor="end"
        >
          80% EoL
        </text>

        <text
          x={cx}
          y={cy - 4}
          fill="#F8FAFC"
          fontSize="30"
          fontWeight="700"
          fontFamily="JetBrains Mono, monospace"
          textAnchor="middle"
        >
          {sohPercent.toFixed(1)}%
        </text>
        <text
          x={cx}
          y={cy + 18}
          fill="#94A3B8"
          fontSize="11"
          fontFamily="JetBrains Mono, monospace"
          textAnchor="middle"
        >
          {usableKwh.toFixed(1)} / {nominalKwh.toFixed(1)} kWh
        </text>
        <text
          x={cx}
          y={cy + 46}
          fill="#64748B"
          fontSize="10"
          fontFamily="DM Sans, sans-serif"
          textAnchor="middle"
        >
          50% floor — 100% nominal
        </text>
      </svg>
    </div>
  );
}
