<#
.SYNOPSIS
    Mirror the desktop game's bundled resources into the Android asset folder so Gradle packs
    them into the APK. Run from the repository root:

        powershell -ExecutionPolicy Bypass -File sync-android-assets.ps1

.DESCRIPTION
    The game loads everything via Gdx.files.internal("data/<name>"), which on Android resolves
    to <apk>/assets/data/<name>. We expose the game's `data/` (and optionally `mod/`) to Gradle
    by creating a directory junction inside android/assets. A junction is transparent to Gradle's
    asset packaging and needs no admin rights on the same volume. If junction creation fails it
    falls back to a robocopy mirror.

    The repo root has NO `data/` folder - the real game assets live in the deploy root
    (D:\desertstormfront\data, per run\*.ps1 which derive the deploy root from run\'s parent).
    Pass -DataSource explicitly if your layout differs.

.PARAMETER DataSource
    Path to the game's `data/` folder. Auto-detected (repo data/ -> D:\desertstormfront\data) if omitted.

.PARAMETER ModSource
    Path to the `mod/` folder. Defaults to the repo-root mod/. (Mod *loading* is not yet wired for
    Android - see GameFile/ModLoader - so this only future-proofs the layout.)
#>
[CmdletBinding()]
param(
    [string]$DataSource,
    [string]$ModSource
)
$ErrorActionPreference = 'Stop'
$repo   = $PSScriptRoot
$assets = Join-Path $repo 'android\assets'

# Auto-detect the data folder if not supplied.
if (-not $DataSource) {
    $candidates = @(
        (Join-Path $repo 'data'),
        'D:\desertstormfront\data',
        (Join-Path $repo '..\desertstormfront\data')
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $DataSource = $c; break }
    }
}
if (-not $ModSource) { $ModSource = Join-Path $repo 'mod' }

function Sync-AssetFolder {
    param(
        [string]$Src,
        [string]$Name,
        [switch]$Optional
    )
    if (-not $Src -or -not (Test-Path $Src)) {
        if ($Optional) { Write-Host "skipped (no source): $Name"; return }
        Write-Warning "source folder missing for '$Name'. Pass -DataSource <path> to the game's data/ folder."
        return
    }
    $dst = Join-Path $assets $Name
    if (Test-Path $dst) {
        $item = Get-Item $dst -Force
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            cmd /c "rmdir `"$dst`"" | Out-Null
        } else {
            Remove-Item $dst -Recurse -Force
        }
    }
    try {
        New-Item -ItemType Junction -Path $dst -Target $Src -Force | Out-Null
        Write-Host "linked $Name -> $dst (junction -> $Src)"
    } catch {
        Write-Host "junction failed ($_), mirroring via robocopy..."
        if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }
        robocopy $Src $dst /MIR /NFL /NDL /NJH /NJS | Out-Null
        Write-Host "mirrored $Name -> $dst"
    }
}

if (-not (Test-Path $assets)) { New-Item -ItemType Directory -Path $assets -Force | Out-Null }

Write-Host "Data source : $DataSource"
Sync-AssetFolder $DataSource 'data'
Sync-AssetFolder $ModSource 'mod' -Optional
Write-Host ''
Write-Host 'Android assets synced. Build with:  gradlew :android:assembleDebug'
