#!/usr/bin/env bash
set -euo pipefail

echo "=== V.0.1 Studio: Local Python CUDA Setup (Linux/macOS) ==="
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/.venv"

PYTHON_BIN=""
for candidate in python3.11 python3.12 python3.10 python3; do
  if command -v "$candidate" >/dev/null 2>&1; then
    VER="$($candidate --version 2>&1 || true)"
    if [[ "$VER" =~ Python\ 3\.(10|11|12) ]]; then
      PYTHON_BIN="$candidate"
      echo "Found compatible Python: $VER"
      break
    fi
  fi
done

if [[ -z "$PYTHON_BIN" ]]; then
  echo "ERROR: Python 3.10, 3.11, or 3.12 is required."
  exit 1
fi

if [[ ! -d "$VENV_DIR" ]]; then
  "$PYTHON_BIN" -m venv "$VENV_DIR"
fi

"$VENV_DIR/bin/python" -m pip install --upgrade pip
"$VENV_DIR/bin/python" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
"$VENV_DIR/bin/python" -m pip install -r "$SCRIPT_DIR/worker/requirements.txt"

"$VENV_DIR/bin/python" -c "import torch; print('CUDA Available:', torch.cuda.is_available()); print('GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'None')"
echo "Setup complete! Start V.0.1 Studio with 'npm run dev'."
