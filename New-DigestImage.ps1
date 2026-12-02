#requires -Version 7.0
<#
    Детерминированная инфографика для поста: без моделей и без интернета.
    Рисует ту же нумерацию, что в тексте, по JSON из build.mjs.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $JsonPath,
    [string] $OutPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$data = Get-Content -LiteralPath $JsonPath -Raw -Encoding utf8 | ConvertFrom-Json
$items = @($data.selected)
if (-not $items.Count) { throw 'В JSON нет событий.' }

$categories = @{
    dance = 'Танцы'; musical = 'Мюзикл'; cinema = 'Кино'; theatre = 'Театр'
    concert = 'Живая музыка'; active = 'Активный отдых'; craft = 'Мастер-класс'
    lecture = 'Лекция'; museum = 'Выставка'; food = 'Еда'; games = 'Игры'
}
$weekdays = @{ 'Mon' = 'понедельник'; 'Tue' = 'вторник'; 'Wed' = 'среда'; 'Thu' = 'четверг'; 'Fri' = 'пятница'; 'Sat' = 'суббота'; 'Sun' = 'воскресенье' }
$months = 'января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'

$width = 1080
$margin = 64
$rowHeight = 164
$headerHeight = 372
$footerHeight = 120
$height = $headerHeight + $items.Count * ($rowHeight + 18) + $footerHeight
if (-not $OutPath) { $OutPath = [IO.Path]::ChangeExtension($JsonPath, '.png') }

$bitmap = [System.Drawing.Bitmap]::new($width, $height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

$background = [System.Drawing.ColorTranslator]::FromHtml('#101820')
$paper = [System.Drawing.ColorTranslator]::FromHtml('#F4E9D8')
$ink = [System.Drawing.ColorTranslator]::FromHtml('#101820')
$accent = [System.Drawing.ColorTranslator]::FromHtml('#2E7D6E')
$muted = [System.Drawing.ColorTranslator]::FromHtml('#7D9A93')

$graphics.Clear($background)
$brushPaper = [System.Drawing.SolidBrush]::new($paper)
$brushInk = [System.Drawing.SolidBrush]::new($ink)
$brushAccent = [System.Drawing.SolidBrush]::new($accent)
$brushMuted = [System.Drawing.SolidBrush]::new($muted)

function New-Font([string] $name, [single] $size, [System.Drawing.FontStyle] $style = 'Regular') {
    return [System.Drawing.Font]::new($name, $size, $style, [System.Drawing.GraphicsUnit]::Pixel)
}

# ConvertFrom-Json сам превращает ISO-даты в DateTime, поэтому разбираем оба случая.
function Get-MoscowTime([object] $value) {
    if ($value -is [datetime]) { return $value.ToUniversalTime().AddHours(3) }
    return [datetime]::Parse([string]$value, [cultureinfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime().AddHours(3)
}

$fontKicker = New-Font 'Segoe UI Semibold' 28
$fontTitle = New-Font 'Segoe UI Black' 84 ([System.Drawing.FontStyle]::Bold)
$fontSubtitle = New-Font 'Segoe UI' 32
$fontNumber = New-Font 'Segoe UI Black' 44 ([System.Drawing.FontStyle]::Bold)
$fontItem = New-Font 'Segoe UI Semibold' 38 ([System.Drawing.FontStyle]::Bold)
$fontMeta = New-Font 'Segoe UI' 26
$fontFooter = New-Font 'Segoe UI' 24

function Split-Title([string] $text, $font, [single] $maxWidth, [int] $maxLines) {
    $words = $text -split '\s+'
    $lines = @()
    $current = ''
    foreach ($word in $words) {
        $candidate = if ($current) { "$current $word" } else { $word }
        if ($graphics.MeasureString($candidate, $font).Width -le $maxWidth) { $current = $candidate; continue }
        if ($current) { $lines += $current }
        $current = $word
    }
    if ($current) { $lines += $current }
    if ($lines.Count -gt $maxLines) {
        $kept = @($lines[0..($maxLines - 1)])
        $last = $kept[$maxLines - 1]
        while ($last.Length -gt 4 -and $graphics.MeasureString($last + '…', $font).Width -gt $maxWidth) {
            $last = $last.Substring(0, $last.Length - 1)
        }
        $kept[$maxLines - 1] = $last.TrimEnd(' ', '—', '-', '/') + '…'
        $lines = $kept
    }
    return ,$lines
}

$today = Get-Date
$dateText = ('{0}, {1} {2}' -f $weekdays[$today.ToString('ddd', [cultureinfo]::GetCultureInfo('en-US'))], $today.Day, $months[$today.Month - 1])

$graphics.DrawString('САНКТ-ПЕТЕРБУРГ  /  ' + $dateText.ToUpper(), $fontKicker, $brushMuted, $margin, 56)
$graphics.DrawString('Что поделать', $fontTitle, $brushPaper, ($margin - 6), 108)
$graphics.DrawString('на этой неделе', $fontTitle, $brushPaper, ($margin - 6), 200)
$graphics.DrawString('Выпуск для двоих · ' + $items.Count + ' планов', $fontSubtitle, $brushMuted, $margin, 320)

$y = $headerHeight
foreach ($item in $items) {
    $index = [array]::IndexOf($items, $item) + 1
    $graphics.FillRectangle($brushPaper, $margin, $y, ($width - 2 * $margin), $rowHeight)

    $graphics.FillRectangle($brushAccent, $margin + 24, $y + 34, 80, 80)
    $numberSize = $graphics.MeasureString([string]$index, $fontNumber)
    $graphics.DrawString([string]$index, $fontNumber, $brushPaper,
        ($margin + 24 + (80 - $numberSize.Width) / 2), ($y + 34 + (80 - $numberSize.Height) / 2))

    $title = [string]$item.title
    $maxWidth = $width - 2 * $margin - 132 - 40
    $titleLines = Split-Title $title $fontItem $maxWidth 2
    $lineY = $y + 26
    foreach ($line in $titleLines) {
        $graphics.DrawString($line, $fontItem, $brushInk, ($margin + 132), $lineY)
        $lineY += 46
    }

    $start = Get-MoscowTime $item.start
    $dayLabel = $weekdays[$start.ToString('ddd', [cultureinfo]::GetCultureInfo('en-US'))]
    $when = '{0}, {1} {2}, {3:HH:mm}' -f $dayLabel, $start.Day, $months[$start.Month - 1], $start
    if ($item.finish) {
        $finish = Get-MoscowTime $item.finish
        $when = 'до {0} {1}' -f $finish.Day, $months[$finish.Month - 1]
    }
    $meta = '{0} · {1}' -f $categories[[string]$item.category], $when
    $graphics.DrawString($meta, $fontMeta, $brushMuted, ($margin + 132), ($lineY + 4))

    $y += $rowHeight + 18
}

$graphics.DrawString('Даты, цены, дорога и ссылки — в тексте выпуска.', $fontFooter, $brushMuted, $margin, ($y + 14))

$directory = Split-Path -Parent $OutPath
if ($directory -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory | Out-Null }
$bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)

$graphics.Dispose()
$bitmap.Dispose()
Write-Output $OutPath
