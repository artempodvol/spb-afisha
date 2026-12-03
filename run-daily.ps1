#requires -Version 7.0
<#
    Ежедневный прогон: собрать → отобрать → нарисовать картинку → (по флагу) опубликовать.
    Токен MAX берётся из DPAPI-хранилища и передаётся в Node через переменную окружения.
    Публикация — через Node (lib/max.mjs): локальный curl на Windows не умеет
    цепочку сертификатов Минцифры и падает с SEC_E_NO_CREDENTIALS.
#>
[CmdletBinding()]
param(
    [switch] $Publish,
    [switch] $NoImage,
    [int] $Limit = 6
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
# Без этого вывод node (UTF-8) превращается в кракозябры в логе.
$OutputEncoding = [System.Text.UTF8Encoding]::new()
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
# Планировщик запускает задачу в другом окружении: путь к node не гарантирован.
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node -and (Test-Path 'C:\Program Files\nodejs\node.exe')) { $node = 'C:\Program Files\nodejs\node.exe' }
if (-not $node) { throw 'Не найден node.exe' }

# Токен VK (сервисный ключ): окружение или DPAPI.
if (-not $env:VK_TOKEN) {
    $vkSecret = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/vk.dpapi'
    if (Test-Path -LiteralPath $vkSecret) {
        $secureVk = (Get-Content -LiteralPath $vkSecret -Raw).Trim() | ConvertTo-SecureString
        $env:VK_TOKEN = [System.Net.NetworkCredential]::new('', $secureVk).Password
    }
}

# Ключ API Поиска по организациям Яндекса (еда рядом): окружение или DPAPI.
if (-not $env:YANDEX_MAPS_KEY) {
    $mapsSecret = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/ymaps.dpapi'
    if (Test-Path -LiteralPath $mapsSecret) {
        $secureMaps = (Get-Content -LiteralPath $mapsSecret -Raw).Trim() | ConvertTo-SecureString
        $env:YANDEX_MAPS_KEY = [System.Net.NetworkCredential]::new('', $secureMaps).Password
    }
}

# Токен Timepad: переменная окружения или DPAPI-хранилище рядом с токеном MAX.
if (-not $env:TIMEPAD_TOKEN) {
    $timepadSecret = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/timepad.dpapi'
    if (Test-Path -LiteralPath $timepadSecret) {
        $secureTimepad = (Get-Content -LiteralPath $timepadSecret -Raw).Trim() | ConvertTo-SecureString
        $env:TIMEPAD_TOKEN = [System.Net.NetworkCredential]::new('', $secureTimepad).Password
    }
}
$stamp = Get-Date -Format 'yyyy-MM-dd'
$logDirectory = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$logPath = Join-Path $logDirectory "$stamp.log"

function Write-Log([string] $message) {
    $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $message
    Write-Host $line
    Add-Content -LiteralPath $logPath -Value $line -Encoding utf8
}

try {
    # Токен нужен уже синхронизации реакций, а не только публикации.
    $secret = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/token.dpapi'
    if (-not $env:MAX_BOT_TOKEN -and (Test-Path -LiteralPath $secret)) {
        $secure = (Get-Content -LiteralPath $secret -Raw).Trim() | ConvertTo-SecureString
        $env:MAX_BOT_TOKEN = [System.Net.NetworkCredential]::new('', $secure).Password
    }
    if (-not $env:MAX_BOT_TOKEN) { throw 'Нет токена MAX (переменная MAX_BOT_TOKEN или token.dpapi).' }

    Write-Log 'Синхронизация реакций из MAX'
    try {
        $syncOutput = & $node (Join-Path $PSScriptRoot 'feedback-sync.mjs') 2>&1
        $syncOutput | ForEach-Object { Write-Log $_ }
    } catch {
        Write-Log "Реакции не синхронизированы: $($_.Exception.Message)"
    }

    if ($env:TELEGRAM -ne 'off' -and (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/telegram-api.json'))) {
        try {
            $pwsh = Join-Path $PSHOME 'pwsh.exe'
            $telegramLog = Join-Path $logDirectory "$stamp-telegram-user.log"
            & $pwsh -NoLogo -NoProfile -File (Join-Path $PSScriptRoot 'Connect-TelegramUser.ps1') -ExportOnly *> $telegramLog
            if ($LASTEXITCODE -eq 0) { Write-Log 'Пользовательская афиша Telegram обновлена.' }
            else { Write-Log "Telegram API не обновился. Подробности: $telegramLog" }
        } catch {
            Write-Log "Telegram API не обновился: $($_.Exception.Message)"
        }
    }

    Write-Log 'Сбор событий'
    node collect.mjs 2>&1 | Out-File -LiteralPath (Join-Path $logDirectory "$stamp-collect.json") -Encoding utf8
    if ($LASTEXITCODE -ne 0) { throw "collect.mjs завершился с кодом $LASTEXITCODE" }

    Write-Log 'Сборка выпуска'
    $env:DIGEST_LIMIT = $Limit
    node build.mjs 2>&1 | ForEach-Object { Write-Log $_ }
    if ($LASTEXITCODE -ne 0) { throw "build.mjs завершился с кодом $LASTEXITCODE" }

    Write-Log 'Обновление страницы афиши'
    node site.mjs 2>&1 | ForEach-Object { Write-Log $_ }

    $json = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'out') -Filter "digest-$stamp.json" |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $json) { throw 'Файл выпуска не найден.' }

    # Фото события для шапки: первое, у которого нашлась картинка.
    $hero = $null
    if (-not $NoImage) {
        try {
            $hero = (& $node (Join-Path $PSScriptRoot 'hero.mjs') $json.FullName (Join-Path $PSScriptRoot 'out/hero.jpg') 2>$null | Select-Object -Last 1)
            if ($hero) { $hero = $hero.Trim(); Write-Log "Фото шапки: $hero" }
        } catch {
            $hero = $null
        }
    }

    $image = $null
    if (-not $NoImage) {
        try {
            $imageArgs = @{ JsonPath = $json.FullName }
            if ($hero -and (Test-Path -LiteralPath $hero)) { $imageArgs.HeroPath = $hero }
            $image = & (Join-Path $PSScriptRoot 'New-DigestImage.ps1') @imageArgs
            Write-Log "Картинка: $image"
        } catch {
            Write-Log "Картинку нарисовать не удалось: $($_.Exception.Message)"
        }
    }

    $parts = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'out') -Filter "digest-$stamp-*.txt" | Sort-Object Name)
    if (-not $parts.Count) { throw 'Текстовые части выпуска не найдены.' }
    Write-Log ('Частей: {0}' -f $parts.Count)

    if (-not $Publish) {
        Write-Log 'Черновик: в канал ничего не отправлено (нужен флаг -Publish).'
        exit 0
    }

    # Публикуем страницу афиши: коммитим только docs/ и пушим.
    try {
        $env:GIT_TERMINAL_PROMPT = '0'
        git add docs | Out-Null
        $changes = git status --porcelain docs
        if ($changes) {
            git -c user.name="Афиша-бот" -c user.email="afisha@local" commit -q -m "Афиша: $stamp" | Out-Null
            git push origin main 2>&1 | ForEach-Object { Write-Log $_ }
            Write-Log 'Страница афиши отправлена на GitHub'
        } else {
            Write-Log 'Страница афиши не изменилась'
        }
    } catch {
        Write-Log "Не удалось обновить страницу на GitHub: $($_.Exception.Message)"
    }

    $arguments = @($parts | ForEach-Object { $_.FullName })
    if ($image) { $arguments += @('--image', $image) }
    $output = node publish.mjs @arguments 2>&1
    $output | ForEach-Object { Write-Log $_ }
    if ($LASTEXITCODE -ne 0) { throw "publish.mjs завершился с кодом $LASTEXITCODE" }
    exit 0
} catch {
    Write-Log "ОШИБКА: $($_.Exception.Message)"
    exit 1
}
