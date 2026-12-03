#requires -Version 7.0
param([switch] $Login, [switch] $Qr, [switch] $ListFolders, [switch] $ExportOnly, [string] $Folder)
$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher'
$python = Join-Path $directory 'telegram-venv/Scripts/python.exe'
$credentials = Get-Content -LiteralPath (Join-Path $directory 'telegram-api.json') -Raw | ConvertFrom-Json
$secureHash = $credentials.hash | ConvertTo-SecureString
$env:TG_API_ID = $credentials.id
$env:TG_API_HASH = [System.Net.NetworkCredential]::new('', $secureHash).Password
try {
    Push-Location $PSScriptRoot
    try {
        $arguments = @('tools/telegram-user.py')
        if ($Login) { $arguments += '--login' }
        if ($Qr) { $arguments += '--qr' }
        if ($ListFolders) { $arguments += '--list-folders' }
        if ($Folder) { $arguments += @('--folder', $Folder) }
        if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 10808 -State Listen -ErrorAction SilentlyContinue) {
            $arguments += @('--socks-port', '10808')
        }
        & $python @arguments
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
        if ($ListFolders -or $ExportOnly) { return }
        node collect.mjs telegram-user
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    } finally { Pop-Location }
} finally {
    Remove-Item Env:TG_API_ID, Env:TG_API_HASH -ErrorAction SilentlyContinue
}
