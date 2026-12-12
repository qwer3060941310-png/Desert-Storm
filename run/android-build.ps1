# 一键编译 APP 端 (android/ 模块) —— 覆盖 run\build.ps1 无法触及的那部分源码。
#
# 用法: powershell -File run\android-build.ps1
#
# 为什么单独一个脚本, 而不是并进 run\test.ps1:
#   android 模块由 Gradle + Android Gradle Plugin 构建, 依赖 Android SDK 与联网解析
#   AGP/maven 制品。run\test.ps1 的硬约束是「离线可移植」(见其头部注释), 把本脚本并
#   进去会让门禁在无网/无 SDK 的机器上必然失败。因此这里做成独立的、可选的验证脚本。
#
# 为什么必须单独验证: android/build.gradle 会把 src/ 与 android/src/ 一起编译, 但它用的
# 是 gradle 引入的**现代 libGDX**, 而桌面 run\build.ps1 用的是部署根下的**旧定制 gdx.jar
# (Version.VERSION="1.0.0")**。两者的 InputProcessor 接口不同 (scrolled(int) vs
# scrolled(float,float) + touchCancelled), 所以只在桌面通过并不代表 APP 能编过。
#
# 失败时请先看输出里的 "BUILD FAILED" 与 *.java:行号: 诊断, 再运行 `--info` 取详情。

. (Join-Path $PSScriptRoot '_env.ps1')
$srcRoot = Get-DsfSrcRoot
$marker  = 'ANDROID_BUILD'

function Fail([string]$reason) {
    Write-Host "$marker FAILED - $reason"
    exit 1
}

if (-not (Test-Path (Join-Path $srcRoot 'android'))) {
    Fail 'android/ module not found'
}

# ---- 1. 找一个可用的 Gradle -------------------------------------------------
# 顺序: 本目录可用的 gradle.bat -> 已完整解包的 wrapper 发行版 -> 系统 PATH 上的 gradle。
# 刻意不直接用 .\gradlew.bat: 该 wrapper 的 distributionUrl 指向 gradle-8.12, 若本机没有
# 该版本就会尝试联网下载, 在无网环境下会以超时告终 (实测), 而缓存里往往已有别的可用版本。
function Get-GradleExe {
    $candidates = @()

    $dists = Join-Path $env:USERPROFILE '.gradle\wrapper\dists'
    if (Test-Path $dists) {
        # AGP 8.9.1 需要 Gradle >= 8.11; 收集所有已解包的发行版并按版本号降序, 取第一个可用的。
        $candidates += Get-ChildItem $dists -Directory -ErrorAction SilentlyContinue |
            ForEach-Object {
                $bat = Get-ChildItem $_.FullName -Recurse -Filter 'gradle.bat' -ErrorAction SilentlyContinue |
                    Select-Object -First 1
                if ($bat) { $bat.FullName }
            }
    }

    $onPath = Get-Command gradle -ErrorAction SilentlyContinue
    if ($onPath) { $candidates += $onPath.Source }

    foreach ($c in $candidates) {
        # 从 ...\gradle-8.14\bin\gradle.bat 里取版本号, 过滤掉过低而不兼容 AGP 8.9.1 的
        if ($c -match 'gradle-(\d+)\.(\d+)') {
            $major = [int]$Matches[1]; $minor = [int]$Matches[2]
            if ($major -gt 8 -or ($major -eq 8 -and $minor -ge 11)) { return $c }
        }
    }
    return $null
}

$gradle = Get-GradleExe
if (-not $gradle) {
    Fail 'no usable Gradle >= 8.11 found (AGP 8.9.1 requires it). Install one or run: gradle wrapper --gradle-version 8.14'
}
Write-Host "gradle   = $gradle"

# ---- 2. JDK ----------------------------------------------------------------
# 复用 _env.ps1 的解析顺序 (部署根自带 jdk 优先, 其次 DSF_JAVA_HOME / JAVA_HOME / PATH),
# 与 run\build.ps1 保持一致。由 javac 的位置反推 JAVA_HOME, 因为 Gradle 读的是后者。
$javaHome = $null
$javac = Get-DsfTool 'javac'
if ($javac) {
    # <javaHome>\bin\javac.exe -> <javaHome>
    $javaHome = Split-Path (Split-Path $javac -Parent) -Parent
}
if (-not $javaHome -or -not (Test-Path $javaHome)) { $javaHome = $env:JAVA_HOME }
if (-not $javaHome -or -not (Test-Path $javaHome)) {
    Fail 'no JDK found (set DSF_JAVA_HOME or JAVA_HOME)'
}
$env:JAVA_HOME = $javaHome
Write-Host "JAVA_HOME= $javaHome"

# ---- 3. 编译 ---------------------------------------------------------------
# 只做 compile, 不 assemble: 目标是验证源码与依赖能编过, 不产出 APK, 更快且不需要签名配置。
$log = Join-Path ([System.IO.Path]::GetTempPath()) 'osf-android-build.log'
Push-Location $srcRoot
try {
    & $gradle --no-daemon ':android:compileDebugJavaWithJavac' *> $log
    $exit = $LASTEXITCODE
}
finally {
    Pop-Location
}

if (-not (Test-Path $log)) { Fail 'gradle produced no log' }
# Gradle 诊断是本地化的 (中文 "错误:"), 所以以退出码为准; *.java:行号 只作展示。
$diag = Get-Content $log -Encoding UTF8 | Select-String -Pattern '\.java:\d+:' |
    Select-String -NotMatch 'strictfp' | Select-Object -First 15

if ($exit -ne 0) {
    Write-Host '--- first diagnostics ---'
    $diag | ForEach-Object { Write-Host $_.Line }
    Write-Host "--- full log: $log ---"
    Fail "gradle exit=$exit"
}

Write-Host "$marker PASSED android module compiled"
exit 0
