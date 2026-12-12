# Launch the packaged Windows app image (DesertStormfront.exe). ASCII only.
# Usage: powershell -ExecutionPolicy Bypass -File run\run-exe.ps1 [-ArgumentList @('-debug')]
#
# Why this exists instead of a relative path in run-exe.bat:
#
# run-exe.bat used to compute the exe as '%~dp0..\dist\win\DesertStormfront\DesertStormfront.exe',
# which resolves to <sourceRoot>\dist\win. But package-exe.ps1 writes its app image to
# <deployRoot>\dist\win, and those are DIFFERENT directories whenever the checkout is reached
# through a junction - which is exactly the layout here (D:\desertstormfront\源代码 -> D:\源代码),
# and the deploy root is also what owns data/ and jdk/.
#
# Verified consequence: the old launcher started a 12-day-old app image (exe dated 09/26) while
# package-exe.ps1 had just written a fresh one (10/08), so "run the exe" silently tested stale
# code - the worst kind of false confidence. Resolving the root through _env.ps1 is the only
# rule that cannot pick the wrong tree (see the notes in _env.ps1 about junction discovery).
#
# NOTE: package-exe.ps1 warns that a second app image under <sourceRoot>\dist\win must stay
# deleted - launching that stale copy fails with 'Error opening ...\app\DesertStormfront.cfg'.
# This script never looks there.
. (Join-Path $PSScriptRoot '_env.ps1')

$root = Get-DsfDataRoot
$exe  = Join-Path $root 'dist\win\DesertStormfront\DesertStormfront.exe'
if (-not (Test-Path $exe)) {
    throw "exe not found: $exe (run run\package-exe.ps1 first)"
}

$appDir = Split-Path $exe -Parent
Write-Host ("launching " + $exe)
if ($args.Count -gt 0) {
    Start-Process -FilePath $exe -WorkingDirectory $appDir -ArgumentList $args
} else {
    Start-Process -FilePath $exe -WorkingDirectory $appDir
}
