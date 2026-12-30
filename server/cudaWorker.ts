import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { WORKSPACE_ROOT } from './paths.js';
import { logEvent } from './logger.js';
import { store } from './store.js';

export interface CudaProbeInfo {
  status: 'ready' | 'venv_missing' | 'cuda_unavailable' | 'worker_error';
  pythonPath: string | null;
  gpuName?: string;
  vramTotalGb?: number;
  vramFreeGb?: number;
  vramUsedGb?: number;
  torchVersion?: string;
  cudaVersion?: string;
  reason?: string;
  checkedAt: string;
}

export interface CudaGenerateRequest {
  jobId: string;
  mode: string;
  checkpointPath: string;
  baseModel: string;
  vaePath?: string;
  pickleAccepted?: boolean;
  inputImagePath?: string;
  loras: Array<{ path: string; weight: number }>;
  outputPaths: string[];
  provenance: Array<{
    parameters: string;
    v01_studio_json: string;
    checkpoint_sha256: string;
    checkpoint_air_urn: string;
  }>;
  params: {
    positivePrompt: string;
    negativePrompt: string;
    steps: number;
    cfgScale: number;
    denoisingStrength: number;
    seed: number;
    width: number;
    height: number;
    sampler: string;
    scheduler: string;
    clipSkip: number;
    memoryStrategy: string;
    tiledVae: boolean;
  };
}

export interface CudaProgressEvent {
  step: number;
  totalSteps: number;
  etaSec: number;
}

interface WorkerMessage {
  event: string;
  id?: string;
  jobId?: string;
  step?: number;
  totalSteps?: number;
  etaSec?: number;
  message?: string;
  oom?: boolean;
  recoveryAdvice?: string[];
  cuda?: Record<string, unknown>;
  outputPaths?: string[];
  elapsedSec?: number;
  gpuName?: string;
}

const WORKER_SCRIPT = path.join(WORKSPACE_ROOT, 'worker', 'cuda_worker.py');

class CudaWorkerManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private cachedProbe: CudaProbeInfo = {
    status: 'venv_missing',
    pythonPath: null,
    reason: 'CUDA probe has not completed yet.',
    checkedAt: new Date().toISOString(),
  };
  private messageListeners = new Set<(msg: WorkerMessage) => void>();
  private exitListeners = new Set<(code: number | null) => void>();
  private activeJobId: string | null = null;

  private async resolvePythonBinary(): Promise<string | null> {
    const candidates = [
      process.env.STUDIO_PYTHON_BIN?.trim() || '',
      path.join(WORKSPACE_ROOT, '.venv', 'Scripts', 'python.exe'), // Windows
      path.join(WORKSPACE_ROOT, '.venv', 'bin', 'python'), // Linux/macOS
    ].filter(Boolean);

    for (const candidate of candidates) {
      const ok = await fs.access(candidate).then(() => true).catch(() => false);
      if (ok) return candidate;
    }
    return null;
  }

  getCachedProbe(): CudaProbeInfo {
    return this.cachedProbe;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleUnload(): void {
    this.clearIdleTimer();
    const sec = Math.max(30, Number(store.data.settings.idleVramUnloadSec) || 300);
    this.idleTimer = setTimeout(() => {
      if (!this.activeJobId && this.proc) {
        logEvent('info', 'inference', `Idle VRAM timeout (${sec}s) reached — unloading CUDA pipeline.`);
        void this.unload();
      }
    }, sec * 1000);
  }

  private async ensureWorker(): Promise<void> {
    if (this.proc && !this.proc.killed) return;

    const pythonBin = await this.resolvePythonBinary();
    if (!pythonBin) {
      this.cachedProbe = {
        status: 'venv_missing',
        pythonPath: null,
        reason: 'Local Python CUDA environment (.venv) not found. Run .\\setup-cuda.ps1 (Windows) or ./setup-cuda.sh once.',
        checkedAt: new Date().toISOString(),
      };
      throw new Error(this.cachedProbe.reason);
    }

    const scriptOk = await fs.access(WORKER_SCRIPT).then(() => true).catch(() => false);
    if (!scriptOk) {
      throw new Error('Bundled worker script worker/cuda_worker.py is missing.');
    }

    // Spawn without shell (strictly safe argv array)
    const child = spawn(pythonBin, ['-u', WORKER_SCRIPT], {
      cwd: WORKSPACE_ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    this.proc = child;
    this.rl = readline.createInterface({ input: child.stdout });

    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as WorkerMessage;
        for (const listener of this.messageListeners) listener(msg);
      } catch {
        // Non-JSON library stdout messages go safely to diagnostic log
        logEvent('info', 'inference', `[worker] ${trimmed.slice(0, 300)}`);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim();
      if (text) {
        logEvent('warn', 'inference', `[worker stderr] ${text.slice(0, 400)}`);
      }
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Python CUDA worker timed out while starting.'));
      }, 15000);

      const onMsg = (msg: WorkerMessage) => {
        if (msg.event === 'ready') {
          cleanup();
          resolve();
        }
      };
      const onExit = (code: number | null) => {
        cleanup();
        reject(new Error(`Python CUDA worker exited early (code ${code ?? 'null'}).`));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        this.messageListeners.delete(onMsg);
        this.exitListeners.delete(onExit);
      };

      this.messageListeners.add(onMsg);
      this.exitListeners.add(onExit);

      child.on('exit', (code) => {
        this.proc = null;
        this.rl?.close();
        this.rl = null;
        this.clearIdleTimer();
        for (const l of this.exitListeners) l(code);
      });

      child.on('error', (err) => {
        this.proc = null;
        cleanup();
        reject(err);
      });
    });

    logEvent('info', 'inference', `Started bundled Python CUDA worker (${pythonBin}).`);
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed || !this.proc.stdin.writable) {
      throw new Error('Python CUDA worker is not running.');
    }
    this.proc.stdin.write(JSON.stringify(payload) + '\n', 'utf-8');
  }

  async probe(): Promise<CudaProbeInfo> {
    const pythonBin = await this.resolvePythonBinary();
    if (!pythonBin) {
      this.cachedProbe = {
        status: 'venv_missing',
        pythonPath: null,
        reason: 'Local Python CUDA environment (.venv) not installed yet. Run .\\setup-cuda.ps1 (Windows 11) or ./setup-cuda.sh once.',
        checkedAt: new Date().toISOString(),
      };
      return this.cachedProbe;
    }

    try {
      await this.ensureWorker();
      const probeId = `probe-${Date.now()}`;
      const result = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const timeout = setTimeout(() => {
          cleanup();
          reject(new Error('CUDA probe timed out.'));
        }, 20000);
        const onMsg = (msg: WorkerMessage) => {
          if (msg.event === 'probe_result' && msg.id === probeId) {
            cleanup();
            resolve(msg.cuda || {});
          }
        };
        const onExit = () => {
          cleanup();
          reject(new Error('Worker exited during CUDA probe.'));
        };
        const cleanup = () => {
          clearTimeout(timeout);
          this.messageListeners.delete(onMsg);
          this.exitListeners.delete(onExit);
        };
        this.messageListeners.add(onMsg);
        this.exitListeners.add(onExit);
        this.send({ cmd: 'probe', id: probeId });
      });

      if (result.available === true) {
        this.cachedProbe = {
          status: 'ready',
          pythonPath: pythonBin,
          gpuName: String(result.gpuName || 'NVIDIA CUDA GPU'),
          vramTotalGb: Number(result.vramTotalGb || 0),
          vramFreeGb: Number(result.vramFreeGb || 0),
          vramUsedGb: Number(result.vramUsedGb || 0),
          torchVersion: String(result.torchVersion || ''),
          cudaVersion: String(result.cudaVersion || ''),
          checkedAt: new Date().toISOString(),
        };
      } else {
        this.cachedProbe = {
          status: 'cuda_unavailable',
          pythonPath: pythonBin,
          torchVersion: String(result.torchVersion || ''),
          reason: String(result.reason || 'CUDA is unavailable inside .venv.'),
          checkedAt: new Date().toISOString(),
        };
      }
      this.scheduleIdleUnload();
      return this.cachedProbe;
    } catch (err) {
      this.cachedProbe = {
        status: 'worker_error',
        pythonPath: pythonBin,
        reason: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      };
      return this.cachedProbe;
    }
  }

  async runJob(
    req: CudaGenerateRequest,
    onProgress: (p: CudaProgressEvent) => void
  ): Promise<{ outputPaths: string[]; elapsedSec: number; gpuName: string }> {
    this.clearIdleTimer();
    await this.ensureWorker();
    this.activeJobId = req.jobId;

    return new Promise((resolve, reject) => {
      const onMsg = (msg: WorkerMessage) => {
        if (msg.event === 'status' && msg.message) {
          logEvent('info', 'inference', msg.message);
        } else if (msg.event === 'progress' && msg.jobId === req.jobId) {
          onProgress({
            step: Number(msg.step || 0),
            totalSteps: Number(msg.totalSteps || req.params.steps),
            etaSec: Number(msg.etaSec || 0),
          });
        } else if (msg.event === 'completed' && msg.jobId === req.jobId) {
          cleanup();
          this.scheduleIdleUnload();
          resolve({
            outputPaths: msg.outputPaths || req.outputPaths,
            elapsedSec: Number(msg.elapsedSec || 0),
            gpuName: String(msg.gpuName || 'NVIDIA CUDA GPU'),
          });
        } else if (msg.event === 'error' && (!msg.jobId || msg.jobId === req.jobId)) {
          cleanup();
          this.scheduleIdleUnload();
          const err = new Error(msg.message || 'CUDA inference failed.') as Error & {
            oom?: boolean;
            recoveryAdvice?: string[];
          };
          err.oom = Boolean(msg.oom);
          err.recoveryAdvice = msg.recoveryAdvice || [];
          reject(err);
        }
      };

      const onExit = (code: number | null) => {
        cleanup();
        reject(new Error(`Inference worker terminated (code ${code ?? 'aborted'}).`));
      };

      const cleanup = () => {
        this.activeJobId = null;
        this.messageListeners.delete(onMsg);
        this.exitListeners.delete(onExit);
      };

      this.messageListeners.add(onMsg);
      this.exitListeners.add(onExit);

      try {
        this.send({ cmd: 'generate', ...req });
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }

  async unload(): Promise<void> {
    this.clearIdleTimer();
    if (!this.proc || this.proc.killed) return;
    try {
      this.send({ cmd: 'unload', id: `unload-${Date.now()}` });
    } catch {
      this.kill();
    }
  }

  kill(): void {
    this.clearIdleTimer();
    this.activeJobId = null;
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.rl?.close();
    this.rl = null;
  }
}

export const cudaWorker = new CudaWorkerManager();

// Ensure zero orphan background Python worker processes on exit
for (const sig of ['SIGINT', 'SIGTERM', 'exit'] as const) {
  process.on(sig, () => {
    cudaWorker.kill();
  });
}
