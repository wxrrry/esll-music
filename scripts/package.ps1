param([ValidateSet("debug","release")]$Profile="release",[string]$Compiler="ISCC.exe")
$ErrorActionPreference="Stop"
Set-Location "$PSScriptRoot/.."
$version=(Get-Content package.json -Raw|ConvertFrom-Json).version
$out=(New-Item artifacts -ItemType Directory -Force).FullName
$stage=(New-Item (Join-Path $out ("stage-"+[guid]::NewGuid())) -ItemType Directory).FullName
Copy-Item web,drizzle -Destination $stage -Recurse
Copy-Item catalog.mjs,presence.mjs,friends.mjs,esll-id.mjs,social.mjs,local.mjs,db.mjs,update.mjs,offline.mjs,party.mjs,ytstream.mjs,package.json,README.md,DISCORD.md,DISCORD-LOCAL-HOST.md,start.cmd,"desktop/target/$Profile/esll-music.exe" -Destination $stage
$loader="desktop/target/$Profile/WebView2Loader.dll"
if(Test-Path $loader){Copy-Item $loader $stage}
$yt="https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12"
Invoke-WebRequest -MaximumRetryCount 3 -RetryIntervalSec 4 "$yt/yt-dlp.exe" -OutFile "$stage/yt-dlp.exe" -UseBasicParsing
Invoke-WebRequest -MaximumRetryCount 3 -RetryIntervalSec 4 "$yt/SHA2-256SUMS" -OutFile "$out/yt-checksums.txt" -UseBasicParsing
$hash=(Get-FileHash "$stage/yt-dlp.exe" -Algorithm SHA256).Hash
if(!(Select-String -Path "$out/yt-checksums.txt" -Pattern "^$hash\s+\*?yt-dlp\.exe$" -Quiet)){throw "yt-dlp integrity check failed"}
Copy-Item (Get-Command node.exe).Source "$stage/node.exe"
$nodeVersion=node -p "process.version"
Invoke-WebRequest -MaximumRetryCount 3 -RetryIntervalSec 4 "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile "$stage/NODE_LICENSE.txt"
if(Get-ChildItem $stage -Recurse -Force -Include private-data,*.sqlite*,.env*){throw "Private files found"}

$core=Join-Path $out "engine"
New-Item $core -ItemType Directory -Force | Out-Null
& $Compiler "/DAppVer=$version" "/DStage=$stage" "/O$core" "/Fsetup-core" installer/setup.iss
if($LASTEXITCODE){throw "Installer engine build failed"}
& ./installer/build.ps1 -Payload "$core/setup-core.exe" -Output "$out/esll-music-$version-Setup.exe"
tar.exe -acf "$out/esll-windows.zip" -C $stage .
if($LASTEXITCODE){throw "Archive failed"}
Get-FileHash "$out/esll-music-$version-Setup.exe","$out/esll-windows.zip" | ForEach-Object {"$($_.Hash)  $(Split-Path $_.Path -Leaf)"} | Set-Content "$out/SHA256SUMS.txt" -Encoding ascii
