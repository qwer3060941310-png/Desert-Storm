$ProgressPreference = 'SilentlyContinue'
$jar = Get-ChildItem -Path "$env:USERPROFILE\.gradle\caches" -Recurse -Filter 'gdx-1.14.2.jar' | Select-Object -First 1
Write-Host ("jar = " + $jar.FullName)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zf = [System.IO.Compression.ZipFile]::OpenRead($jar.FullName)
$zf.Entries | Where-Object { $_.FullName -match 'ApplicationType' } | ForEach-Object { $_.FullName }
$zf.Dispose()
