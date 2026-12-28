<#
.SYNOPSIS
    Builds the frontend and serves the whole application from one local port.

.DESCRIPTION
    Installs backend/frontend dependencies, builds frontend/dist, applies database
    migrations when PostgreSQL is used, and starts uvicorn. FastAPI serves the built
    frontend, the API and the /usage dashboard at http://localhost:<Port>.

    Auth modes:
      sso   InfoVision SSO with the Entra values from .env (default when they are set).
      mock  Local "Test Employee" sign-in without Entra (default otherwise).
      off   No sign-in required.

.EXAMPLE
    pwsh -File scripts/run-local.ps1
.EXAMPLE
    pwsh -File scripts/run-local.ps1 -Auth off -Port 8080 -SkipInstall
#>
param(
    [ValidateSet('sso', 'mock', 'off')]
    [string]$Auth,
    [int]$Port,
    [switch]$UsePostgres,
    [switch]$SkipInstall,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$envFile = Join-Path $repoRoot '.env'
if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
        if ($line -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $name = $Matches[1]
            $value = $Matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            elseif ($value -match '\s+#') {
                $value = ($value -split '\s+#', 2)[0].TrimEnd()
            }
            if (-not (Test-Path "env:$name")) {
                Set-Item "env:$name" $value
            }
        }
    }
}

function Invoke-Step {
    param([string]$Description, [scriptblock]$Command)

    Write-Host "==> $Description" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$Description failed with exit code $LASTEXITCODE." }
}

foreach ($command in 'uv', 'node', 'npm') {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        throw "Required command '$command' was not found. Install it and try again."
    }
}

if (-not $Port) {
    $Port = if ($env:VITE_DEV_PORT) { [int]$env:VITE_DEV_PORT } else { 5174 }
}
$origin = "http://localhost:$Port"

$entraConfigured = $env:AZURE_AD_TENANT_ID -and $env:AZURE_AD_CLIENT_ID -and $env:AZURE_AD_CLIENT_SECRET -and
    $env:AZURE_AD_TENANT_ID -notmatch '^your-' -and $env:AZURE_AD_CLIENT_SECRET -ne 'replace-locally'
if (-not $Auth) {
    $Auth = if ($entraConfigured) { 'sso' } else { 'mock' }
}

$env:APP_ENV = 'local'
$env:APP_ORIGIN = $origin
$env:ALLOWED_ORIGINS = $origin
switch ($Auth) {
    'sso' {
        if (-not $entraConfigured) {
            throw 'SSO mode needs AZURE_AD_TENANT_ID, AZURE_AD_CLIENT_ID and AZURE_AD_CLIENT_SECRET in .env.'
        }
        $env:AUTH_REQUIRED = 'true'
        $env:AUTH_MOCK_MODE = 'false'
        $env:AZURE_AD_REDIRECT_URI = "$origin/api/v1/auth/callback"
        $env:AZURE_AD_POST_LOGOUT_REDIRECT_URI = "$origin/login"
    }
    'mock' {
        $env:AUTH_REQUIRED = 'true'
        $env:AUTH_MOCK_MODE = 'true'
        Remove-Item env:AZURE_AD_TENANT_ID -ErrorAction SilentlyContinue
    }
    'off' {
        $env:AUTH_REQUIRED = 'false'
        $env:AUTH_MOCK_MODE = 'false'
    }
}

if ($UsePostgres) {
    if (-not $env:DATABASE_URL -or $env:DATABASE_URL -match '^sqlite') {
        throw 'Set DATABASE_URL to a PostgreSQL URL in .env to use -UsePostgres.'
    }
}
else {
    $dataDir = Join-Path $repoRoot 'backend/.local'
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
    $env:DATABASE_URL = 'sqlite+pysqlite:///' + ((Join-Path $dataDir 'aimplify-local.db') -replace '\\', '/')
}

if (-not $SkipInstall) {
    Invoke-Step 'Installing backend dependencies' { uv sync --project backend --all-extras }
    if (-not (Test-Path (Join-Path $repoRoot 'frontend/node_modules'))) {
        Invoke-Step 'Installing frontend dependencies' { npm ci --prefix frontend --no-audit --no-fund }
    }
}

if (-not $SkipBuild) {
    Invoke-Step 'Building frontend' { npm run build --prefix frontend }
}
$env:FRONTEND_DIST = Join-Path $repoRoot 'frontend/dist'
if (-not (Test-Path (Join-Path $env:FRONTEND_DIST 'index.html'))) {
    throw 'frontend/dist/index.html is missing. Run without -SkipBuild.'
}

Push-Location (Join-Path $repoRoot 'backend')
try {
    if ($UsePostgres) {
        Invoke-Step 'Applying database migrations' { uv run --no-sync alembic upgrade head }
    }

    Write-Host ''
    Write-Host "App:    $origin" -ForegroundColor Green
    Write-Host "Usage:  $origin/usage" -ForegroundColor Green
    Write-Host "Health: $origin/health/ready" -ForegroundColor Green
    Write-Host "Auth:   $Auth   Database: $(if ($UsePostgres) { 'PostgreSQL' } else { 'SQLite (backend/.local)' })"
    Write-Host 'Press Ctrl+C to stop.'
    Write-Host ''
    uv run --no-sync uvicorn aimplify_intake.main:app --host 127.0.0.1 --port $Port
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
