import type {
  DependencyAdvisory,
  LocalModel,
  ModelType,
  OffloadStrategy,
  VramEstimate,
  WeightFormat,
} from '../src/types/studio.js';

export const RTX_3080_VRAM_GB = 8;
export const SYSTEM_RAM_GB = 32;

export function estimateVramCompatibility(input: {
  fileSizeBytes: number;
  baseModel?: string;
  type?: ModelType;
  format?: WeightFormat;
  width?: number;
  height?: number;
  frameCount?: number;
  strategy?: OffloadStrategy;
}): VramEstimate {
  const sizeGb = Math.max(0.05, input.fileSizeBytes / (1024 ** 3));
  const base = (input.baseModel || '').toLowerCase();
  const type = input.type || 'Checkpoint';
  const format = input.format || 'SafeTensors';
  const strategy = input.strategy || 'Balanced 8GB';

  let weightVram = sizeGb;
  if (type === 'LoRA' || type === 'LyCORIS' || type === 'Embedding') {
    weightVram = sizeGb * 1.15;
  } else if (type === 'VAE' || type === 'ControlNet') {
    weightVram = sizeGb * 1.25;
  } else {
    // Checkpoint runtime footprint multiplier
    if (base.includes('flux')) {
      weightVram = format === 'FP8' || format === 'NF4' || format === 'GGUF' ? sizeGb * 1.05 : sizeGb * 1.35;
    } else if (base.includes('sdxl') || base.includes('pony') || base.includes('illustrious')) {
      weightVram = sizeGb * 1.18;
    } else {
      weightVram = sizeGb * 1.15;
    }
  }

  // Resolution / activation overhead
  const px = (input.width || (base.includes('sdxl') || base.includes('flux') || base.includes('pony') || base.includes('illustrious') ? 1024 : 512)) *
    (input.height || (base.includes('sdxl') || base.includes('flux') || base.includes('pony') || base.includes('illustrious') ? 1024 : 512));
  const frames = Math.max(1, input.frameCount || 1);
  let activationGb = Math.max(1.1, (px / (1024 * 1024)) * 1.9);
  if (frames > 1) {
    activationGb += Math.min(6.5, (frames / 16) * 1.6);
  }

  // Apply offload reduction
  let offloadFactor = 1.0;
  let ramOverflow = 0;
  if (strategy === 'Balanced 8GB') {
    offloadFactor = type === 'Checkpoint' ? 0.72 : 1.0;
    ramOverflow = type === 'Checkpoint' ? weightVram * 0.35 : 0;
  } else if (strategy === 'Aggressive Offload') {
    offloadFactor = 0.52;
    ramOverflow = weightVram * 0.55;
  }

  const estimatedVramGb = Number(
    Math.max(0.4, (weightVram * offloadFactor) + (frames > 1 ? activationGb * 0.85 : activationGb * 0.7)).toFixed(1)
  );
  const estimatedRamGb = Number(
    Math.min(SYSTEM_RAM_GB - 2, Math.max(4.5, 4.5 + ramOverflow + weightVram * 0.5 + (frames > 1 ? 2.5 : 0.8))).toFixed(1)
  );

  // For standalone small companion files, evaluate paired base model overhead fairly
  const effectiveVram =
    type === 'LoRA' || type === 'LyCORIS' || type === 'Embedding'
      ? Number(Math.min(7.8, estimatedVramGb + (base.includes('flux') ? 3.9 : base.includes('sdxl') || base.includes('pony') || base.includes('illustrious') ? 2.8 : 1.6)).toFixed(1))
      : estimatedVramGb;

  const advice: string[] = [];
  if (effectiveVram <= 6.8) {
    if (frames > 16) {
      advice.push('Keep tiled VAE enabled for longer video frame sequences.');
    }
    advice.push('Expected to stay within the RTX 3080 8 GB GDDR6 budget.');
    return {
      tier: 'fits_in_vram',
      label: 'Fits in VRAM',
      estimatedVramGb: effectiveVram,
      estimatedRamGb,
      summary: `Estimate: ~${effectiveVram.toFixed(1)} GB VRAM / ~${estimatedRamGb.toFixed(1)} GB RAM on RTX 3080 8 GB.`,
      advice,
      isEstimate: true,
    };
  }

  if (effectiveVram <= 11.5) {
    advice.push('Enable sequential CPU offload into the 32 GB DDR4 pool.');
    advice.push('Enable tiled/sliced VAE decoding and SDPA/xFormers attention.');
    if (base.includes('flux') && format === 'SafeTensors') {
      advice.push('Prefer FP8, NF4, or GGUF quantized variants for smoother 8 GB execution.');
    }
    return {
      tier: 'fits_with_offload',
      label: 'Fits with Offload / Quantization',
      estimatedVramGb: effectiveVram,
      estimatedRamGb,
      summary: `Estimate: ~${effectiveVram.toFixed(1)} GB peak without offload; feasible via 32 GB RAM offloading.`,
      advice,
      isEstimate: true,
    };
  }

  advice.push('Switch to FP8 / NF4 / GGUF quantized weights if available.');
  advice.push('Use Aggressive Offload mode and enable tiled VAE decoding.');
  advice.push(frames > 1 ? 'Lower frame count or spatial resolution before running.' : 'Reduce target resolution or batch count.');
  return {
    tier: 'high_oom_risk',
    label: 'High OOM Risk',
    estimatedVramGb: effectiveVram,
    estimatedRamGb,
    summary: `Estimate: ~${effectiveVram.toFixed(1)} GB exceeds 8 GB VRAM even with standard headroom.`,
    advice,
    isEstimate: true,
  };
}

export function normalizeBaseModelFamily(raw: string): string {
  const s = (raw || '').toLowerCase();
  if (s.includes('flux')) return 'FLUX';
  if (s.includes('illustrious')) return 'Illustrious';
  if (s.includes('pony')) return 'Pony';
  if (s.includes('sdxl') || s.includes('xl')) return 'SDXL';
  if (s.includes('sd 1.5') || s.includes('sd15') || s.includes('1.5')) return 'SD 1.5';
  if (s.includes('sd 3') || s.includes('sd3')) return 'SD 3.5';
  if (s.includes('hunyuan')) return 'Hunyuan';
  if (s.includes('wan')) return 'Wan';
  if (s.includes('ltx')) return 'LTX-Video';
  return raw || 'Unknown';
}

export function runDependencyAdvisor(
  asset: {
    name: string;
    type: ModelType;
    baseModel: string;
    format?: WeightFormat;
  },
  inventory: LocalModel[]
): DependencyAdvisory[] {
  const advisories: DependencyAdvisory[] = [];
  const family = normalizeBaseModelFamily(asset.baseModel);
  const checkpoints = inventory.filter((m) => m.type === 'Checkpoint');
  const vaes = inventory.filter((m) => m.type === 'VAE');

  const matchingCheckpoint = checkpoints.some(
    (c) => normalizeBaseModelFamily(c.baseModel) === family
  );

  if (asset.type !== 'Checkpoint' && asset.type !== 'VAE' && !matchingCheckpoint) {
    advisories.push({
      id: `dep-ckpt-${family}`,
      severity: 'missing',
      title: `No matching ${family} checkpoint installed`,
      description: `${asset.name} (${asset.type}) targets ${family}, but your local Model Library has no installed ${family} base checkpoint.`,
      dependencyRole: 'checkpoint',
      expectedBaseModel: family,
      searchQuery: family,
      searchType: 'Checkpoint',
    });
  }

  if (family === 'FLUX' && asset.type === 'Checkpoint') {
    const hasFluxAe = vaes.some((v) =>
      `${v.name} ${v.fileName} ${v.baseModel}`.toLowerCase().includes('flux') ||
      `${v.name} ${v.fileName}`.toLowerCase().includes('ae')
    );
    if (!hasFluxAe) {
      advisories.push({
        id: 'dep-flux-ae',
        severity: 'warning',
        title: 'External FLUX AE / VAE recommended',
        description: 'FLUX checkpoints commonly require a dedicated AutoEncoder (ae.safetensors) and dual text encoders (CLIP-L & T5-XXL) when not bundled as an all-in-one file.',
        dependencyRole: 'ae',
        expectedBaseModel: 'FLUX',
        searchQuery: 'flux ae vae',
        searchType: 'VAE',
      });
    }
    advisories.push({
      id: 'dep-flux-te',
      severity: 'info',
      title: 'Text Encoders Check (CLIP-L & T5-XXL)',
      description: 'On RTX 3080 8 GB VRAM, prefer FP8 quantized T5-XXL text encoders with CPU offload into your 32 GB System RAM.',
      dependencyRole: 't5_xxl',
      expectedBaseModel: 'FLUX',
    });
  }

  if ((family === 'SDXL' || family === 'Pony' || family === 'Illustrious') && asset.type === 'Checkpoint') {
    const hasSdxlVae = vaes.some((v) => {
      const b = normalizeBaseModelFamily(v.baseModel);
      return b === 'SDXL' || b === 'Pony' || b === 'Illustrious' || v.name.toLowerCase().includes('sdxl');
    });
    if (!hasSdxlVae) {
      advisories.push({
        id: `dep-sdxl-vae-${family}`,
        severity: 'info',
        title: `Optional ${family} / SDXL FP16-Fix VAE`,
        description: 'Many checkpoints bundle a VAE, though an external SDXL FP16-fix VAE prevents black/NaN outputs on Ampere GPUs.',
        dependencyRole: 'vae',
        expectedBaseModel: family,
        searchQuery: 'sdxl vae fp16 fix',
        searchType: 'VAE',
      });
    }
  }

  if (family === 'SD 1.5' && asset.type === 'Checkpoint') {
    const hasSd15Vae = vaes.some((v) => normalizeBaseModelFamily(v.baseModel) === 'SD 1.5');
    if (!hasSd15Vae) {
      advisories.push({
        id: 'dep-sd15-vae',
        severity: 'info',
        title: 'Optional SD 1.5 ft-MSE VAE',
        description: 'Adding vae-ft-mse-840000-ema-pruned can improve skin tones and fine texture fidelity on SD 1.5 models.',
        dependencyRole: 'vae',
        expectedBaseModel: 'SD 1.5',
        searchQuery: 'ft-mse-840000',
        searchType: 'VAE',
      });
    }
  }

  if (asset.format === 'CKPT' || asset.format === 'PT' || asset.format === 'BIN') {
    advisories.push({
      id: 'dep-pickle-warning',
      severity: 'warning',
      title: 'Legacy pickle-based format detected',
      description: 'This weight format can execute arbitrary Python code on deserialization. Prefer SafeTensors equivalents whenever available.',
      dependencyRole: 'checkpoint',
    });
  }

  return advisories;
}
