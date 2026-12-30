import React from 'react';
import { CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';
import type { VramEstimate } from '../types/studio';

export function VramBadge({ estimate, compact = false }: { estimate: VramEstimate; compact?: boolean }) {
  const Icon =
    estimate.tier === 'fits_in_vram'
      ? CheckCircle2
      : estimate.tier === 'fits_with_offload'
      ? AlertTriangle
      : ShieldAlert;

  const tone =
    estimate.tier === 'fits_in_vram'
      ? 'text-emerald-400'
      : estimate.tier === 'fits_with_offload'
      ? 'text-amber-400'
      : 'text-rose-400';

  if (compact) {
    return (
      <span
        title={`${estimate.summary} (Heuristic estimate, never a guarantee)`}
        className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${tone}`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span>{estimate.label}</span>
        <span className="font-mono tabular-nums text-[#8B99AB]">~{estimate.estimatedVramGb.toFixed(1)} GB est.</span>
      </span>
    );
  }

  return (
    <div className="rounded-lg border border-[#232C3A] bg-[#131922] px-3.5 py-2.5 text-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className={`inline-flex items-center gap-1.5 font-semibold ${tone}`}>
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span>{estimate.label}</span>
        </span>
        <span className="font-mono tabular-nums text-[#8B99AB]">
          ~{estimate.estimatedVramGb.toFixed(1)} GB VRAM · ~{estimate.estimatedRamGb.toFixed(1)} GB RAM · Estimate only
        </span>
      </div>
      {estimate.advice.length > 0 && (
        <div className="text-[#8B99AB] mt-1 leading-relaxed">{estimate.advice[0]}</div>
      )}
    </div>
  );
}
