param([ValidateSet("debug","release")]$Profile="release",[string]$Compiler="ISCC.exe")
$ErrorActionPreference="Stop"
Set-Location "$PSScriptRoot/.."
$version=(Get-Content package.json -Raw|ConvertFrom-Json).version
if(Test-Path .package){throw "Staging directory .package already exists. Move it before building again."}
$stage=(New-Item .package -ItemType Directory).FullName
$out=(New-Item artifacts -ItemType Directory -Force).FullName
Copy-Item web,drizzle -Destination $stage -Recurse
Copy-Item catalog.mjs,presence.mjs,social.mjs,local.mjs,db.mjs,update.mjs,offline.mjs,party.mjs,ytstream.mjs,package.json,README.md,start.cmd,"desktop/target/$Profile/esll-music.exe" -Destination $stage
$loader="desktop/target/$Profile/WebView2Loader.dll"
if(Test-Path $loader){Copy-Item $loader $stage}
try{
 Invoke-WebRequest "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile "$stage/yt-dlp.exe" -UseBasicParsing
}catch{Write-Warning "yt-dlp.exe download skipped: $_"}
Copy-Item (Get-Command node.exe).Source "$stage/node.exe"
$nodeVersion=node -p "process.version"
Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile "$stage/NODE_LICENSE.txt"
if(Get-ChildItem $stage -Recurse -Force -Include private-data,*.sqlite*,.env*){throw "Private files found"}

Add-Type -AssemblyName System.Drawing
function Draw-Slashes($g,[float]$cx,[float]$cy,[float]$h,[float]$thick,[Drawing.Color]$color){
 $pen=[Drawing.Pen]::new($color,$thick)
 $pen.StartCap="Round"
 $pen.EndCap="Round"
 $dx=$h*0.18
 $gap=$h*0.26
 $g.DrawLine($pen,$cx-$gap*0.5+$dx,$cy-$h*0.5,$cx-$gap*0.5-$dx,$cy+$h*0.5)
 $g.DrawLine($pen,$cx+$gap*0.5+$dx,$cy-$h*0.5,$cx+$gap*0.5-$dx,$cy+$h*0.5)
 $pen.Dispose()
}

# Stylized dark banner (328x628)
$bw=328;$bh=628
$banner=[Drawing.Bitmap]::new($bw,$bh,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g=[Drawing.Graphics]::FromImage($banner)
$g.SmoothingMode="AntiAlias"
$g.TextRenderingHint="ClearTypeGridFit"
$bgBrush=[Drawing.Drawing2D.LinearGradientBrush]::new(
 [Drawing.Point]::new(0,0),
 [Drawing.Point]::new($bw,$bh),
 [Drawing.Color]::FromArgb(16,12,20),
 [Drawing.Color]::FromArgb(7,7,10)
)
$g.FillRectangle($bgBrush,0,0,$bw,$bh)
$bgBrush.Dispose()

# Soft crimson radial glow in center
$gp=[Drawing.Drawing2D.GraphicsPath]::new()
$gp.AddEllipse(-60,150,448,340)
$pgb=[Drawing.Drawing2D.PathGradientBrush]::new($gp)
$pgb.CenterColor=[Drawing.Color]::FromArgb(95,255,48,74)
$pgb.SurroundColors=@([Drawing.Color]::FromArgb(0,255,48,74))
$g.FillPath($pgb,$gp)
$pgb.Dispose();$gp.Dispose()

# Dot-matrix halftone wave matching the app hero
for($row=0;$row -lt 34;$row++){
 $v=($row+0.5)/34.0
 for($col=0;$col -lt 26;$col++){
  $u=($col+0.5)/26.0
  $dy=($v-0.52)/0.28
  $env=[Math]::Max(0.0,1.0-$dy*$dy)
  if($env -le 0.02){continue}
  $wave=0.5+0.5*[Math]::Sin($u*8.5+[Math]::Cos($v*6.0)*1.3)
  $ring=0.5+0.5*[Math]::Cos($u*12.0+$v*9.0)
  $energy=$env*(0.22+0.50*$wave+0.28*$ring)
  if($energy -lt 0.10){continue}
  $r=[single]([Math]::Min(1.0,$energy)*4.8)
  $alpha=[int]([Math]::Min(245,35+$energy*215))
  $b=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb($alpha,255,54,78))
  $px=[single]($col*($bw/26.0)+($bw/52.0)-$r*0.5)
  $py=[single]($row*($bh/34.0)+($bh/68.0)-$r*0.5)
  $g.FillEllipse($b,$px,$py,$r,$r)
  $b.Dispose()
 }
}

# Rounded emblem badge + "//" mark at top
$emblemPath=[Drawing.Drawing2D.GraphicsPath]::new()
$ex=30;$ey=44;$es=54;$er=15
$emblemPath.AddArc($ex,$ey,$er*2,$er*2,180,90)
$emblemPath.AddArc($ex+$es-$er*2,$ey,$er*2,$er*2,270,90)
$emblemPath.AddArc($ex+$es-$er*2,$ey+$es-$er*2,$er*2,$er*2,0,90)
$emblemPath.AddArc($ex,$ey+$es-$er*2,$er*2,$er*2,90,90)
$emblemPath.CloseFigure()
$eb=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(245,20,16,24))
$g.FillPath($eb,$emblemPath);$eb.Dispose()
$ep=[Drawing.Pen]::new([Drawing.Color]::FromArgb(80,255,80,104),1.4)
$g.DrawPath($ep,$emblemPath);$ep.Dispose()
$emblemPath.Dispose()
Draw-Slashes $g ($ex+$es*0.5) ($ey+$es*0.5) 26 5.2 ([Drawing.Color]::FromArgb(255,59,78))

# Crisp wordmark + subtitle + version pill
$titleFont=[Drawing.Font]::new("Segoe UI",20,[Drawing.FontStyle]::Bold)
$subFont=[Drawing.Font]::new("Segoe UI",10,[Drawing.FontStyle]::Regular)
$verFont=[Drawing.Font]::new("Segoe UI",9,[Drawing.FontStyle]::Bold)
$g.DrawString("esll // music",$titleFont,[Drawing.Brushes]::White,96,51)
$g.DrawString("Музыка, миксы и тексты песен",[Drawing.Font]::new("Segoe UI",10,[Drawing.FontStyle]::Regular),[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(190,190,202)),30,114)
$g.DrawString("WINDOWS X64",$subFont,[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(150,150,164)),30,548)
$g.DrawString("v$version",$verFont,[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(255,75,92)),30,568)
$titleFont.Dispose();$subFont.Dispose();$verFont.Dispose()
$g.Dispose()
$banner.Save("$out/banner.bmp",[Drawing.Imaging.ImageFormat]::Bmp)
$banner.Dispose()

# Stylized dark small header mark (110x110)
$ms=110
$mark=[Drawing.Bitmap]::new($ms,$ms,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
$mg=[Drawing.Graphics]::FromImage($mark)
$mg.SmoothingMode="AntiAlias"
$mg.Clear([Drawing.Color]::FromArgb(12,11,14))
$mp=[Drawing.Drawing2D.GraphicsPath]::new()
$mp.AddArc(10,10,36,36,180,90)
$mp.AddArc(64,10,36,36,270,90)
$mp.AddArc(64,64,36,36,0,90)
$mp.AddArc(10,64,36,36,90,90)
$mp.CloseFigure()
$mb=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(255,22,17,26))
$mg.FillPath($mb,$mp);$mb.Dispose()
$mpen=[Drawing.Pen]::new([Drawing.Color]::FromArgb(100,255,60,84),2.0)
$mg.DrawPath($mpen,$mp);$mpen.Dispose()
$mp.Dispose()
Draw-Slashes $mg 55 55 46 8.5 ([Drawing.Color]::FromArgb(255,59,78))
$mg.Dispose()
$mark.Save("$out/mark.bmp",[Drawing.Imaging.ImageFormat]::Bmp)
$mark.Dispose()

& $Compiler "/DAppVer=$version" "/O$out" "/Fesll-music-$version-Setup" installer/setup.iss
if($LASTEXITCODE){throw "Installer build failed"}
tar.exe -acf "$out/esll-windows.zip" -C $stage .
if($LASTEXITCODE){throw "Archive failed"}
Get-FileHash "$out/esll-music-$version-Setup.exe","$out/esll-windows.zip" | ForEach-Object {"$($_.Hash)  $(Split-Path $_.Path -Leaf)"} | Set-Content "$out/SHA256SUMS.txt" -Encoding ascii
