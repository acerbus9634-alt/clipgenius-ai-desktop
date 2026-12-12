# ClipGenius AI — Setup & GitHub Guide

## 0. Prerequisites (check once)

Open PowerShell and run:

```powershell
python --version     # 3.10+
node -v              # 18+
ffmpeg -version      # if missing:  winget install Gyan.FFmpeg  (then reopen terminal)
git --version        # if missing:  winget install Git.Git       (then reopen terminal)
```

## 1. Open in VS Code

1. Extract `ClipGenius-AI-MVP.zip`
2. VS Code → **File → Open Folder** → select the extracted folder
3. Open the integrated terminal: **Ctrl + `** (backtick)

## 2. Add your Gemini API key

```powershell
copy .env.example .env
```

Open `.env` in VS Code and paste your key:

```
GEMINI_API_KEY=your-real-key-here
```

- Get a free key: https://aistudio.google.com/apikey
- **The app works without a key** — it runs in Local Fallback Mode (rule-based AI).
  The dashboard badge shows which mode is active.
- `.env` is in `.gitignore`, so your key can **never** be pushed to GitHub.

## 3. Run the app

### Option A — one click
```powershell
.\start_dev.ps1
```

### Option B — two terminals (better for debugging)
```powershell
# Terminal 1 — backend
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
```powershell
# Terminal 2 — frontend
cd frontend
npm.cmd install
npm.cmd run dev
```

Open **http://localhost:5173**

> Note: use `npm.cmd` (not `npm`) in PowerShell if you see a script-execution error.

### Verify everything works
```powershell
# Terminal 3
cd backend
python tests\run_all.py            # 11-step backend suite (~2 min)
python tests\check_integration.py  # frontend<->backend proxy check
```

## 4. Push to GitHub

### 4.1 One-time setup (skip if you've done it before)
```powershell
winget install Git.Git            # then REOPEN VS Code / terminal
git config --global user.name  "Your Name"
git config --global user.email "you@example.com"
```

### 4.2 Create the repo on GitHub
1. Go to https://github.com/new
2. Name it e.g. `clipgenius-ai`
3. Choose **Private** (recommended while it contains your API workflow)
4. **Do NOT** initialize with README (you already have files)
5. Click **Create repository**

### 4.3 Push from VS Code terminal
```powershell
git init
git add .
git commit -m "ClipGenius AI MVP - long video to short clips"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/clipgenius-ai.git
git push -u origin main
```

When GitHub asks for credentials, use a **Personal Access Token** as the password:
GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) →
generate with `repo` scope.

### 4.4 Easier alternative — VS Code Source Control panel
1. Install the **Git** extension (built into VS Code)
2. Click the **Source Control** icon (left bar) → **Initialize Repository**
3. Stage all files → type a commit message → **Commit**
4. **Publish Repository** → choose GitHub → sign in → done

### 4.5 Future updates
```powershell
git add .
git commit -m "describe your change"
git push
```

## 5. Safety checklist (already handled)

| Concern | Status |
|---|---|
| API key in repo | ❌ impossible — `.env` is gitignored |
| Videos/clips/DB in repo | ❌ excluded by `.gitignore` (uploads/, clips/, exports/, *.db) |
| node_modules / .venv in repo | ❌ excluded |
| What IS committed | backend/ source, frontend/ source (no node_modules), docs, tests, scripts |
