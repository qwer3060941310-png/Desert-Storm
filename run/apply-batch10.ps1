$map=@"
# Batch 10 methods (M) - real game-body methods with code evidence; synthetic/conflicting/empty left blank.
com.desertstormfront.ai.intent.AIContext`tM`tc`t()I`tgetBudget
com.desertstormfront.ai.intent.AIContext`tM`ta`t(I)V`tsetBudget
com.desertstormfront.world.RoadTile`tM`tb`t()Z`tisVariant
com.desertstormfront.world.RoadTile`tM`ta`t(Z)V`tsetVariant
com.desertstormfront.session.impl.CampaignGameMode`tM`tp`t()Z`tisLiteOrMacBuild
com.desertstormfront.ui.hud.SelectionPanelBase`tM`ta`t(Ljava/lang/String;ZZZZZZ)V`tupdatePanel
com.desertstormfront.command.UnitCommander`tM`tb`t(Lcom/desertstormfront/game/model/Unit;)Z`t
com.desertstormfront.command.UnitCommander`tM`tb`t(Lcom/desertstormfront/game/World;Lcom/desertstormfront/game/player/Player;Lcom/desertstormfront/game/model/Unit;)Z`t
com.desertstormfront.command.NetworkedUnitCommander`tM`tb`t(Lcom/desertstormfront/game/model/Unit;)Z`t
com.desertstormfront.command.DirectUnitCommander`tM`tb`t(Lcom/desertstormfront/game/model/Unit;)Z`t
com.desertstormfront.session.impl.TutorialGameMode`tM`te`t()V`t
com.desertstormfront.session.impl.TutorialGameMode`tM`tf`t()V`t
com.desertstormfront.session.impl.TestScenarioMode`tM`te`t()V`t
com.desertstormfront.session.impl.TestScenarioMode`tM`tf`t()V`t
com.desertstormfront.ui.Label`tM`ta`t(I)V`t
com.desertstormfront.game.model.UnitType`tM`tr`t()Z`t
"@
Set-Content -Path (Join-Path $PSScriptRoot 'map-batch10-methods.tsv') -Value $map -Encoding UTF8
. (Join-Path $PSScriptRoot '_env.ps1')
& (Join-Path $PSScriptRoot 'deobf-rename.ps1') -Map 'run\map-batch10-methods.tsv' -Apply
Write-Host "=== BUILD ==="
& (Join-Path $PSScriptRoot 'build.ps1') 2>&1 | Out-String -Width 200 | Select-Object -Last 10
Write-Host "BUILD_EXIT=$LASTEXITCODE"
