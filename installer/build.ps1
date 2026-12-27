param([string]$Payload,[string]$Output,[switch]$Preview)
$ErrorActionPreference='Stop'
$Output=[IO.Path]::GetFullPath($Output).Replace('/','\')
if(!$Preview){$Payload=(Resolve-Path $Payload).Path}
$root=(Resolve-Path "$PSScriptRoot\..").Path
$fw="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$version=(Get-Content "$root\package.json" -Raw|ConvertFrom-Json).version
$folder=Join-Path $root 'artifacts\engine'
New-Item $folder -ItemType Directory -Force|Out-Null
node "$PSScriptRoot\vinyl.mjs" "$folder\vinyl.bmp"
if($LASTEXITCODE){throw 'Record artwork failed'}
$flags=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',"/out:$Output",
 "/win32icon:$root\desktop\icons\icon.ico","/win32manifest:$PSScriptRoot\setup.manifest",
 "/resource:$PSScriptRoot\Shell.xaml,Shell.xaml","/resource:$folder\vinyl.bmp,vinyl.bmp",
 '/r:System.Windows.Forms.dll', '/r:System.Xaml.dll')
foreach($ref in 'PresentationCore','PresentationFramework','WindowsBase'){
 $flags+="/r:$fw\WPF\$ref.dll"
}
if($Preview){$flags+='/define:PREVIEW'}else{$flags+="/resource:$Payload,engine.exe"}
@"
using System.Reflection;
[assembly:AssemblyTitle("esll // music")]
[assembly:AssemblyProduct("esll music")]
[assembly:AssemblyVersion("$version.0")]
"@ | Set-Content "$folder\Version.cs" -Encoding utf8
& "$fw\csc.exe" @flags "$folder\Version.cs" "$PSScriptRoot\Shell.cs"
if($LASTEXITCODE){throw 'Installer UI build failed'}
