# Multiplayer end-to-end check (opt-in, NOT part of run\test.ps1).
#
# Runs the real client against the real dedicated server:
#   this tree's classes                   -> client
#   D:\desertstormfront\game-server\build -> authoritative server (original core)
#
# What it proves (that the in-repo gates cannot):
#   - the Wire constants really line up with the server's Wire.java
#   - the world snapshot survives a round trip through the original core
#   - the server, not the client, decides PLAYING
#   - lockstep does not diverge (both clients end on the same game time)
#   - the SYNC cadence really is ~99 ms
#
# Why it is not a gate: it needs a JVM plus game data outside this repository, and
# it spawns a server process. run\test.ps1 must stay runnable offline on its own.
#
# Usage: powershell -File run\e2e-multiplayer.ps1

. (Join-Path $PSScriptRoot '_env.ps1')
$classes = Get-DsfClassesDir
$java    = Get-DsfTool 'java'
$root    = Get-DsfDataRoot
if (-not $java) { throw 'java not found (set DSF_JAVA_HOME or JAVA_HOME)' }

$out = Join-Path $PSScriptRoot 'e2e-out.log'
$err = Join-Path $PSScriptRoot 'e2e-err.log'
foreach ($f in @($out, $err)) { if (Test-Path $f) { Remove-Item $f -Force } }

Write-Host 'Running multiplayer end-to-end check (spawns a dedicated server)...'
$cp = $classes + ';' + (Get-DsfClasspath)
$argList = @('-cp', $cp, 'com.desertstormfront.test.MultiplayerE2ETest')
$p = Start-Process -FilePath $java -ArgumentList $argList -WorkingDirectory $root -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
# Touch .Handle so the process handle is cached; otherwise .ExitCode reads back empty
# after WaitForExit on some PowerShell versions.
$null = $p.Handle
$null = $p.WaitForExit(180000)
if (-not $p.HasExited) { $p.Kill(); throw 'e2e timed out after 180s' }
$code = $p.ExitCode

Get-Content $out -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\[e2e\]|ok:|FAIL|E2E (PASSED|FAILED)' } | ForEach-Object { Write-Host $_ }

if ($code -ne 0) {
    Write-Host '--- stderr tail ---'
    Get-Content $err -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
    throw "e2e FAILED exit=$code"
}
Write-Host 'E2E OK'
