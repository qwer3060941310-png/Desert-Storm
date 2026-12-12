# Unified dev task runner (offline build system; ASCII only).
# Usage: powershell -File run\dev.ps1 <task> [-TimeoutMs N]
# Tasks: build | run | smoke | test | screen | package | exe | clean | fresh | map | javadoc | env | audit | comments | probe
param(
    [Parameter(Position = 0)][string]$Task = 'build',
    [int]$TimeoutMs = 20000
)

# Portable: derive the deploy root from this script's location (run\ -> <src>\run; its parent holds lib/, jdk/, data/).
# Override with the DSF_ROOT environment variable when the layout differs.
. (Join-Path $PSScriptRoot '_env.ps1')
$srcRoot = Get-DsfSrcRoot
# Working directory of the game: the deploy root that owns data/ (libGDX resolves data/
# relative to the CWD), NOT merely the parent of the source tree.
$root    = Get-DsfDataRoot

$runDir  = Join-Path $srcRoot 'run'
$classes = Get-DsfClassesDir
$java    = Get-DsfTool 'java'

function Invoke-Script($name, $extraArgs) {
    $p = Join-Path $runDir $name
    if (-not (Test-Path $p)) { throw "missing script: $p" }
    if ($extraArgs) { & $p @extraArgs } else { & $p }
}

switch ($Task.ToLower()) {
    'build'   { Invoke-Script 'build.ps1' }
    'package' { Invoke-Script 'package.ps1' }
    'exe'     { Invoke-Script 'package-exe.ps1' }
    'smoke'   { & (Join-Path $runDir 'smoke.ps1') -TimeoutMs $TimeoutMs }
    'test'    { & (Join-Path $runDir 'test.ps1') }
    'screen'  { & (Join-Path $runDir 'screen-check.ps1') -WaitMs $TimeoutMs }
    'map'     { Invoke-Script 'ai-map.ps1' }
    'javadoc' { Invoke-Script 'ai-javadoc.ps1' }
    'env'     { Invoke-Script 'env-check.ps1' }
    'audit'   { Invoke-Script 'deobf-audit.ps1' }
    'comments' { Invoke-Script 'comment-audit.ps1' }

    'probe' {
        $cp = "$classes;" + (Get-DsfClasspath)
        & $java -cp $cp com.desertstormfront.mod.ModGameplayProbeTest
    }

    'verify-events' {
        $cp = "$classes;" + (Get-DsfClasspath)
        & $java -cp $cp com.desertstormfront.mod.ModEventFlowTest
        if ($LASTEXITCODE -ne 0) { Write-Host "VERIFY_EVENTS_FAILED code=$LASTEXITCODE" } else { Write-Host 'VERIFY_EVENTS_OK' }
    }

    'clean' {
        # Regenerable outputs only. The previous version deleted <root>\dist and
        # <srcRoot>\build WHOLESALE and would have destroyed two things that no script
        # rebuilds:
        #
        #   dist\DesertStormfrontOnline-client.zip (130 MB) + dist\client\
        #       'DesertStormfrontOnline' appears in no .ps1/.bat/.gradle/js file - the
        #       Online client is a pre-existing deliverable, so a blanket dist\ delete
        #       loses it for good.
        #   <srcRoot>\build\reports\ + rename-report.tsv
        #       build.ps1's own comment says the mirror "holds tooling reports
        #       (rename-report.tsv, reports/...) that must be preserved"; only the class
        #       mirror (com\) and compile.log belong to the build.
        #
        # Everything removed below is recreated by build.ps1 / package.ps1 /
        # package-exe.ps1. Verified that every jar under dist\ also exists in lib\
        # (except the generated DesertStormfront.jar), so removing dist\*.jar is safe.
        $dirs = @(
            (Join-Path $root 'appbuild'),
            (Join-Path $root 'dist\win'),
            (Join-Path $root 'dist\data'),
            (Join-Path $root 'dist\mod'),
            (Join-Path $srcRoot 'build\com'),
            (Join-Path $srcRoot 'build\classes'),
            # Stale second app image. package-exe.ps1's comment asks to keep this deleted:
            # launching it fails with 'Error opening ...\app\DesertStormfront.cfg', and
            # run\run-exe.ps1 deliberately resolves the deploy root instead of this path.
            (Join-Path $srcRoot 'dist\win'),
            (Join-Path $srcRoot 'dist\data'),
            (Join-Path $srcRoot 'dist\mod')
        )
        foreach ($d in $dirs) {
            if (Test-Path $d) { Remove-Item $d -Recurse -Force; Write-Host "removed dir : $d" }
        }
        foreach ($r in @($root, $srcRoot)) {
            $dist = Join-Path $r 'dist'
            if (-not (Test-Path $dist)) { continue }
            Get-ChildItem -Path $dist -File -Filter '*.jar' -ErrorAction SilentlyContinue |
                ForEach-Object { Remove-Item $_.FullName -Force; Write-Host "removed file: $($_.FullName)" }
        }
        foreach ($f in @((Join-Path $root 'appbuild\classes\compile.log'),
                         (Join-Path $srcRoot 'build\compile.log'))) {
            if (Test-Path $f) { Remove-Item $f -Force; Write-Host "removed file: $f" }
        }
        Get-ChildItem -Path $runDir -Filter '*.log' -ErrorAction SilentlyContinue |
            ForEach-Object { Remove-Item $_.FullName -Force }
        Write-Host 'CLEAN_DONE'
    }

    'fresh' {
        # Clean then rebuild the whole desktop chain from scratch, so the shipped exe can
        # never contain a stale class or jar. Rationale: package-exe.ps1 only rebuilds the
        # main jar when it is MISSING, so an incremental 'exe' can silently package an old
        # jar (hit for real: a 12-day-old app image was being launched).
        foreach ($t in @('clean', 'build', 'package', 'exe')) {
            Write-Host ("fresh: " + $t)
            & $PSCommandPath $t
            if ($LASTEXITCODE -ne 0 -and $null -ne $LASTEXITCODE) { throw "fresh: task '$t' failed ($LASTEXITCODE)" }
        }
        Write-Host 'FRESH_DONE'
    }

    'run' {
        if (-not (Test-Path $classes)) { throw "missing build output: $classes (run 'dev.ps1 build' first)" }
        $cp = "$classes;" + (Join-Path $root 'lib\*')
        # -mNobleMaster, not -mReview: Review selects ExpiringLicense(BuildInfo date,
        # 90 days) which is always expired -> stuck on the black BootScreen.
        Write-Host "starting DesktopLauncher (-mNobleMaster -debug) ..."
        # resources (data/...) are resolved against the working directory -> run from project root
        Push-Location $root
        try {
            & $java -cp $cp com.desertstormfront.desktop.DesktopLauncher -mNobleMaster -debug
        } finally {
            Pop-Location
        }
    }

    default {
        Write-Host "unknown task: $Task"
        Write-Host "available: build run smoke package exe clean fresh map javadoc env"
        exit 1
    }
}
