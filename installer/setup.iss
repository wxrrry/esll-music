[Setup]
AppId=music.esll.player
AppName=esll//music
AppVersion={#AppVer}
AppPublisher=esll music
AppSupportURL=https://github.com/wxrrry/esll-music/issues
DefaultDirName={localappdata}\Programs\esll-music
DefaultGroupName=esll music
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\desktop\icons\icon.ico
UninstallDisplayIcon={app}\esll-music.exe
WizardStyle=modern
WizardSizePercent=115
WizardResizable=yes
WizardImageFile=..\artifacts\banner.bmp
WizardSmallImageFile=..\artifacts\mark.bmp
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=yes
Compression=lzma2/fast
SolidCompression=yes
CloseApplicationsFilter=esll-music.exe
[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
[Messages]
ru.WelcomeLabel1=Установите esll//music
ru.WelcomeLabel2=Ваша музыка, плейлисты и тексты песен в одном окне.%n%nВ комплект входит среда Node.js. Для работы интерфейса нужен Microsoft Edge WebView2.%n%nПеред обновлением закройте плеер. Ваша локальная библиотека сохранится при установке в ту же папку.
[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked
[Files]
Source: "..\.package\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{group}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Tasks: desktopicon
[Run]
Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,esll//music}"; Flags: nowait postinstall skipifsilent
