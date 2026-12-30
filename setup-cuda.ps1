# One-time CUDA Python environment setup for V.0.1 Studio (Windows 11)
# Installs PyTorch (CUDA 12.4) + diffusers strictly inside a local .venv folder.

$ErrorActionPreference = "Stop"

Write-Host "=== V.0.1 Studio: Local Python CUDA Setup ===" -ForegroundColor Yellow

# 1. Locate compatible Python 3.10 - 3.12
$pythonCmd = $null
foreach ($candidate in @("py -3.11", "py -3.12", "py -3.10", "python")) {
    try {
        $parts = $candidate.Split(" ")
        if ($parts.Length -eq 2) {
            $ver = & $parts[0] $parts[1] --version 2>$null
        } else {
            $ver = & $parts[0] --version 2>$null
        }
        if ($LASTEXITCODE -eq 0 -and $ver -match "Python 3\.(10|11|12)") {
            $pythonCmd = $candidate
            Write-Host "Found compatible Python: $ver ($candidate)" -ForegroundColor Green
            break
        }
    } catch { }
}

if (-not $pythonCmd) {
    Write-Host "ERROR: Python 3.10, 3.11, or 3.12 is required for CUDA PyTorch." -ForegroundColor Red
    Write-Host "Install Python 3.11 from https://www.python.org/downloads/ (check 'Add python.exe to PATH'), then re-run this script."
    exit 1
}

# 2. Check NVIDIA driver availability
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    Write-Host "`nDetected NVIDIA GPU:" -ForegroundColor Cyan
    nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
} else {
    Write-Host "WARNING: nvidia-smi not found. Ensure NVIDIA Game Ready / Studio drivers are installed." -ForegroundColor Yellow
}

# 3. Create isolated local .venv
$venvDir = Join-Path $PSScriptRoot ".venv"
if (-not (Test-Path $venvDir)) {
    Write-Host "`nCreating isolated virtual environment at .venv ..." -ForegroundColor Cyan
    $parts = $pythonCmd.Split(" ")
    if ($parts.Length -eq 2) {
        & $parts[0] $parts[1] -m venv $venvDir
    } else {
        & $parts[0] -m venv $venvDir
    }
} else {
    Write-Host "`nUsing existing .venv directory." -ForegroundColor Cyan
}

$venvPython = Join-Path $venvDir "Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    throw "Virtual environment Python executable not found at $venvPython"
}

# 4. Upgrade pip & install CUDA-enabled PyTorch + worker dependencies
Write-Host "`nUpgrading pip ..." -ForegroundColor Cyan
& $venvPython -m pip install --upgrade pip

Write-Host "`nInstalling PyTorch with CUDA 12.4 support (this is a large download) ..." -ForegroundColor Cyan
& $venvPython -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124

Write-Host "`nInstalling diffusers worker dependencies ..." -ForegroundColor Cyan
$reqFile = Join-Path $PSScriptRoot "worker\requirements.txt"
& $venvPython -m pip install -r $reqFile

# 5. Verify discrete CUDA initialization
Write-Host "`nVerifying CUDA access inside .venv ..." -ForegroundColor Cyan
& $venvPython -c "import torch; print('CUDA Available:', torch.cuda.is_available()); print('GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'None'); print('PyTorch:', torch.__version__)"

Write-Host "`nSetup complete! Start V.0.1 Studio with 'npm run dev' and open http://localhost:3000" -ForegroundColor Green
Write-Host "No separate background app (ComfyUI/Forge) is needed." -ForegroundColor Green
