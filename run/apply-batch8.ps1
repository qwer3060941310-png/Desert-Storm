$map=@"
# Batch 8 fields (F) - deep code-explorer evidence: NodeStatus enum, ScoreDialog/ShaderProgram/SingleUnitPanel/SystemHook/MapDefinition/AIContext.budget.
com.desertstormfront.ai.behavior.NodeStatus`tF`ta`tLcom/desertstormfront/ai/behavior/NodeStatus;`tSUCCESS
com.desertstormfront.ai.behavior.NodeStatus`tF`tb`tLcom/desertstormfront/ai/behavior/NodeStatus;`tFAILURE
com.desertstormfront.ui.hud.ScoreDialog`tF`tm`tLcom/desertstormfront/ui/Image;`tunitsRatingImage
com.desertstormfront.ui.hud.ScoreDialog`tF`tn`tLcom/desertstormfront/ui/Image;`tdamageRatingImage
com.desertstormfront.ui.hud.ScoreDialog`tF`to`tLcom/desertstormfront/ui/Image;`tbasesRatingImage
com.desertstormfront.ui.ShaderProgram`tF`ta`tI`tvertexShaderId
com.desertstormfront.ui.ShaderProgram`tF`tb`tI`tfragmentShaderId
com.desertstormfront.ui.ShaderProgram`tF`tc`tI`tprogramId
com.desertstormfront.ui.hud.SingleUnitPanel`tF`tl`tJ`tvisibleSince
com.desertstormfront.desktop.SystemHook`tF`tb`tLcom/desertstormfront/desktop/SystemHook`$User32;`tuser32
com.desertstormfront.map.MapDefinition`tF`ta`tLjava/util/Map;`trulesets
com.desertstormfront.ai.intent.AIContext`tF`tn`tI`tbudget
com.desertstormfront.game.player.Player`tF`tc`tJ`t
com.desertstormfront.game.player.Player`tF`tn`tI`t
com.desertstormfront.ui.hud.GuiAssets`tF`to`tLcom/desertstormfront/ui/CheckboxStyle;`t
com.desertstormfront.desktop.SystemHook`tF`tc`tZ`t
com.desertstormfront.game.model.UnitType`tF`tp`tZ`t
com.desertstormfront.ai.intent.AIContext`tF`td`tLcom/desertstormfront/game/model/UnitList;`t
com.desertstormfront.ai.intent.AIContext`tF`tl`tLcom/desertstormfront/game/model/UnitList;`t
"@
Set-Content -Path (Join-Path $PSScriptRoot 'map-batch8-fields.tsv') -Value $map -Encoding UTF8
. (Join-Path $PSScriptRoot '_env.ps1')
& (Join-Path $PSScriptRoot 'deobf-rename.ps1') -Map 'run\map-batch8-fields.tsv' -Apply
Write-Host "=== BUILD ==="
& (Join-Path $PSScriptRoot 'build.ps1') 2>&1 | Out-String -Width 200 | Select-Object -Last 10
Write-Host "BUILD_EXIT=$LASTEXITCODE"
