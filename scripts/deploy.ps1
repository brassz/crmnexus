$ErrorActionPreference = "Stop"
$VPS = "root@212.85.19.210"
$APP_DIR = "/opt/crmnexus"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

Write-Host "==> Empacotando projeto..." -ForegroundColor Cyan
$archive = Join-Path $env:TEMP "crmnexus-deploy.tar.gz"
if (Test-Path $archive) { Remove-Item $archive }

Push-Location $ProjectRoot
tar -czf $archive `
  --exclude=node_modules `
  --exclude=frontend/dist `
  --exclude=backend/dist `
  --exclude=.git `
  --exclude=backend/.env `
  .
Pop-Location

Write-Host "==> Enviando para VPS ($VPS)..." -ForegroundColor Cyan
ssh -o StrictHostKeyChecking=no $VPS "mkdir -p $APP_DIR"
scp -o StrictHostKeyChecking=no $archive "${VPS}:/tmp/crmnexus-deploy.tar.gz"

Write-Host "==> Extraindo e iniciando na VPS..." -ForegroundColor Cyan
ssh -o StrictHostKeyChecking=no $VPS @"
cd $APP_DIR
tar -xzf /tmp/crmnexus-deploy.tar.gz
chmod +x scripts/deploy-remote.sh
bash scripts/deploy-remote.sh
"@

Write-Host "==> Deploy concluido!" -ForegroundColor Green
