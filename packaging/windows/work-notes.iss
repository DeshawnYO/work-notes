#ifndef AppSource
  #error AppSource must point to the clean application staging directory
#endif
#ifndef OutputPath
  #error OutputPath is required
#endif
#ifndef ProductVersion
  #error ProductVersion must be provided by the versioned build script
#endif
#ifndef BrandIconName
  #error BrandIconName must be provided by the versioned build script
#endif
[Setup]
AppId={{A94A4BF6-9308-450E-BBDC-19DDDE7D0D19}
AppName=工作笔记
AppVersion={#ProductVersion}
AppPublisher=工作笔记
DefaultDirName={localappdata}\Programs\WorkNotes
DefaultGroupName=工作笔记
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.14393
OutputDir={#OutputPath}
OutputBaseFilename=工作笔记-安装包-{#ProductVersion}-Windows-x64
SetupIconFile={#AppSource}\work-notes.ico
UninstallDisplayIcon={app}\工作笔记.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
WizardResizable=no
CloseApplications=yes
RestartApplications=no
AppMutex=Local\WorkNotes-Desktop
DisableProgramGroupPage=yes
UninstallDisplayName=工作笔记
InfoBeforeFile={#AppSource}\安装说明.txt

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; Flags: checkedonce

[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{app}\backend\major_records.py"
Type: files; Name: "{app}\backend\meeting_audio.py"
Type: files; Name: "{app}\backend\meeting_asr_runner.py"
Type: files; Name: "{app}\backend\static\meeting.js"
Type: files; Name: "{app}\backend\static\recorder-worklet.js"

[Icons]
Name: "{userdesktop}\工作笔记"; Filename: "{app}\工作笔记.exe"; IconFilename: "{app}\{#BrandIconName}"; Tasks: desktopicon
Name: "{userprograms}\工作笔记"; Filename: "{app}\工作笔记.exe"; IconFilename: "{app}\{#BrandIconName}"

[Run]
Filename: "{app}\工作笔记.exe"; Description: "打开工作笔记并选择数据存储位置"; Flags: nowait postinstall skipifsilent
Filename: "{app}\工作笔记.exe"; Parameters: "--wait"; Flags: nowait skipifnotsilent

[Code]
function NeedsWebView2: Boolean;
var Version: String;
begin
  Result := not (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
  if Result then
    Result := not (RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var ErrorCode: Integer;
begin
  Result := '';
  if NeedsWebView2 then
  begin
    Result := '此电脑缺少 WebView2 Runtime。请先从 Microsoft 安装 Evergreen WebView2 Runtime，再运行本安装包。';
    if not WizardSilent and (SuppressibleMsgBox(Result + #13#10 + '现在打开 Microsoft 下载页面？',
      mbConfirmation, MB_YESNO, IDNO) = IDYES) then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/#download-section',
        '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Entry: String;
begin
  if (CurUninstallStep = usUninstall) and
    RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'WorkNotes', Entry) and
    (CompareText(Entry, '"' + ExpandConstant('{app}\工作笔记.exe') + '" --startup') = 0) then
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'WorkNotes');
end;
