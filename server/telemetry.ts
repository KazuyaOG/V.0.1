import os from 'node:os';
import fs from 'node:fs/promises';
import type { HardwareTelemetry } from '../src/types/studio.js';
import {
  GALLERY_ROOT,
  MODELS_ROOT,
  THUMBNAIL_CACHE_ROOT,
  computeDirSizeBytes,
} from './paths.js';
import { RTX_3080_VRAM_GB, SYSTEM_RAM_GB } from './vram.js';
import { cudaWorker } from './cudaWorker.js';

export async function getHardwareTelemetry(): Promise<HardwareTelemetry> {
  const totalMem = os.totalmem() / (1024 ** 3);
  const freeMem = os.freemem() / (1024 ** 3);
  const usedMem = Math.max(0, totalMem - freeMem);

  let diskFreeGb: number | null = null;
  let diskTotalGb: number | null = null;
  try {
    const stat = await fs.statfs(MODELS_ROOT);
    diskFreeGb = Number(((Number(stat.bavail) * Number(stat.bsize)) / (1024 ** 3)).toFixed(1));
    diskTotalGb = Number(((Number(stat.blocks) * Number(stat.bsize)) / (1024 ** 3)).toFixed(1));
  } catch {
    diskFreeGb = null;
    diskTotalGb = null;
  }

  const [modelsDiskBytes, galleryDiskBytes, thumbnailCacheBytes] = await Promise.all([
    computeDirSizeBytes(MODELS_ROOT),
    computeDirSizeBytes(GALLERY_ROOT),
    computeDirSizeBytes(THUMBNAIL_CACHE_ROOT),
  ]);

  const probe = cudaWorker.getCachedProbe();
  const isReady = probe.status === 'ready';

  return {
    targetDevice: 'MSI GP66 Leopard 11UH (Windows 11 x64)',
    targetGpu: isReady && probe.gpuName ? probe.gpuName : 'NVIDIA GeForce RTX 3080 Laptop GPU (8 GB GDDR6)',
    targetVramTotalGb: isReady && probe.vramTotalGb ? probe.vramTotalGb : RTX_3080_VRAM_GB,
    targetCpu: 'Intel Core i7-11800H (8C / 16T)',
    targetRamTotalGb: SYSTEM_RAM_GB,
    cudaStatus: isReady ? 'ready' : 'unavailable_in_web_host',
    cudaNote: isReady
      ? `Bundled Python CUDA worker ready on ${probe.gpuName} (${probe.vramTotalGb} GB VRAM, PyTorch ${probe.torchVersion}${probe.cudaVersion ? `, CUDA ${probe.cudaVersion}` : ''}).`
      : probe.reason || 'Run .\\setup-cuda.ps1 once to enable local RTX 3080 CUDA inference.',
    hostRamUsedGb: Number(usedMem.toFixed(1)),
    hostRamTotalGb: Number(totalMem.toFixed(1)),
    hostCpuCores: os.cpus().length,
    hostPlatform: `${os.platform()}-${os.arch()}`,
    diskFreeGb,
    diskTotalGb,
    activeVramEstimatedGb: isReady && probe.vramUsedGb ? probe.vramUsedGb : 0,
    thumbnailCacheBytes,
    modelsDiskBytes,
    galleryDiskBytes,
    offlineMode: true,
  };
}
