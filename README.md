# V.0.1 Studio

A local-first AI image and video workspace with integrated official Civitai model discovery, automated download-to-creation workflows, hierarchical prompt management (`Prompthub`), reference-counted model inventory (`Model Library`), and provenance-tagged media archive (`Gallery`).

> **Runtime Note:** V.0.1 Studio runs as a single local Node.js + React app with a **bundled offline Python CUDA (`diffusers`) worker** (`worker/cuda_worker.py`). You do **not** need ComfyUI, Forge, or Automatic1111 running in the background—just run the one-time `.\setup-cuda.ps1` script on Windows 11 to install CUDA PyTorch into an isolated local `.venv/`.

---

## Prerequisites

- **Node.js** `22.x` or later (includes `npm`)
  - Verify with:
    ```bash
    node -v
    npm -v
    ```
- **Git** (if cloning from GitHub)
- **Disk Space:** At least `2 GB` free (`~8 GB+` recommended if installing CUDA PyTorch `.venv` + local model checkpoints)
- *(For real local RTX 3080 image generation)* **Python 3.10, 3.11, or 3.12** and up-to-date **NVIDIA GPU drivers**
- *(Optional)* A personal **Civitai API Token** if you want authenticated access in `Modelhub`

---

## Installation Steps

### 1. Clone the repository

```bash
git clone https://github.com/KazuyaOG/V.0.1.git
cd V.0.1
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables (optional)

Copy `.env.example` to `.env` if you want to customize the port, data directory, or encryption secret key:

- **Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env
  ```
- **macOS / Linux:**
  ```bash
  cp .env.example .env
  ```

Available variables in `.env`:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port for the local web server |
| `STUDIO_DATA_DIR` | `./data` | Relative or absolute directory for portable local storage |
| `STUDIO_SECRET_KEY` | *(auto-generated)* | Optional encryption key for API keys stored at rest (if omitted, a local `./data/.secret.key` file is generated automatically) |

> Never commit your `.env` file or `./data/.secret.key` to source control.

### 4. One-time local CUDA setup (for real image generation)

Run the bundled setup script once to install CUDA 12.4 PyTorch and `diffusers` strictly inside an isolated `.venv` folder (no ComfyUI/Forge background app required):

- **Windows 11 (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\setup-cuda.ps1
  ```
- **Linux:**
  ```bash
  chmod +x setup-cuda.sh && ./setup-cuda.sh
  ```

Once complete, verify inside **Settings → Hardware & Memory Profile → Check CUDA**. V.0.1 Studio automatically starts the Python worker when you click **Queue Image Generation** and unloads/stops it on **Abort**, idle timeout, or exit.

---

## Running the App

### Development mode

```bash
npm run dev
```

Open your browser to:

```text
http://localhost:3000
```

### Production build & start

```bash
npm run build
npm start
```

### Type check / lint

```bash
npm run lint
```

---

## First-Run Setup Inside the Studio

1. **Add or import models (no weights are preinstalled):**
   - Click **Import Models** in the top bar (or open **Model Library**) to register existing `.safetensors` / `.gguf` weights or scan `./data/models/<type>/`.
   - Legacy pickle formats (`.ckpt`, `.pt`, `.bin`) require an explicit security-risk confirmation (and can be blocked entirely in **Settings**).
   - Or open **Modelhub** to search the official `civitai.com/api/v1` or `civitai.red/api/v1` catalog on demand and queue **Download & Prepare** or **Download & Use**.
2. **Optional — Add your Civitai API token:**
   - Open **Settings → Encrypted API Keys**, paste your token into **Civitai API Token**, and click **Save**. Keys are encrypted at rest with AES-256-GCM and redacted from logs.
3. **Create & organize prompts:**
   - Use **Prompthub** to create nested categories, drag and drop prompts, link generated media, and export/import portable JSON backups.
   - Use **Open from Prompthub** and **Save to Prompthub** directly inside **Generate** for both positive and negative prompts.

---

## Local Data Layout

By default, all studio state is stored strictly inside `./data/`:

```text
data/
├── studio.json            # Local inventory, prompts, gallery index, queue & settings
├── .secret.key            # Auto-generated machine-local encryption key (0600)
├── models/
│   ├── checkpoints/
│   ├── loras/
│   ├── lycoris/
│   ├── vae/
│   ├── embeddings/
│   └── controlnet/
├── gallery/               # Generated PNG outputs (+ .trash/ Recycle Bin)
├── downloads/parts/       # Temporary .part streaming download files
├── cache/thumbnails/      # Bounded thumbnail cache
└── logs/studio.log        # Redacted local diagnostic logs
```

---

## Troubleshooting

- **`http://0.0.0.0:3000/` says "This site can't be reached":** `0.0.0.0` is only the server bind address and cannot be opened directly in Windows browsers. Open **`http://localhost:3000`** (or `http://127.0.0.1:3000`) instead.
- **Port `3000` is already in use:** Set a different port in `.env` (for example `PORT=3001`) and restart `npm run dev`.
- **Civitai returns HTTP `401` / `403`:** Open **Settings → Encrypted API Keys** and add or update your personal Civitai API token.
- **Download paused or cannot resume:** Pause/Resume is only enabled when the remote server advertises `Accept-Ranges: bytes`. Otherwise, use **Retry**.
- **Delete blocked in Model Library:** Shared companion assets (such as VAEs referenced by other models) or models referenced by active jobs in the **Generate** queue are protected until no longer in use.
- **Reset local logs or thumbnail cache:** Use **Settings → Local Diagnostics & Redacted Logs** or **Purge Cache**.
- **Diagnostics:** Check `./data/logs/studio.log` (secrets and bearer tokens are automatically redacted).