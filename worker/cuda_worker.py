"""
V.0.1 Studio - Bundled Local Python CUDA Inference Worker
Communicates over stdin/stdout using newline-delimited JSON messages.
Designed for single-user offline execution on discrete NVIDIA GPUs
(tuned for RTX 3080 Laptop GPU 8 GB GDDR6 + 32 GB System RAM).
"""

from __future__ import annotations

import gc
import json
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure deterministic unbuffered UTF-8 IPC
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("DIFFUSERS_NO_ADVISORY_WARNINGS", "1")


def emit(payload: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def select_discrete_cuda_device() -> Dict[str, Any]:
    try:
        import torch  # type: ignore
    except Exception as exc:
        return {
            "available": False,
            "reason": f"PyTorch is not installed in this Python environment ({exc}). Run setup-cuda.ps1 once.",
        }

    if not torch.cuda.is_available():
        return {
            "available": False,
            "torchVersion": getattr(torch, "__version__", ""),
            "reason": "CUDA is not available to PyTorch. Verify NVIDIA drivers and CUDA PyTorch install via setup-cuda.ps1.",
        }

    best_idx = 0
    best_score = -1.0
    best_name = ""
    best_total_gb = 0.0
    best_free_gb = 0.0

    count = torch.cuda.device_count()
    for idx in range(count):
        props = torch.cuda.get_device_properties(idx)
        name = props.name or f"CUDA:{idx}"
        total_gb = props.total_memory / (1024 ** 3)
        score = total_gb
        lower = name.lower()
        # Explicitly prefer discrete NVIDIA RTX 3080 / RTX GPUs over hybrid adapters
        if "rtx 3080" in lower:
            score += 1000.0
        elif "nvidia" in lower or "rtx" in lower or "gtx" in lower:
            score += 100.0
        if "intel" in lower:
            score -= 500.0

        if score > best_score:
            best_score = score
            best_idx = idx
            best_name = name
            best_total_gb = total_gb
            try:
                free_b, _ = torch.cuda.mem_get_info(idx)
                best_free_gb = free_b / (1024 ** 3)
            except Exception:
                best_free_gb = total_gb

    torch.cuda.set_device(best_idx)
    return {
        "available": True,
        "deviceIndex": best_idx,
        "device": f"cuda:{best_idx}",
        "gpuName": best_name,
        "vramTotalGb": round(best_total_gb, 2),
        "vramFreeGb": round(best_free_gb, 2),
        "vramUsedGb": round(max(0.0, best_total_gb - best_free_gb), 2),
        "torchVersion": getattr(torch, "__version__", ""),
        "cudaVersion": getattr(torch.version, "cuda", None) or "",
        "deviceCount": count,
    }


class WorkerState:
    def __init__(self) -> None:
        self.pipe: Any = None
        self.loaded_key: Optional[str] = None
        self.device_info: Dict[str, Any] = {}

    def unload(self) -> None:
        if self.pipe is not None:
            del self.pipe
            self.pipe = None
        self.loaded_key = None
        gc.collect()
        try:
            import torch  # type: ignore

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
        except Exception:
            pass


STATE = WorkerState()


def build_scheduler(pipe: Any, sampler: str, scheduler: str) -> Any:
    import diffusers  # type: ignore

    cfg = pipe.scheduler.config
    s = (sampler or "").lower()
    use_karras = "karras" in s or (scheduler or "").lower() == "karras"

    try:
        if "dpm++ sde" in s:
            return diffusers.DPMSolverSinglestepScheduler.from_config(cfg, use_karras_sigmas=use_karras)
        if "dpm++ 2m" in s:
            return diffusers.DPMSolverMultistepScheduler.from_config(
                cfg, use_karras_sigmas=use_karras, algorithm_type="dpmsolver++"
            )
        if "euler a" in s:
            return diffusers.EulerAncestralDiscreteScheduler.from_config(cfg)
        if "euler" in s:
            return diffusers.EulerDiscreteScheduler.from_config(cfg, use_karras_sigmas=use_karras)
        if "unipc" in s:
            return diffusers.UniPCMultistepScheduler.from_config(cfg)
        if "ddim" in s:
            return diffusers.DDIMScheduler.from_config(cfg)
        if "lcm" in s:
            return diffusers.LCMScheduler.from_config(cfg)
    except Exception:
        pass
    return pipe.scheduler


def detect_arch(base_model: str, model_path: str) -> str:
    text = f"{base_model} {model_path}".lower()
    if "flux" in text:
        return "flux"
    if "ltx" in text:
        return "ltx"
    if "wan" in text:
        return "wan"
    if "hunyuan" in text:
        return "hunyuan"
    if any(k in text for k in ("sdxl", "xl", "pony", "illustrious")):
        return "sdxl"
    return "sd15"


def apply_memory_strategy(pipe: Any, arch: str, strategy: str, tiled_vae: bool, device_str: str) -> None:
    strat = (strategy or "Balanced 8GB").lower()
    if strat == "auto":
        strat = "aggressive offload" if arch in ("flux", "ltx", "wan", "hunyuan") else "balanced 8gb"

    if tiled_vae:
        if hasattr(pipe, "enable_vae_tiling"):
            pipe.enable_vae_tiling()
        if hasattr(pipe, "enable_vae_slicing"):
            pipe.enable_vae_slicing()

    if hasattr(pipe, "enable_attention_slicing") and strat != "max quality":
        pipe.enable_attention_slicing("auto" if strat == "balanced 8gb" else 1)

    if strat == "aggressive offload" and hasattr(pipe, "enable_sequential_cpu_offload"):
        pipe.enable_sequential_cpu_offload()
    elif strat == "balanced 8gb" and hasattr(pipe, "enable_model_cpu_offload"):
        pipe.enable_model_cpu_offload()
    else:
        pipe.to(device_str)


def load_pipeline(cmd: Dict[str, Any], info: Dict[str, Any]) -> Any:
    import torch  # type: ignore
    import diffusers  # type: ignore

    ckpt_path = cmd.get("checkpointPath") or ""
    if not ckpt_path or not Path(ckpt_path).is_file():
        raise FileNotFoundError(
            "No installed local checkpoint file found on disk. Import or download a .safetensors checkpoint first."
        )

    ext = Path(ckpt_path).suffix.lower()
    if ext in (".ckpt", ".pt", ".pth", ".bin") and not cmd.get("pickleAccepted", False):
        raise ValueError(
            "Legacy pickle weight formats require explicit security confirmation before loading."
        )

    mode = cmd.get("mode", "txt2img")
    arch = detect_arch(cmd.get("baseModel", ""), ckpt_path)
    vae_path = cmd.get("vaePath") or ""
    strategy = cmd.get("memoryStrategy", "Balanced 8GB")
    tiled_vae = bool(cmd.get("tiledVae", True))

    if mode in ("txt2vid", "img2vid", "vid2vid"):
        raise RuntimeError(
            f"Single-file local video pipeline ({mode}) for '{arch}' is not yet wired in the bundled diffusers worker. "
            "Use Image modes (txt2img / img2img) with SD 1.5, SDXL, Pony, Illustrious, or FLUX checkpoints."
        )

    dtype = torch.bfloat16 if (arch == "flux" and torch.cuda.is_bf16_supported()) else torch.float16
    load_key = json.dumps(
        {
            "ckpt": str(Path(ckpt_path).resolve()),
            "mode": mode,
            "arch": arch,
            "vae": vae_path,
            "strategy": strategy,
            "tiled_vae": tiled_vae,
        },
        sort_keys=True,
    )

    if STATE.pipe is not None and STATE.loaded_key == load_key:
        return STATE.pipe

    STATE.unload()
    emit({"event": "status", "message": f"Loading {Path(ckpt_path).name} ({arch.upper()}, {strategy})..."})

    use_safetensors = ext == ".safetensors"
    common_kwargs: Dict[str, Any] = {
        "torch_dtype": dtype,
        "use_safetensors": use_safetensors,
        "local_files_only": True,
    }

    # Optional explicit VAE override
    vae_obj = None
    if vae_path and Path(vae_path).is_file():
        vae_obj = diffusers.AutoencoderKL.from_single_file(
            vae_path, torch_dtype=dtype, local_files_only=True
        )
        common_kwargs["vae"] = vae_obj

    if arch == "flux":
        if mode == "img2img":
            pipe = diffusers.FluxImg2ImgPipeline.from_single_file(ckpt_path, **common_kwargs)
        else:
            pipe = diffusers.FluxPipeline.from_single_file(ckpt_path, **common_kwargs)
    elif arch == "sdxl":
        if mode == "img2img":
            pipe = diffusers.StableDiffusionXLImg2ImgPipeline.from_single_file(ckpt_path, **common_kwargs)
        else:
            pipe = diffusers.StableDiffusionXLPipeline.from_single_file(ckpt_path, **common_kwargs)
    else:
        if mode == "img2img":
            pipe = diffusers.StableDiffusionImg2ImgPipeline.from_single_file(
                ckpt_path, safety_checker=None, **common_kwargs
            )
        else:
            pipe = diffusers.StableDiffusionPipeline.from_single_file(
                ckpt_path, safety_checker=None, **common_kwargs
            )

    if hasattr(pipe, "safety_checker"):
        pipe.safety_checker = None

    apply_memory_strategy(pipe, arch, strategy, tiled_vae, info["device"])
    STATE.pipe = pipe
    STATE.loaded_key = load_key
    return pipe


def handle_generate(cmd: Dict[str, Any]) -> None:
    import torch  # type: ignore
    from PIL import Image, PngImagePlugin  # type: ignore

    info = select_discrete_cuda_device()
    if not info.get("available"):
        emit({"event": "error", "oom": False, "message": info.get("reason", "CUDA unavailable.")})
        return

    STATE.device_info = info
    job_id = cmd.get("jobId", "")
    output_paths: List[str] = cmd.get("outputPaths") or []
    params = cmd.get("params") or {}
    loras: List[Dict[str, Any]] = cmd.get("loras") or []
    provenance_list: List[Dict[str, Any]] = cmd.get("provenance") or []

    t_start = time.time()
    try:
        pipe = load_pipeline(cmd, info)

        # Configure scheduler
        pipe.scheduler = build_scheduler(pipe, params.get("sampler", ""), params.get("scheduler", ""))

        # Load LoRAs for this run cleanly
        if hasattr(pipe, "unload_lora_weights"):
            try:
                pipe.unload_lora_weights()
            except Exception:
                pass

        active_adapters: List[str] = []
        active_weights: List[float] = []
        for idx, lora in enumerate(loras):
            lpath = lora.get("path", "")
            if lpath and Path(lpath).is_file() and hasattr(pipe, "load_lora_weights"):
                adapter_name = f"lora_{idx}"
                pipe.load_lora_weights(lpath, adapter_name=adapter_name)
                active_adapters.append(adapter_name)
                active_weights.append(float(lora.get("weight", 0.8)))

        if active_adapters and hasattr(pipe, "set_adapters"):
            pipe.set_adapters(active_adapters, adapter_weights=active_weights)

        total_steps = max(1, int(params.get("steps", 28)))
        batch_count = max(1, len(output_paths))
        base_seed = int(params.get("seed", 42))
        width = max(256, int(params.get("width", 1024)))
        height = max(256, int(params.get("height", 1024)))
        width = (width // 8) * 8
        height = (height // 8) * 8
        cfg_scale = float(params.get("cfgScale", 6.5))
        prompt = str(params.get("positivePrompt", ""))
        neg_prompt = str(params.get("negativePrompt", ""))
        mode = cmd.get("mode", "txt2img")
        arch = detect_arch(cmd.get("baseModel", ""), cmd.get("checkpointPath", ""))

        input_image = None
        if mode == "img2img":
            in_path = cmd.get("inputImagePath")
            if not in_path or not Path(in_path).is_file():
                raise FileNotFoundError("img2img requires a valid local input image.")
            input_image = Image.open(in_path).convert("RGB").resize((width, height))

        for b in range(batch_count):
            seed = base_seed + b
            gen = torch.Generator(device=info["device"] if (params.get("memoryStrategy", "").lower() == "max quality") else "cpu").manual_seed(seed)
            batch_t0 = time.time()

            def on_step_end(_pipe: Any, step_index: int, _timestep: Any, callback_kwargs: Dict[str, Any]) -> Dict[str, Any]:
                done_step = step_index + 1
                elapsed = max(0.01, time.time() - batch_t0)
                global_step = min(total_steps, int(round(((b * total_steps) + done_step) / batch_count)))
                remaining_batches = batch_count - b - 1
                eta = max(0, int(round(((elapsed / done_step) * (total_steps - done_step)) + (remaining_batches * elapsed))))
                emit(
                    {
                        "event": "progress",
                        "jobId": job_id,
                        "step": global_step,
                        "totalSteps": total_steps,
                        "batchIndex": b + 1,
                        "batchCount": batch_count,
                        "etaSec": eta,
                    }
                )
                return callback_kwargs

            call_kwargs: Dict[str, Any] = {
                "prompt": prompt,
                "num_inference_steps": total_steps,
                "guidance_scale": cfg_scale,
                "generator": gen,
                "callback_on_step_end": on_step_end,
            }

            if arch != "flux":
                call_kwargs["negative_prompt"] = neg_prompt
                if int(params.get("clipSkip", 0)) > 1 and arch == "sd15":
                    call_kwargs["clip_skip"] = int(params["clipSkip"])

            if mode == "img2img" and input_image is not None:
                call_kwargs["image"] = input_image
                call_kwargs["strength"] = float(params.get("denoisingStrength", 0.65))
            else:
                call_kwargs["width"] = width
                call_kwargs["height"] = height

            result = pipe(**call_kwargs)
            image = result.images[0]

            out_path = output_paths[b]
            Path(out_path).parent.mkdir(parents=True, exist_ok=True)
            pnginfo = PngImagePlugin.PngInfo()
            prov = provenance_list[b] if b < len(provenance_list) else {}
            if prov.get("parameters"):
                pnginfo.add_text("parameters", str(prov["parameters"]))
            if prov.get("v01_studio_json"):
                pnginfo.add_text("v01_studio_json", str(prov["v01_studio_json"]))
            if prov.get("checkpoint_sha256"):
                pnginfo.add_text("checkpoint_sha256", str(prov["checkpoint_sha256"]))
            if prov.get("checkpoint_air_urn"):
                pnginfo.add_text("checkpoint_air_urn", str(prov["checkpoint_air_urn"]))

            image.save(out_path, format="PNG", pnginfo=pnginfo)

        elapsed_total = round(time.time() - t_start, 2)
        emit(
            {
                "event": "completed",
                "jobId": job_id,
                "outputPaths": output_paths,
                "elapsedSec": elapsed_total,
                "gpuName": info["gpuName"],
            }
        )
    except torch.cuda.OutOfMemoryError as oom_exc:
        STATE.unload()
        emit(
            {
                "event": "error",
                "jobId": job_id,
                "oom": True,
                "message": f"CUDA Out of Memory on {info.get('gpuName', 'GPU')}: {oom_exc}",
                "recoveryAdvice": [
                    "Switch Memory Strategy to 'Balanced 8GB' or 'Aggressive Offload'.",
                    "Enable Tiled / Sliced VAE decoding.",
                    "Lower image resolution or batch count.",
                    "Use FP8 / quantized checkpoints for large architectures like FLUX.",
                ],
            }
        )
    except Exception as exc:
        msg = str(exc)
        is_oom = "out of memory" in msg.lower() or "cublas_status_alloc_failed" in msg.lower()
        if is_oom:
            STATE.unload()
        emit(
            {
                "event": "error",
                "jobId": job_id,
                "oom": is_oom,
                "message": msg or traceback.format_exc(limit=3),
                "recoveryAdvice": [
                    "Switch Memory Strategy to 'Aggressive Offload'.",
                    "Enable Tiled / Sliced VAE decoding.",
                    "Verify the selected .safetensors file is valid and matches the Base Model.",
                ]
                if is_oom
                else [],
            }
        )


def main() -> None:
    emit({"event": "ready", "pid": os.getpid()})
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except Exception as exc:
            emit({"event": "error", "message": f"Invalid IPC JSON: {exc}"})
            continue

        action = cmd.get("cmd")
        if action == "probe":
            emit({"event": "probe_result", "id": cmd.get("id"), "cuda": select_discrete_cuda_device()})
        elif action == "generate":
            handle_generate(cmd)
        elif action == "unload":
            STATE.unload()
            emit({"event": "unloaded", "id": cmd.get("id")})
        elif action == "shutdown":
            STATE.unload()
            emit({"event": "bye"})
            break
        else:
            emit({"event": "error", "message": f"Unknown worker command: {action}"})


if __name__ == "__main__":
    main()
