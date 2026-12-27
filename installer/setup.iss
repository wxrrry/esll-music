[Setup]
AppId=music.esll.player
AppName=esll music
AppVersion={#AppVer}
AppPublisher=esll music
AppPublisherURL=https://esllstudio.ru/cases/esll-music
AppUpdatesURL=https://esllstudio.ru/cases/esll-music
AppSupportURL=https://github.com/wxrrry/esll-music/issues
DefaultDirName={localappdata}\Programs\esll-music
DefaultGroupName=esll music
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\desktop\icons\icon.ico
UninstallDisplayIcon={app}\esll-music.exe
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=yes
DisableReadyPage=yes
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=yes
CloseApplicationsFilter=esll-music.exe

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Comment: "esll // music — музыкальный плеер"; AppUserModelID: "music.esll.player"
Name: "{autodesktop}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Comment: "esll // music"; Tasks: desktopicon; AppUserModelID: "music.esll.player"

[Registry]
Root: HKA; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\esll-music.exe"; ValueType: string; ValueName: ""; ValueData: "{app}\esll-music.exe"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\esll-music.exe"; ValueType: string; ValueName: "Path"; ValueData: "{app}"
Root: HKA; Subkey: "Software\Classes\esllmusic"; ValueType: string; ValueName: ""; ValueData: "URL:esll // music Protocol"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\esllmusic"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKA; Subkey: "Software\Classes\esllmusic\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\esll-music.exe"" ""%1"""

[Run]
Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,esll music}"; Flags: nowait postinstall skipifsilent

[Code]
var
  LastPercent: Integer;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
var
  Percent: Integer;
begin
  if MaxProgress <= 0 then Exit;
  Percent := Round(100.0 * CurProgress / MaxProgress);
  if (Percent <> LastPercent) and WizardSilent then begin
    LastPercent := Percent;
    SaveStringToFile(ExpandConstant('{src}\install.progress'), IntToStr(Percent), False);
  end;
end;
