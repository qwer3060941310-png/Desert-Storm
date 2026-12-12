$ProgressPreference = 'SilentlyContinue'
$ver = '8.12'
$dest = 'C:\gradle'
$zip = "$env:TEMP\gradle-$ver-bin.zip"
$url = "https://services.gradle.org/distributions/gradle-$ver-bin.zip"
Write-Host "downloading $url"
Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -TimeoutSec 900
Write-Host "extracting to $dest"
if (Test-Path "$dest\gradle-$ver") { Remove-Item "$dest\gradle-$ver" -Recurse -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $dest)
Write-Host "OK: $dest\gradle-$ver\bin\gradle.bat"
& "$dest\gradle-$ver\bin\gradle.bat" --version
