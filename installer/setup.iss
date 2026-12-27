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
WizardStyle=modern
WizardSizePercent=115
WizardResizable=no
WizardImageFile=..\artifacts\banner.bmp
WizardSmallImageFile=..\artifacts\mark.bmp
WizardImageStretch=yes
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

[Messages]
ru.WelcomeLabel1=Добро пожаловать в esll // music
ru.WelcomeLabel2=Музыкальный плеер с персональной волной, Daily Mix, эквалайзером и синхронными текстами в одном окне.%n%nВ комплект входит среда Node.js. Для интерфейса нужен Microsoft Edge WebView2.%n%nПри обновлении ваша локальная медиатека и настройки полностью сохранятся.
ru.FinishedHeadingLabel=esll // music успешно установлен
ru.FinishedLabelNoIcons=Установка завершена. Вы можете запустить плеер прямо сейчас.
ru.FinishedLabel=Установка завершена. Нажмите «Завершить», чтобы открыть плеер.

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "..\.package\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Comment: "esll // music — музыкальный плеер"; AppUserModelID: "music.esll.player"
Name: "{autodesktop}\esll music"; Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Comment: "esll // music"; Tasks: desktopicon

[Registry]
Root: HKA; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\esll-music.exe"; ValueType: string; ValueName: ""; ValueData: "{app}\esll-music.exe"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\esll-music.exe"; ValueType: string; ValueName: "Path"; ValueData: "{app}"
Root: HKA; Subkey: "Software\Classes\esllmusic"; ValueType: string; ValueName: ""; ValueData: "URL:esll // music Protocol"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\esllmusic"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKA; Subkey: "Software\Classes\esllmusic\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\esll-music.exe"" ""%1"""

[Run]
Filename: "{app}\esll-music.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,esll music}"; Flags: nowait postinstall skipifsilent

[Code]
procedure StyleDarkControl(Ctrl: TWinControl; BgColor: TColor; FgColor: TColor);
var
  I: Integer;
begin
  for I := 0 to Ctrl.ControlCount - 1 do
  begin
    if Ctrl.Controls[I] is TNewStaticText then
    begin
      TNewStaticText(Ctrl.Controls[I]).Font.Color := FgColor;
      TNewStaticText(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TLabel then
    begin
      TLabel(Ctrl.Controls[I]).Font.Color := FgColor;
      TLabel(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TNewCheckBox then
    begin
      TNewCheckBox(Ctrl.Controls[I]).Font.Color := FgColor;
      TNewCheckBox(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TNewRadioButton then
    begin
      TNewRadioButton(Ctrl.Controls[I]).Font.Color := FgColor;
      TNewRadioButton(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TNewEdit then
    begin
      TNewEdit(Ctrl.Controls[I]).Color := $001C1618;
      TNewEdit(Ctrl.Controls[I]).Font.Color := clWhite;
      TNewEdit(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TNewCheckListBox then
    begin
      TNewCheckListBox(Ctrl.Controls[I]).Color := $001C1618;
      TNewCheckListBox(Ctrl.Controls[I]).Font.Color := clWhite;
      TNewCheckListBox(Ctrl.Controls[I]).Font.Name := 'Segoe UI';
    end
    else if Ctrl.Controls[I] is TPanel then
    begin
      TPanel(Ctrl.Controls[I]).Color := BgColor;
      StyleDarkControl(TPanel(Ctrl.Controls[I]), BgColor, FgColor);
    end
    else if Ctrl.Controls[I] is TNewNotebookPage then
    begin
      TNewNotebookPage(Ctrl.Controls[I]).Color := BgColor;
      StyleDarkControl(TNewNotebookPage(Ctrl.Controls[I]), BgColor, FgColor);
    end;
  end;
end;

procedure InitializeWizard();
var
  BgDark: TColor;
  PanelDark: TColor;
  TextLight: TColor;
  TextMuted: TColor;
begin
  BgDark := $000E0B0C;      { #0C0B0E obsidian }
  PanelDark := $00141013;   { #131014 header panel }
  TextLight := $00FAFAFA;
  TextMuted := $00B8B2BA;

  WizardForm.Color := BgDark;
  WizardForm.Font.Name := 'Segoe UI';
  WizardForm.Font.Color := TextLight;

  WizardForm.WelcomePage.Color := BgDark;
  WizardForm.FinishedPage.Color := BgDark;
  WizardForm.InnerPage.Color := BgDark;
  WizardForm.SelectDirPage.Color := BgDark;
  WizardForm.SelectTasksPage.Color := BgDark;
  WizardForm.InstallingPage.Color := BgDark;
  WizardForm.MainPanel.Color := PanelDark;

  StyleDarkControl(WizardForm.WelcomePage, BgDark, TextMuted);
  StyleDarkControl(WizardForm.FinishedPage, BgDark, TextMuted);
  StyleDarkControl(WizardForm.SelectDirPage, BgDark, TextMuted);
  StyleDarkControl(WizardForm.SelectTasksPage, BgDark, TextMuted);
  StyleDarkControl(WizardForm.InstallingPage, BgDark, TextMuted);

  WizardForm.WelcomeLabel1.Font.Color := clWhite;
  WizardForm.WelcomeLabel1.Font.Size := 16;
  WizardForm.WelcomeLabel1.Font.Style := [fsBold];
  WizardForm.WelcomeLabel2.Font.Color := TextMuted;

  WizardForm.FinishedHeadingLabel.Font.Color := clWhite;
  WizardForm.FinishedHeadingLabel.Font.Size := 16;
  WizardForm.FinishedHeadingLabel.Font.Style := [fsBold];
  WizardForm.FinishedLabel.Font.Color := TextMuted;

  WizardForm.PageNameLabel.Font.Color := clWhite;
  WizardForm.PageNameLabel.Font.Style := [fsBold];
  WizardForm.PageDescriptionLabel.Font.Color := TextMuted;
  WizardForm.StatusLabel.Font.Color := clWhite;
  WizardForm.FilenameLabel.Font.Color := TextMuted;
  WizardForm.RunList.Color := BgDark;
  WizardForm.RunList.Font.Color := clWhite;
  WizardForm.TasksList.Color := $001C1618;
  WizardForm.TasksList.Font.Color := clWhite;
  WizardForm.DirEdit.Color := $001C1618;
  WizardForm.DirEdit.Font.Color := clWhite;
  WizardForm.DiskSpaceLabel.Font.Color := TextMuted;
end;
