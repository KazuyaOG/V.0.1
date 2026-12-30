import type { VramEstimate, VramTier } from '../types/studio';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** i;
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '—';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number): string {
  if (!seconds || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

export function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function vramTierColors(tier: VramTier): { text: string; bg: string; label: string } {
  switch (tier) {
    case 'fits_in_vram':
      return { text: 'text-emerald-400', bg: 'bg-emerald-500/10', label: 'Fits in VRAM' };
    case 'fits_with_offload':
      return { text: 'text-amber-400', bg: 'bg-amber-500/10', label: 'Fits with Offload / Quantization' };
    case 'high_oom_risk':
      return { text: 'text-rose-400', bg: 'bg-rose-500/10', label: 'High OOM Risk' };
  }
}

export function clientEstimateVram(
  fileSizeBytes: number,
  baseModel = 'SDXL 1.0',
  width = 1024,
  height = 1024,
  frameCount = 1,
  strategy: 'Auto' | 'Balanced 8GB' | 'Aggressive Offload' | 'Max Quality' = 'Balanced 8GB',
  format = 'SafeTensors'
): VramEstimate {
  const sizeGb = Math.max(0.05, fileSizeBytes / 1024 ** 3);
  const base = baseModel.toLowerCase();
  const isQuant = format === 'FP8' || format === 'NF4' || format === 'GGUF';
  const weightVram = base.includes('flux')
    ? sizeGb * (isQuant ? 1.05 : 1.35)
    : sizeGb * 1.18;

  const px = width * height;
  let actGb = Math.max(1.1, (px / (1024 * 1024)) * 1.9);
  if (frameCount > 1) actGb += Math.min(6.5, (frameCount / 16) * 1.6);

  let factor = 1;
  let overflow = 0;
  if (strategy === 'Balanced 8GB') {
    factor = 0.72;
    overflow = weightVram * 0.35;
  } else if (strategy === 'Aggressive Offload') {
    factor = 0.52;
    overflow = weightVram * 0.55;
  }

  const estimatedVramGb = Number(
    Math.max(0.6, weightVram * factor + (frameCount > 1 ? actGb * 0.85 : actGb * 0.7)).toFixed(1)
  );
  const estimatedRamGb = Number(
    Math.min(30, Math.max(4.5, 4.5 + overflow + weightVram * 0.5 + (frameCount > 1 ? 2.5 : 0.8))).toFixed(1)
  );

  if (estimatedVramGb <= 6.8) {
    return {
      tier: 'fits_in_vram',
      label: 'Fits in VRAM',
      estimatedVramGb,
      estimatedRamGb,
      summary: `Estimate only: ~${estimatedVramGb} GB VRAM / ~${estimatedRamGb} GB RAM`,
      advice: ['Expected to fit within the RTX 3080 8 GB GDDR6 budget.'],
      isEstimate: true,
    };
  }
  if (estimatedVramGb <= 11.5) {
    return {
      tier: 'fits_with_offload',
      label: 'Fits with Offload / Quantization',
      estimatedVramGb,
      estimatedRamGb,
      summary: `Estimate only: ~${estimatedVramGb} GB peak; use 32 GB RAM offload`,
      advice: ['Enable sequential CPU offload and tiled VAE decoding.'],
      isEstimate: true,
    };
  }
  return {
    tier: 'high_oom_risk',
    label: 'High OOM Risk',
    estimatedVramGb,
    estimatedRamGb,
    summary: `Estimate only: ~${estimatedVramGb} GB exceeds 8 GB VRAM`,
    advice: ['Use FP8/NF4/GGUF weights, Aggressive Offload, or lower resolution/frames.'],
    isEstimate: true,
  };
}
