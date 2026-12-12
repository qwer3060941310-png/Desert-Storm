# Regression gate (ASCII only).
#
# Chains the checks that must hold after every source change:
#   1. build      - javac exit code 0 and class count does not drop
#   2. events     - ModEventFlowTest (hook forwarding + bus delivery)
#   3. smoke      - game boots, banner present, no exception in stderr
#   4. mod-noop   - game still boots with mod/ disabled (safe fallback)
#
# Exits non-zero when any check fails, so it can be used as a CI gate.
#
# Usage: powershell -File run\test.ps1 [-SkipBuild]
param([switch]$SkipBuild, [switch]$SkipScreen)

# Portable: derive the deploy root from this script's location (run\ -> <src>\run; its parent holds lib/, jdk/, data/).
# Override with the DSF_ROOT environment variable when the layout differs.
. (Join-Path $PSScriptRoot '_env.ps1')
$srcRoot  = Get-DsfSrcRoot
$runDir   = $PSScriptRoot
# The game resolves data/ and mod/ relative to its working directory, so that must be the
# deploy root that actually owns data/ - not merely the parent of the source tree.
$root     = Get-DsfDataRoot
$classes  = Get-DsfClassesDir
$java     = Get-DsfTool 'java'
$disable  = Join-Path $root 'mod\DISABLED'
if (-not $java) { throw 'java not found (set DSF_JAVA_HOME or JAVA_HOME)' }

$script:failures = 0
$script:passed   = 0
$script:skipped  = 0

# Fatal only. Networking errors (match.operationstormfront.com unreachable) are
# expected offline and are NOT treated as failures.
$fatalPattern = 'ExceptionInInitializerError|NoClassDefFoundError|ClassNotFoundException|' +
                'Couldn''t load file|UnsatisfiedLinkError|GL_INVALID|StackOverflowError|GLException'

# For checks that cannot be evaluated in the current environment. Counted separately from
# passes so a skip never looks like a verified success, and never like a failure either.
function Skip($name, $detail) {
    $script:skipped++
    Write-Host "SKIP $name $detail"
}

function Assert($name, $ok, $detail) {
    if ($ok) {
        $script:passed++
        Write-Host "PASS $name $detail"
    } else {
        $script:failures++
        Write-Host "FAIL $name $detail"
    }
}

function Invoke-Game([int]$TimeoutMs, [string]$OutName, [string]$ErrName, [string]$Market = 'NobleMaster') {
    $outLog = Join-Path $runDir $OutName
    $errLog = Join-Path $runDir $ErrName
    if (Test-Path $outLog) { Remove-Item $outLog -Force }
    if (Test-Path $errLog) { Remove-Item $errLog -Force }
    $cp  = "$classes;" + (Get-DsfClasspath)
    # -mNobleMaster: a licensed market. -mReview uses the always-expired trial license; the
    # BootScreen fail-safe (T05) now reports that readably and exits instead of black-screening
    # (see 24_black screen root cause.md).
    $arg = "-cp `"$cp`" com.desertstormfront.desktop.DesktopLauncher -m$Market -debug"
    $proc = Start-Process -FilePath $java -ArgumentList $arg -WorkingDirectory $root `
        -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
    $null = $proc.WaitForExit($TimeoutMs)
    if (-not $proc.HasExited) { $proc.Kill() }
    return @{ Out = $outLog; Err = $errLog }
}

# --- 1. build ---------------------------------------------------------------
if (-not $SkipBuild) {
    & (Join-Path $runDir 'build.ps1') *> $null
    # Assert the compiler status itself. Without this a failed compile went unnoticed, because
    # appbuild\classes still holds the classes of the previous successful build.
    Assert 'build.exitCode' ($LASTEXITCODE -eq 0) "javac exit=$LASTEXITCODE (must be 0)"
}
# --- 1b. class-count check: every source file must have produced its class ------------------
#
# The invariant, derived from the source tree rather than hard-coded:
#
#     (top-level .class files) == (.java files whose own name has no '$')
#
# A top-level class is emitted as <Name>.class in a 1:1 relation with its .java file, so counting
# only non-'$' classes and comparing it against the non-'$' source files yields an EXACT check.
# Current numbers: 419 top-level classes for 419 such sources (421 .java total, the two extra
# being SystemHook$Kernel32.java / SystemHook$User32.java - files whose own name contains '$'
# because they declare a nested type in its own file; they compile to Foo$Bar.class).
#
# Why derived instead of a constant floor: a fixed floor silently loses sensitivity as the tree
# grows (the old '>= 435' would have allowed dozens of classes to vanish unnoticed). Deriving it
# from the sources makes the check self-maintaining: add a file and the requirement rises with it.
#
# What this catches, and what it deliberately does not:
#
#   catches  - a source file that exists but produced no class (the "did not compile fully" case):
#              expected stays at 419 while topClasses drops to 418. Verified: deleting
#              WorldDeterminismTest.class while its .java remained failed this assertion with
#              "topLevel=418 expected=419", a state the old '>= 435' check would have passed
#              (it saw 462 total classes).
#   catches  - classes with no source behind them, i.e. stale output. Verified: dropping a
#              sourceless GameServer.class into appbuild\classes failed it with
#              "topLevel=420 expected=419".
#   ignores  - intentionally adding or removing a source file: both sides move together, so the
#              assertion stays green. That is exactly why the expectation is derived from the
#              sources rather than hard-coded - the check maintains itself as the tree grows and
#              never needs a manual ratchet.
#
# (An earlier draft of this comment claimed the check also catches a deleted source file. It does
# not, and it should not: removing a source is a legitimate refactor. Note the negative test for
# that earlier claim - moving the .java away - would have made expected drop with it and passed.)
#
# Counting only non-'$' classes also keeps the number immune to anonymous/nested-class churn
# (45 of the 464 emitted classes are nested), which says nothing about whether the tree compiled.
#
# History: this was '>= 435' against the raw .class total, measured in an output dir that was
# never cleaned - 12 stale classes inflated it (476 reported vs 464 real, seven of them for
# sources deleted in this refactor). run\build.ps1 now clears *.class before compiling.
#
# Caveat: if a source file ever declares only a package-private class under a different file name,
# its class will not match its file and this assertion will report the mismatch. That has never
# happened here (the 1:1 relation holds for every current file); the message below prints both
# numbers so such a case is obvious rather than mysterious.
$srcFiles = Get-ChildItem -Path (Join-Path $srcRoot 'src') -Recurse -Filter '*.java' -ErrorAction SilentlyContinue
$expectedTop = ($srcFiles | Where-Object { $_.BaseName -notlike '*$*' }).Count
$allClasses = Get-ChildItem -Path $classes -Recurse -Filter '*.class' -ErrorAction SilentlyContinue
$topClasses = ($allClasses | Where-Object { $_.Name -notlike '*$*' }).Count
Assert 'build.topClasses' ($topClasses -eq $expectedTop) "topLevel=$topClasses expected=$expectedTop (sources=$($srcFiles.Count) totalClasses=$($allClasses.Count))"

# --- 2. events --------------------------------------------------------------
$cpEv = "$classes;" + (Get-DsfClasspath)
$evOut = & $java -cp $cpEv com.desertstormfront.mod.ModEventFlowTest 2>&1
$evOk = ($LASTEXITCODE -eq 0) -and ($evOut -match 'EVENT_FLOW PASSED')
Assert 'mod.events' $evOk ("exit=$LASTEXITCODE " + (($evOut | Select-Object -Last 1) -join ''))

# --- 2b. semantic mod keys --------------------------------------------------
# Locks the ModLoader.ALIASES contract: a mod file written with "health"/"speed"/... must build
# the same unit as the legacy single-letter keys. Guards the data format during deobfuscation.
$aliasOut = & $java -cp $cpEv com.desertstormfront.mod.ModFieldAliasTest 2>&1
$aliasOk = ($LASTEXITCODE -eq 0) -and ($aliasOut -match 'FIELD_ALIAS PASSED')
Assert 'mod.fieldAliases' $aliasOk ("exit=$LASTEXITCODE " + (($aliasOut | Select-Object -Last 1) -join ''))

# --- 2b. ordered properties unicode decode (blank-UI / black-screen root cause) ---
# Pins the OrderedProperties \uXXXX decoder fix: lowercase and decimal-digit hex
# digits must decode. The broken CFR version dropped them, collapsing every
# translated value to a control char that String.trim() stripped, emptying the UI.
$opOut = & $java -cp $cpEv com.desertstormfront.mod.ModOrderedPropertiesTest 2>&1
$opOk = ($LASTEXITCODE -eq 0) -and ($opOut -match 'ORDERED_PROPS PASSED')
Assert 'mod.orderedProps' $opOk ("exit=$LASTEXITCODE " + (($opOut | Select-Object -Last 1) -join ''))

# --- 2c-bis. infantry sprite wiring (own sheet, mod override) ------------------
# The INFANTRY frames live on their own sheet: the unit block in graphic_unit.cfg declares
# "infantry.png", which GameScreen binds while drawing the unit (mod ships it under mod/data/,
# built from InfantrySquadElfSequence.png). Frame rectangles must stay 16-aligned (packUv
# divides by 16), inside the 2048x2048 sheet and non-overlapping; an empty or shifted
# rectangle would silently draw the wrong pixels.
# This one resolves mod/data and data relative to the working directory, exactly like the
# game does, so it has to run from the deploy root - not from the source tree.
Push-Location $root
$infOut = & $java -cp $cpEv com.desertstormfront.mod.ModInfantrySpriteTest 2>&1
$infCode = $LASTEXITCODE
Pop-Location
$infOk = ($infCode -eq 0) -and ($infOut -match 'INFANTRY_SPRITE PASSED')
Assert 'mod.infantrySprite' $infOk ("exit=$infCode " + (($infOut | Select-Object -Last 1) -join ''))

# --- 2c-ter. infantry combat (attack anything / capture enemy base / facing) ---
# The damage matrix used to fill in only [base station][infantry], so canAttackUnit
# rejected every other target and the infantry could only ever shoot at a base; the
# capture branch only accepted neutral structures; and the move loop skipped the turn
# block entirely once the remaining distance fell below one step. This drives a real
# (headless) match: attack an enemy unit, capture an enemy-owned base, and check that
# a moving unit faces its move direction.
$icOut = & $java -cp $cpEv com.desertstormfront.mod.ModInfantryCombatTest 2>&1
$icCode = $LASTEXITCODE
$icOk = ($icCode -eq 0) -and ($icOut -match 'INFANTRY_COMBAT PASSED')
Assert 'mod.infantryCombat' $icOk ("exit=$icCode " + (($icOut | Select-Object -Last 1) -join ''))

# --- 2d. gameplay events in a real (headless) match ---------------------------
# ModEventFlowTest only proves the plumbing; this drives an actual World for 5000 steps and
# asserts that the events really fire, in order (attack before the kill it causes).
$probeOut = & $java -cp $cpEv com.desertstormfront.mod.ModGameplayProbeTest 2>&1
$probeOk = ($LASTEXITCODE -eq 0) -and ($probeOut -match 'GAMEPLAY_PROBE PASSED')
Assert 'mod.gameplayEvents' $probeOk ("exit=$LASTEXITCODE " + (($probeOut | Select-Object -Last 1) -join ''))

# --- 2d+. base egress (docked units can leave the base) --------------------------
# Guards the WorldSimulator dock-and-emerge fix: a unit produced/loaded inside a base
# building (position.getUnit() != null) must be orderable to leave - both a manual
# move order and the building's auto rally point must actually make it emerge and
# reach the destination. Without the fix, moveUnitTo is accepted but the unit never
# leaves the base (f11 stays 0 for docked units).
$egrOut = & $java -cp $cpEv com.desertstormfront.mod.ModBaseEgressTest 2>&1
$egrOk = ($LASTEXITCODE -eq 0) -and ($egrOut -match 'BASE_EGRESS PASSED')
Assert 'mod.baseEgress' $egrOk ("exit=$LASTEXITCODE " + (($egrOut | Select-Object -Last 1) -join ''))

# --- 2e. core-logic unit tests (dependency-free, head-less) ------------------
# Pure logic that the whole simulation rests on. Each test is a standalone main that
# prints a "<MARKER> PASSED" line and exits non-zero on failure (see src\com\desertstormfront\test).
# No test-framework jar is used: the build stays offline/portable (see Assert.java).

# Multiplayer wire protocol: opcode/state constants must match the dedicated server
# (D:\desertstormfront\game-server ...\osf\server\Wire.java) value for value, and the
# action-owner parser must decode the playerId out of real encoder output. A silent
# mismatch here would still compile and still connect, then fail deep in the handshake.
$wireOut = & $java -cp $cpEv com.desertstormfront.test.WireProtocolTest 2>&1
Assert 'unit.wireProtocol' (($LASTEXITCODE -eq 0) -and ($wireOut -match 'WIRE PASSED')) ("exit=$LASTEXITCODE " + (($wireOut | Select-Object -Last 1) -join ''))

# Client session state machines: LobbyState must only mirror the server's SYNC (never
# self-promote WAITING to PLAYING), LatencyMonitor needs 3 silent ticks before declaring
# loss, and ReconnectController must honour the grace window then abandon irreversibly.
$sessOut = & $java -cp $cpEv com.desertstormfront.test.ClientSessionTest 2>&1
Assert 'unit.clientSession' (($LASTEXITCODE -eq 0) -and ($sessOut -match 'SESSION PASSED')) ("exit=$LASTEXITCODE " + (($sessOut | Select-Object -Last 1) -join ''))

# Address selection (the one PC/Android network difference): same-LAN must prefer the
# internal address, cross-LAN must use the external one, and missing addresses must
# degrade gracefully instead of throwing on the render thread.
$locOut = & $java -cp $cpEv com.desertstormfront.test.ServerLocatorTest 2>&1
Assert 'unit.serverLocator' (($LASTEXITCODE -eq 0) -and ($locOut -match 'LOCATOR PASSED')) ("exit=$LASTEXITCODE " + (($locOut | Select-Object -Last 1) -join ''))

# World generation determinism: the seed must be handed to World.create(...). Setting it
# afterwards is a no-op for terrain (create bakes terrain with its own random), which made
# the mod.baseEgress gate fail ~1 run in 6 and silently broke LocalServerWorld's declared
# SEED. This pins the create(..., seed) overload: same seed -> identical terrain, and a
# different seed -> a different map (so a hard-coded constant seed cannot pass).
$seedOut = & $java -cp $cpEv com.desertstormfront.test.WorldDeterminismTest 2>&1
Assert 'unit.worldDeterminism' (($LASTEXITCODE -eq 0) -and ($seedOut -match 'WORLDSEED PASSED')) ("exit=$LASTEXITCODE " + (($seedOut | Select-Object -Last 1) -join ''))

# Login gate: the whole cloud path hangs off it, and everything about it is a convention rather
# than something the compiler checks - field names, the {code:-1,error} envelope, the success
# criterion (HTTP 2xx AND code!=0), and the osf_session.json key names that let the official
# launcher and this client share one session file. A wrong field name still compiles, still
# connects, and only shows up as a confusing "wrong password" at the login screen.
$authOut = & $java -cp $cpEv com.desertstormfront.test.AuthFlowTest 2>&1
Assert 'unit.authFlow' (($LASTEXITCODE -eq 0) -and ($authOut -match 'AUTH PASSED')) ("exit=$LASTEXITCODE " + (($authOut | Select-Object -Last 1) -join ''))

# Chat HUD logic: the widget layer needs fonts and GL so it cannot run head-less, but everything
# that is easy to get subtly wrong lives in ChatLog / ChatHudState / TypingTracker - unread
# accounting must key off the monotonic revision (message COUNT can fall when the retention window
# trims, which would make a new message look like no change), unread may only accumulate while
# collapsed, drag must be clamped so the panel cannot be thrown off-screen with no way back, and
# the "who is typing" set must bump its revision only on a REAL change (the 2s uplink re-report is
# a timestamp refresh, not a change; timeouts and re-appearances are changes).
$chatOut = & $java -cp $cpEv com.desertstormfront.test.ChatHudTest 2>&1
Assert 'unit.chatHud' (($LASTEXITCODE -eq 0) -and ($chatOut -match 'CHATHUD PASSED')) ("exit=$LASTEXITCODE " + (($chatOut | Select-Object -Last 1) -join ''))

# Control-plane contracts: entry token (must stay byte-compatible with the server's
# Roster.authenticate), BackendClient signing/degradation against a local mock, and the
# ADMIN wire format. A one-bit drift in any of these still compiles and still connects,
# and only fails at real auth/kick time.
$ctlOut = & $java -cp $cpEv com.desertstormfront.test.ControlPlaneTest 2>&1
Assert 'unit.controlPlane' (($LASTEXITCODE -eq 0) -and ($ctlOut -match 'CONTROL PASSED')) ("exit=$LASTEXITCODE " + (($ctlOut | Select-Object -Last 1) -join ''))

$mhOut = & $java -cp $cpEv com.desertstormfront.test.MathHelperTest 2>&1
Assert 'unit.mathhelper' (($LASTEXITCODE -eq 0) -and ($mhOut -match 'MATHHELPER PASSED')) ("exit=$LASTEXITCODE " + (($mhOut | Select-Object -Last 1) -join ''))

$v2Out = & $java -cp $cpEv com.desertstormfront.test.Vec2Test 2>&1
Assert 'unit.vec2' (($LASTEXITCODE -eq 0) -and ($v2Out -match 'VEC2 PASSED')) ("exit=$LASTEXITCODE " + (($v2Out | Select-Object -Last 1) -join ''))

$v3Out = & $java -cp $cpEv com.desertstormfront.test.Vec3Test 2>&1
Assert 'unit.vec3' (($LASTEXITCODE -eq 0) -and ($v3Out -match 'VEC3 PASSED')) ("exit=$LASTEXITCODE " + (($v3Out | Select-Object -Last 1) -join ''))

# MatchCodec robustness: round-trip + malformed/unsupported-version input (T04).
$mcOut = & $java -cp $cpEv com.desertstormfront.test.MatchCodecTest 2>&1
Assert 'unit.matchcodec' (($LASTEXITCODE -eq 0) -and ($mcOut -match 'MATCHCODEC PASSED')) ("exit=$LASTEXITCODE " + (($mcOut | Select-Object -Last 1) -join ''))

# WorldSerializer round-trip + truncated save (T03/T04).
$wsOut = & $java -cp $cpEv com.desertstormfront.test.WorldSerializerRoundTripTest 2>&1
Assert 'unit.worldserializer' (($LASTEXITCODE -eq 0) -and ($wsOut -match 'WORLDSERIALIZER PASSED')) ("exit=$LASTEXITCODE " + (($wsOut | Select-Object -Last 1) -join ''))

# --- 2c. comment coverage ----------------------------------------------------
# P3 ratchet: the floor is raised as documentation grows, so coverage can never silently
# regress below what a batch already achieved (see 26, P3). Raised 4.0 -> 4.8 (T03) -> 4.9 (T04) -> 5.0 (T12) -> 5.1 (T07).
$caOut = & (Join-Path $runDir 'comment-audit.ps1') -Floor 5.1 | Out-String
$caPct = ''
if ($caOut -match 'pct=([0-9]+(?:\.[0-9]+)?)') { $caPct = $Matches[1] }
Assert 'docs.comments' ($LASTEXITCODE -eq 0) "comment coverage=$caPct% (floor 5.1%)"

# --- 2f. script bootstrap consistency ---------------------------------------
# Every script that needs the deploy root (JDK, libs, build output, data) must dot-source _env.ps1.
# Hand-rolling "parent of the source root" resolves to D:\ under the junction layout
# (D:\desertstormfront\源代码 -> D:\源代码); four scripts were already broken that way
# (deobf-map-skeleton, show-log, thread-dump, render-probe) and one of them is a gate itself.
# This assertion stops the next one from shipping unnoticed.
$bootScripts = Get-ChildItem -Path $runDir -Filter '*.ps1' | Where-Object { $_.Name -ne '_env.ps1' }
$noBootstrap = $bootScripts | Where-Object { -not (Select-String -Path $_.FullName -Pattern '_env\.ps1' -Quiet) }
$missingNames = ($noBootstrap | ForEach-Object { $_.Name }) -join ','
Assert 'scripts.envBootstrap' ($noBootstrap.Count -eq 0) "bootstrap ok $($bootScripts.Count - $noBootstrap.Count)/$($bootScripts.Count); missing=[$missingNames]"

# --- 3. smoke ---------------------------------------------------------------
$r = Invoke-Game 20000 'test-out.log' 'test-err.log'
# Cast to string: Get-Content -Raw returns $null for an empty file, and
# '$null -notmatch x' evaluates to $null (falsy) instead of $false.
$out = if (Test-Path $r.Out) { [string](Get-Content $r.Out -Raw) } else { '' }
$err = if (Test-Path $r.Err) { [string](Get-Content $r.Err -Raw) } else { '' }
Assert 'smoke.banner' ($out -match 'OSF: Desert Stormfront') 'version banner present'
Assert 'smoke.noFatal' ($err -notmatch $fatalPattern) 'no fatal exception in stderr'
Assert 'smoke.modOverride' ($out -match '\[ModLoader\]|\[GameFile\] mod override') 'mod pipeline active'

# --- 4. mod disabled (no-op safety) ----------------------------------------
New-Item -ItemType File -Force -Path $disable | Out-Null
try {
    $r2 = Invoke-Game 20000 'test-nomod-out.log' 'test-nomod-err.log'
    $out2 = if (Test-Path $r2.Out) { [string](Get-Content $r2.Out -Raw) } else { '' }
    $err2 = if (Test-Path $r2.Err) { [string](Get-Content $r2.Err -Raw) } else { '' }
    Assert 'mod.disabled.boots' ($out2 -match 'OSF: Desert Stormfront') 'boots without mod/'
    Assert 'mod.disabled.noFatal' ($err2 -notmatch $fatalPattern) 'no fatal exception in stderr'
} finally {
    if (Test-Path $disable) { Remove-Item $disable -Force }
}

# --- 4b. invalid license fails safe (readable error, no black-screen hang) ----
# -mReview builds an ExpiringLicense from the 2016 build date with a 90-day window, so it is
# expired: the boot screen must report that readably and exit, instead of returning null and
# hanging on a black frame forever (see 24_black screen root cause.md). T05 fail-safe.
$rev = Invoke-Game 15000 'test-review-out.log' 'test-review-err.log' 'Review'
$revOut = if (Test-Path $rev.Out) { [string](Get-Content $rev.Out -Raw) } else { '' }
Assert 'boot.invalidLicense' ($revOut -match 'License is invalid or expired') 'expired license reported readably (no black-screen hang)'

# --- 5. screen actually painted (guards the black-screen regression) --------
if (-not $SkipScreen) {
    $sc = & (Join-Path $runDir 'screen-check.ps1') -WaitMs 9000 | Out-String
    if ($sc -match 'RESULT_CENTER=SKIP') {
        # Display off / session locked: the screenshot is entirely black, so the game window
        # cannot be observed either way. Skipped rather than passed - an unobservable check is
        # not evidence, and calling it a pass would let a real black-screen regression hide
        # behind a sleeping monitor.
        Skip 'screen.painted' 'display off or session locked (entire screen black) - not observable'
    } else {
        $lum = -1.0
        if ($sc -match 'RESULT_CENTER=([0-9]+(?:\.[0-9]+)?)') {
            $lum = [double]::Parse($Matches[1], [System.Globalization.CultureInfo]::InvariantCulture)
        }
        Assert 'screen.painted' ($lum -gt 5.0) "center luminance=$lum (black screen if ~0)"
    }
}

# Known non-fatal issue: randomly generated/selected tutorial worlds can contain a
# unit configuration whose host cannot host (MapDefinition.a). The game catches it
# and keeps running, so it is reported as a warning, not a failure.
$worldErrors = ([regex]::Matches($out + $out2, 'Error loading world')).Count
if ($worldErrors -gt 0) {
    Write-Host "WARN world.load.errors=$worldErrors (non-fatal: caught, game continues)"
}

Write-Host "TEST_DONE passed=$($script:passed) failed=$($script:failures) skipped=$($script:skipped)"
if ($script:failures -gt 0) { exit 1 }
