param([ValidateSet("debug","release")]$Profile="release",[string]$Compiler="ISCC.exe")
$ErrorActionPreference="Stop"
Set-Location "$PSScriptRoot/.."
$version=(Get-Content package.json -Raw|ConvertFrom-Json).version
if(Test-Path .package){throw "Staging directory .package already exists. Move it before building again."}
$stage=(New-Item .package -ItemType Directory).FullName
$out=(New-Item artifacts -ItemType Directory -Force).FullName
Copy-Item web,drizzle -Destination $stage -Recurse
Copy-Item catalog.mjs,presence.mjs,social.mjs,local.mjs,db.mjs,package.json,README.md,start.cmd,"desktop/target/$Profile/esll-music.exe" -Destination $stage
$loader="desktop/target/$Profile/WebView2Loader.dll"
if(Test-Path $loader){Copy-Item $loader $stage}
Copy-Item (Get-Command node.exe).Source "$stage/node.exe"
$nodeVersion=node -p "process.version"
Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile "$stage/NODE_LICENSE.txt"
if(Get-ChildItem $stage -Recurse -Force -Include private-data,*.sqlite*,.env*){throw "Private files found"}
Add-Type -AssemblyName System.Drawing
foreach($w in 328,110){
 $h=if($w -eq 328){628}else{110}
 $file=if($w -eq 328){"banner"}else{"mark"}
 $bmp=[Drawing.Bitmap]::new($w,$h)
 $g=[Drawing.Graphics]::FromImage($bmp)
 $g.Clear([Drawing.Color]::FromArgb(13,10,14))
 $g.SmoothingMode="AntiAlias"
 $g.TextRenderingHint="AntiAliasGridFit"
 $brush=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(255,45,71))
 if($w -eq 328){
  $font=[Drawing.Font]::new("Segoe UI",47,1,2)
  $g.DrawString("esll",$font,[Drawing.Brushes]::White,25,48)
  $g.DrawString("//",$font,$brush,99,48)
  $g.DrawString("music",$font,[Drawing.Brushes]::White,137,48)
  $g.DrawString("WINDOWS    /    $version",[Drawing.Font]::new("Segoe UI",17,1,2),[Drawing.Brushes]::Silver,32,556)
 }
 for($x=0;$x -lt $w;$x+=6){
  $height=$h*(0.05+0.21*[Math]::Pow([Math]::Sin($x/62),2))
  for($j=0;$j -le 28;$j++){
   $y=$h*.54+$height*[Math]::Sin($x/50+$j*.09)
   $g.FillEllipse($brush,[single]$x,[single]$y,3,3)
  }
 }
 $bmp.Save("$out/$file.bmp",[Drawing.Imaging.ImageFormat]::Bmp)
 $g.Dispose()
 $bmp.Dispose()
}
& $Compiler "/DAppVer=$version" "/O$out" "/Fesll-music-$version-Setup" installer/setup.iss
if($LASTEXITCODE){throw "Installer build failed"}
tar.exe -acf "$out/esll-windows.zip" -C $stage .
if($LASTEXITCODE){throw "Archive failed"}
Get-FileHash "$out/esll-music-$version-Setup.exe","$out/esll-windows.zip" | ForEach-Object {"$($_.Hash)  $(Split-Path $_.Path -Leaf)"} | Set-Content "$out/SHA256SUMS.txt" -Encoding ascii
