#requires -Version 7.0
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [string] $TextPath,

    [string] $ImagePath
)

$ErrorActionPreference = 'Stop'
$chatId = '-81885537267920'
$api = 'https://platform-api2.max.ru'
$caFile = Join-Path $PSScriptRoot 'max-weekend/max-root.crt'
$text = (Get-Content -LiteralPath $TextPath -Raw -Encoding utf8).Trim()
$image = if ($ImagePath) { Get-Item -LiteralPath $ImagePath }

if ($text.Length -lt 1 -or $text.Length -gt 4000) {
    throw 'The post must contain 1 to 4000 characters.'
}
if ($ImagePath -and ($image -isnot [System.IO.FileInfo] -or $image.Extension -ine '.png' -or $image.Length -eq 0)) {
    throw 'Provide a nonempty PNG file.'
}
if (-not $PSCmdlet.ShouldProcess($chatId, 'Publish a MAX post')) {
    return
}

$token = $env:MAX_BOT_TOKEN
$secretPath = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/token.dpapi'
if (-not $token -and (Test-Path -LiteralPath $secretPath)) {
    $secureToken = Get-Content -LiteralPath $secretPath -Raw | ConvertTo-SecureString
    $token = [System.Net.NetworkCredential]::new('', $secureToken).Password
}
if ([string]::IsNullOrWhiteSpace($token)) {
    $token = Read-Host 'Enter the new MAX bot token' -MaskInput
}
if ([string]::IsNullOrWhiteSpace($token)) {
    throw 'A MAX bot token is required.'
}

$headers = @{ Authorization = $token.Trim(); Accept = 'application/json' }

function Invoke-MaxApi([string] $uri, [string] $json) {
    $config = @(
        'header = "Authorization: ' + $headers.Authorization + '"'
        'header = "Accept: application/json"'
    )
    $curlArgs = @('--silent', '--show-error', '--max-time', '30', '--cacert', $caFile,
                  '--request', 'POST', '--write-out', '%{http_code}', '--config', '-', $uri)
    if ($json) {
        $config += 'header = "Content-Type: application/json; charset=utf-8"'
        $escaped = $json.Replace('\', '\\').Replace('"', '\"')
        $config += 'data-binary = "' + $escaped + '"'
    }
    $raw = ($config -join "`n") | & curl.exe @curlArgs
    if ($LASTEXITCODE -ne 0) {
        throw 'MAX API connection failed.'
    }
    $raw = $raw -join "`n"
    [pscustomobject]@{
        Status = [int]$raw.Substring($raw.Length - 3)
        Body = $raw.Substring(0, $raw.Length - 3) | ConvertFrom-Json
    }
}

$body = @{ text = $text }
if ($image) {
try {
    $endpointResponse = Invoke-MaxApi "$api/uploads?type=image"
    if ($endpointResponse.Status -ne 200) {
        throw "MAX rejected the image upload request. HTTP $($endpointResponse.Status)."
    }
    $endpoint = $endpointResponse.Body
    $uploadUri = [uri] $endpoint.url
    if (-not $uploadUri.IsAbsoluteUri -or $uploadUri.Scheme -ne 'https') {
        throw 'MAX returned an invalid upload URL.'
    }
    $upload = Invoke-RestMethod -Method Post -Uri $uploadUri -Headers $headers -Form @{ data = $image } -TimeoutSec 90 -MaximumRedirection 0
} catch {
    $status = $_.Exception.Response.StatusCode
    if ($status) { throw "MAX image upload failed. HTTP $status." }
    throw "MAX image upload failed ($($_.Exception.GetType().Name))."
}

$photo = $upload.photos.PSObject.Properties | Select-Object -First 1
$photoToken = $photo.Value.token
if (-not $photoToken) {
    throw 'MAX returned no image token.'
}

$body.attachments = @(@{ type = 'image'; payload = @{ token = $photoToken } })
}
$body = $body | ConvertTo-Json -Depth 6 -Compress

for ($attempt = 0; $attempt -lt 5; $attempt++) {
    $result = Invoke-MaxApi "$api/messages?chat_id=$chatId" $body
    $status = $result.Status
    $response = $result.Body

    if ($status -eq 400 -and $response.code -eq 'attachment.not.ready' -and $attempt -lt 4) {
        Start-Sleep -Seconds ([math]::Pow(2, $attempt))
        continue
    }

    $messageId = $response.message.body.mid
    if ($status -ne 200 -or -not $messageId) {
        throw "MAX did not confirm publication. HTTP $status, API code: $($response.code)"
    }
    Write-Output $messageId
    break
}
