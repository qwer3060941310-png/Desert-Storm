$map=@"
# Batch 9 methods (M) - Player getNextUpdateTime/setNextUpdateTime from AIPlanner call-site evidence.
# Unit's 1-2 letter methods are synthetic accessors (identical bodies to existing public getters/setters); skipped per discipline.
com.desertstormfront.game.player.Player`tM`tc`t()J`t
com.desertstormfront.game.player.Player`tM`ta`t(J)V`t
com.desertstormfront.game.player.Player`tM`to`t()I`tgetNextUpdateTime
com.desertstormfront.game.player.Player`tM`tb`t(I)V`tsetNextUpdateTime
"@
Set-Content -Path (Join-Path $PSScriptRoot 'map-batch9-methods.tsv') -Value $map -Encoding UTF8
. (Join-Path $PSScriptRoot '_env.ps1')
& (Join-Path $PSScriptRoot 'deobf-rename.ps1') -Map 'run\map-batch9-methods.tsv' -Apply
Write-Host "=== BUILD ==="
& (Join-Path $PSScriptRoot 'build.ps1') 2>&1 | Out-String -Width 200 | Select-Object -Last 10
Write-Host "BUILD_EXIT=$LASTEXITCODE"
