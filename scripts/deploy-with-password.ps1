param(
    [Parameter(Mandatory = $true)]
    [string]$Password
)

$ErrorActionPreference = "Stop"
$VPS = "212.85.19.210"
$User = "root"
$APP_DIR = "/opt/crmnexus"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

if (-not (Get-Module -ListAvailable -Name Posh-SSH)) {
    Write-Host "Instalando modulo Posh-SSH..." -ForegroundColor Yellow
    Install-Module Posh-SSH -Force -Scope CurrentUser
}

Import-Module Posh-SSH

$securePass = ConvertTo-SecureString $Password -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential($User, $securePass)

Write-Host "==> Empacotando projeto..." -ForegroundColor Cyan
$archive = Join-Path $env:TEMP "crmnexus-deploy.tar.gz"
if (Test-Path $archive) { Remove-Item $archive -Force }

Push-Location $ProjectRoot
tar -czf $archive --exclude=node_modules --exclude=frontend/dist --exclude=backend/dist --exclude=.git --exclude=backend/.env .
Pop-Location

Write-Host "==> Enviando para VPS..." -ForegroundColor Cyan
$session = New-SSHSession -ComputerName $VPS -Credential $cred -AcceptKey -Force
if (-not $session) { throw "Falha ao conectar SSH" }

Invoke-SSHCommand -SessionId $session.SessionId -Command "mkdir -p $APP_DIR /tmp" | Out-Null
Set-SCPItem -ComputerName $VPS -Credential $cred -Path $archive -Destination "/root/" -AcceptKey -Force

Write-Host "==> Executando deploy remoto..." -ForegroundColor Cyan
$result = Invoke-SSHCommand -SessionId $session.SessionId -Command "cd $APP_DIR && tar -xzf /root/crmnexus-deploy.tar.gz && sed -i 's/\r$//' scripts/deploy-remote.sh && chmod +x scripts/deploy-remote.sh && bash scripts/deploy-remote.sh" -TimeOut 600
Write-Host $result.Output
if ($result.Error) { Write-Host $result.Error -ForegroundColor Red }

Remove-SSHSession -SessionId $session.SessionId | Out-Null
Write-Host "`n==> Deploy concluido! Acesse http://${VPS}:3000" -ForegroundColor Green
