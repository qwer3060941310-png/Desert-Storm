$rows = @(
  # SquadPanel (12)
  @('com.desertstormfront.ui.hud.SquadPanel','F','h','[Ljava/lang/String;','actionLabels'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','i','[com/desertstormfront/ui/TextureRegion;','actionButtonTextures'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','j','I','slotCount'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','k','Ljava/lang/String;','title'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','l','Ljava/util/List;','actionButtons'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','m','[com/desertstormfront/game/model/UnitType;','slotUnitTypes'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','n','[I','slotCounts'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','o','Ljava/util/List;','slotBackgrounds'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','p','Ljava/util/List;','slotIcons'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','q','Ljava/util/List;','slotCountLabels'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','r','Ljava/util/List;','slotPlaceholders'),
  @('com.desertstormfront.ui.hud.SquadPanel','F','s','J','lastVisibleTime'),
  # CarrierUnitPanel (6)
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','k','Ljava/util/List;','buttons'),
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','l','Ljava/util/List;','slotIcons'),
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','m','Ljava/util/List;','slotHealthBars'),
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','n','Ljava/util/List;','emptySlotIndicators'),
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','o','Ljava/util/List;','lockedSlotIndicators'),
  @('com.desertstormfront.ui.hud.CarrierUnitPanel','F','p','J','lastVisibleTime'),
  # BuildingPanel (6)
  @('com.desertstormfront.ui.hud.BuildingPanel','F','k','Ljava/util/List;','buttons'),
  @('com.desertstormfront.ui.hud.BuildingPanel','F','l','Ljava/util/List;','icons'),
  @('com.desertstormfront.ui.hud.BuildingPanel','F','m','Ljava/util/List;','productionLabels'),
  @('com.desertstormfront.ui.hud.BuildingPanel','F','n','Ljava/util/List;','slotHealthBars'),
  @('com.desertstormfront.ui.hud.BuildingPanel','F','o','Ljava/util/List;','emptySlotIndicators'),
  @('com.desertstormfront.ui.hud.BuildingPanel','F','p','Ljava/util/List;','lockedSlotIndicators'),
  # UnitPanelBase (5)
  @('com.desertstormfront.ui.hud.UnitPanelBase','F','h','[Ljava/lang/String;','commandLabels'),
  @('com.desertstormfront.ui.hud.UnitPanelBase','F','i','[com/desertstormfront/ui/TextureRegion;','commandButtonTextures'),
  @('com.desertstormfront.ui.hud.UnitPanelBase','F','j','I','commandCount'),
  @('com.desertstormfront.ui.hud.UnitPanelBase','F','k','Lcom/desertstormfront/game/model/UnitType;','currentUnitType'),
  @('com.desertstormfront.ui.hud.UnitPanelBase','F','l','Lcom/desertstormfront/ui/Image;','headerIcon'),
  # MusicPlaylist (6)
  @('com.desertstormfront.audio.MusicPlaylist','F','a','F','masterVolume'),
  @('com.desertstormfront.audio.MusicPlaylist','F','b','Ljava/util/List;','tracks'),
  @('com.desertstormfront.audio.MusicPlaylist','F','c','Z','paused'),
  @('com.desertstormfront.audio.MusicPlaylist','F','d','I','currentTrackIndex'),
  @('com.desertstormfront.audio.MusicPlaylist','F','e','Lcom/badlogic/gdx/audio/Music;','currentMusic'),
  @('com.desertstormfront.audio.MusicPlaylist','F','f','F','appliedVolume'),
  # SystemHook (5, c left blank = dead field)
  @('com.desertstormfront.desktop.SystemHook','F','a','Z','user32Loaded'),
  @('com.desertstormfront.desktop.SystemHook','F','b','Lcom/desertstormfront/desktop/SystemHook$User32;','user32'),
  @('com.desertstormfront.desktop.SystemHook','F','c','Z',''),
  @('com.desertstormfront.desktop.SystemHook','F','d','Z','windowsVersionDetected'),
  @('com.desertstormfront.desktop.SystemHook','F','e','Z','windows8OrLater'),
  # AmmoType (7)
  @('com.desertstormfront.game.model.AmmoType','F','f','I','maxSubProjectileCount'),
  @('com.desertstormfront.game.model.AmmoType','F','g','Ljava/lang/String;','displayName'),
  @('com.desertstormfront.game.model.AmmoType','F','h','Ljava/lang/String;','key'),
  @('com.desertstormfront.game.model.AmmoType','F','i','F','speed'),
  @('com.desertstormfront.game.model.AmmoType','F','j','F','turnRate'),
  @('com.desertstormfront.game.model.AmmoType','F','k','I','subProjectileCount'),
  @('com.desertstormfront.game.model.AmmoType','F','l','F','animationDuration'),
  # IntentGroup (7)
  @('com.desertstormfront.ai.intent.IntentGroup','F','a','[com/desertstormfront/game/model/Domain;','domainPriority'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','b','Lcom/desertstormfront/ai/intent/UnitRequestList;','requests'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','c','Lcom/desertstormfront/game/model/UnitList;','units'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','d','Z','hasMoveOrder'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','e','Lcom/desertstormfront/ai/intent/IntentGroupMode;','mode'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','f','Lcom/desertstormfront/world/UnitPosition;','targetPosition'),
  @('com.desertstormfront.ai.intent.IntentGroup','F','g','Z','hasTarget'),
  # Unit (5)
  @('com.desertstormfront.game.model.Unit','F','l','F','moveProgress'),
  @('com.desertstormfront.game.model.Unit','F','q','I','killCount'),
  @('com.desertstormfront.game.model.Unit','F','r','I','rank'),
  @('com.desertstormfront.game.model.Unit','F','t','Z','hostedAuto'),
  @('com.desertstormfront.game.model.Unit','F','w','I','rallySpreadIndex'),
  # RoadMask (16 enum constants: 4-bit orthogonal connection mask, bit0=S,bit1=W,bit2=N,bit3=E)
  @('com.desertstormfront.world.RoadMask','F','a','Lcom/desertstormfront/world/RoadMask;','none'),
  @('com.desertstormfront.world.RoadMask','F','b','Lcom/desertstormfront/world/RoadMask;','south'),
  @('com.desertstormfront.world.RoadMask','F','c','Lcom/desertstormfront/world/RoadMask;','west'),
  @('com.desertstormfront.world.RoadMask','F','d','Lcom/desertstormfront/world/RoadMask;','southWest'),
  @('com.desertstormfront.world.RoadMask','F','e','Lcom/desertstormfront/world/RoadMask;','north'),
  @('com.desertstormfront.world.RoadMask','F','f','Lcom/desertstormfront/world/RoadMask;','northSouth'),
  @('com.desertstormfront.world.RoadMask','F','g','Lcom/desertstormfront/world/RoadMask;','northWest'),
  @('com.desertstormfront.world.RoadMask','F','h','Lcom/desertstormfront/world/RoadMask;','northSouthWest'),
  @('com.desertstormfront.world.RoadMask','F','i','Lcom/desertstormfront/world/RoadMask;','east'),
  @('com.desertstormfront.world.RoadMask','F','j','Lcom/desertstormfront/world/RoadMask;','eastSouth'),
  @('com.desertstormfront.world.RoadMask','F','k','Lcom/desertstormfront/world/RoadMask;','eastWest'),
  @('com.desertstormfront.world.RoadMask','F','l','Lcom/desertstormfront/world/RoadMask;','eastSouthWest'),
  @('com.desertstormfront.world.RoadMask','F','m','Lcom/desertstormfront/world/RoadMask;','eastNorth'),
  @('com.desertstormfront.world.RoadMask','F','n','Lcom/desertstormfront/world/RoadMask;','eastNorthSouth'),
  @('com.desertstormfront.world.RoadMask','F','o','Lcom/desertstormfront/world/RoadMask;','eastNorthWest'),
  @('com.desertstormfront.world.RoadMask','F','p','Lcom/desertstormfront/world/RoadMask;','eastNorthSouthWest')
)
$lines = $rows | ForEach-Object { $_ -join [char]9 }
$tsv = $lines -join [Environment]::NewLine
Set-Content -Path (Join-Path $PSScriptRoot 'map-batch2-fields.tsv') -Value $tsv -Encoding UTF8
. (Join-Path $PSScriptRoot '_env.ps1')
& (Join-Path $PSScriptRoot 'deobf-rename.ps1') -Map 'run\map-batch2-fields.tsv' -Apply
Write-Host "=== BUILD ==="
& (Join-Path $PSScriptRoot 'build.ps1') 2>&1 | Out-String -Width 200 | Select-Object -Last 12
Write-Host "BUILD_EXIT=$LASTEXITCODE"
