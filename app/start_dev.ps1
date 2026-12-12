# ClipGenius AI — 1-click dev start (Windows)
# Finds Python (python/py launcher/common paths), installs deps, starts
# FastAPI (8000) + Vite (5173). Safe to run multiple times.
$ErrorActionPreference = "Stop"

Write-Host "=== ClipGenius AI ===" -ForegroundColor Cyan

# 0) FFmpeg path (winget install location)
$ffmpegDir = "$env:LOCALAPPDATA\Programs\ffmpeg\bin"
if (Test-Path $ffmpegDir) { $env:Path += ";$ffmpegDir" }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Host "FFmpeg not found. Install it first:  winget install Gyan.FFmpeg" -ForegroundColor Red
    Write-Host "(then close and reopen VS Code)" -ForegroundColor Yellow
    exit 1
}

# 1) Locate Python: PATH 'python' -> PATH 'py' launcher -> common install dirs
function Find-Python {
    foreach ($cmd in @("python", "py")) {
        $c = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($c) {
            # skip the Microsoft Store stub that only opens the Store
            try {
                $v = & $cmd --version 2>&1
                if ($v -match "Python 3\.\d+") { return $cmd }
            } catch { }
        }
    }
    $dirs = @(
        "$env:LOCALAPPDATA\Programs\Python",
        "$env:ProgramFiles",
        "${env:ProgramFiles(x86)}"
    )
    foreach ($d in $dirs) {
        if (Test-Path $d) {
            $found = Get-ChildItem $d -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -like "Python3*" } |
                Sort-Object Name -Descending
            foreach ($f in $found) {
                $exe = Join-Path $f.FullName "python.exe"
                if (Test-Path $exe) { return $exe }
            }
        }
    }
    return $null
}

$py = Find-Python
if (-not $py) {
    Write-Host ""
    Write-Host "Python 3 is NOT installed on this machine." -ForegroundColor Red
    Write-Host "Install it (one of these), then REOPEN VS Code and run this again:" -ForegroundColor Yellow
    Write-Host "    winget install Python.Python.3.12" -ForegroundColor Cyan
    Write-Host "  or download from https://www.python.org/downloads/" -ForegroundColor Cyan
    Write-Host "    (IMPORTANT: tick 'Add python.exe to PATH' during setup)" -ForegroundColor Yellow
    exit 1
}
Write-Host "Python: $py ($(& $py --version 2>&1))" -ForegroundColor DarkGray

# 2) Backend
Write-Host "[1/2] Starting FastAPI on http://127.0.0.1:8000 ..." -ForegroundColor Yellow
Push-Location backend
try {
    if (-not (Test-Path ".venv")) {
        & $py -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw "venv creation failed" }
    }
    $venvPy = ".venv\Scripts\python.exe"
    if (-not (Test-Path $venvPy)) { $venvPy = $py }
    & $venvPy -m pip install -q -r requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
    Start-Process -FilePath $venvPy -ArgumentList "-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000" -WorkingDirectory (Get-Location)
} finally {
    Pop-Location
}

# 3) Frontend
Write-Host "[2/2] Starting Vite on http://localhost:5173 ..." -ForegroundColor Yellow
$npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { "npm.cmd" }
       elseif (Get-Command npm -ErrorAction SilentlyContinue) { "npm" }
       else { $null }
if (-not $npm) {
    Write-Host "Node.js not found. Install it: winget install OpenJS.NodeJS.LTS" -ForegroundColor Red
    exit 1
}
Push-Location frontend
try {
    if (-not (Test-Path "node_modules")) { & $npm install }
    Start-Process -FilePath $npm -ArgumentList "run","dev" -WorkingDirectory (Get-Location)
} finally {
    Pop-Location
}

Start-Sleep -Seconds 3
Write-Host ""
Write-Host "Open http://localhost:5173 in your browser." -ForegroundColor Green
Write-Host "API docs: http://127.0.0.1:8000/docs" -ForegroundColor Green
Write-Host "Keep this window open; close it to stop both servers." -ForegroundColor DarkGray
