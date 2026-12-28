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
#ifndef WizardArt
  #error WizardArt must point to generated wizard artwork directory
#endif
[Setup]
AppId={{A94A4BF6-9308-450E-BBDC-19DDDE7D0D19}
AppName=Puppy Assistant
AppVersion={#ProductVersion}
VersionInfoVersion={#ProductVersion}.0
VersionInfoProductVersion={#ProductVersion}.0
AppVerName=Puppy Assistant {#ProductVersion}
AppPublisher=yangxiao
DefaultDirName={localappdata}\Programs\WorkNotes
DefaultGroupName=Puppy Assistant
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.14393
OutputDir={#OutputPath}
OutputBaseFilename=Puppy-Assistant-安装包-{#ProductVersion}-Windows-x64
SetupIconFile={#AppSource}\work-notes.ico
UninstallDisplayIcon={app}\Puppy Assistant.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
WizardSizePercent=108,108
DisableWelcomePage=no
WizardImageFile={#WizardArt}\installer-welcome.bmp
WizardSmallImageFile={#WizardArt}\installer-small.bmp
CloseApplications=yes
CloseApplicationsFilter=Puppy Assistant.exe,工作笔记.exe,WebView2Loader.dll,Microsoft.Web.WebView2.*.dll
RestartApplications=no
AppMutex=Local\WorkNotes-Desktop
DisableProgramGroupPage=yes
ChangesAssociations=yes
UninstallDisplayName=Puppy Assistant
InfoBeforeFile={#AppSource}\安装说明.txt

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Messages]
chinesesimp.SetupWindowTitle=安装 Puppy Assistant {#ProductVersion}
chinesesimp.WelcomeLabel1=你好，我是 Puppy！%nPuppy Assistant {#ProductVersion}
chinesesimp.WelcomeLabel2=这次，我会先整理汇报提纲，有内容再提醒你。%n%n你可以用一句话安排工作习惯，也能把随手记录直接写进文章。%n%n点点左边的我，了解新功能。升级会沿用原有数据目录。
chinesesimp.InstallingLabel=我在安顿小窝。点卡片翻页，也可以摸摸我的头。
chinesesimp.FinishedHeadingLabel=安顿好啦！我在首页等你。
chinesesimp.FinishedLabelNoIcons=第一次打开，先选好本机数据目录。升级会沿用原来的位置。%n%n没看完？点左边的我，再讲一次给你听。
chinesesimp.FinishedLabel=第一次打开，先选好本机数据目录。升级会沿用原来的位置。%n%n没看完？点左边的我，再讲一次给你听。

[Tasks]
Name: "desktopicon"; Description: "在桌面创建 Puppy Assistant 快捷方式"; Flags: checkedonce

[Files]
Source: "{#WizardArt}\slide-1.bmp"; Flags: dontcopy
Source: "{#WizardArt}\slide-2.bmp"; Flags: dontcopy
Source: "{#WizardArt}\slide-3.bmp"; Flags: dontcopy
Source: "{#WizardArt}\slide-4.bmp"; Flags: dontcopy
Source: "{#WizardArt}\slide-5.bmp"; Flags: dontcopy
Source: "{#AppSource}\*"; DestDir: "{app}"; Excludes: "backend\runtime\*"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#AppSource}\backend\runtime\*"; DestDir: "{app}\backend\runtime"; Flags: comparetimestamp recursesubdirs createallsubdirs restartreplace

[InstallDelete]
Type: files; Name: "{app}\工作笔记.exe"
Type: files; Name: "{app}\工作笔记.exe.config"
Type: files; Name: "{userdesktop}\工作笔记.lnk"
Type: files; Name: "{userprograms}\工作笔记.lnk"
Type: files; Name: "{app}\backend\major_records.py"
Type: files; Name: "{app}\backend\meeting_audio.py"
Type: files; Name: "{app}\backend\meeting_asr_runner.py"
Type: files; Name: "{app}\backend\static\meeting.js"
Type: files; Name: "{app}\backend\static\recorder-worklet.js"
Type: files; Name: "{app}\backend\static\floating-pet\head.png"
Type: files; Name: "{app}\backend\static\floating-pet\body.png"
Type: files; Name: "{app}\backend\static\floating-pet\tail.png"
Type: files; Name: "{app}\backend\static\floating-pet\paw.png"
Type: files; Name: "{app}\backend\static\floating-pet\task.png"
Type: files; Name: "{app}\backend\static\floating-pet\note.png"
Type: files; Name: "{app}\backend\static\floating-pet\requirement.png"

[Icons]
Name: "{userprograms}\Puppy 桌面陪伴"; Filename: "{app}\Puppy Assistant.exe"; Parameters: "--startup=1"; IconFilename: "{app}\{#BrandIconName}"
Name: "{userdesktop}\Puppy Assistant"; Filename: "{app}\Puppy Assistant.exe"; IconFilename: "{app}\{#BrandIconName}"; Tasks: desktopicon
Name: "{userprograms}\Puppy Assistant"; Filename: "{app}\Puppy Assistant.exe"; IconFilename: "{app}\{#BrandIconName}"

[Registry]
Root: HKCU; Subkey: "Software\Classes\Applications\工作笔记.exe"; Flags: deletekey
Root: HKCU; Subkey: "Software\Classes\.md\OpenWithProgids"; ValueType: string; ValueName: "WorkNotes.Markdown"; ValueData: ""; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\WorkNotes.Markdown"; ValueType: string; ValueData: "Puppy Assistant"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\WorkNotes.Markdown\DefaultIcon"; ValueType: string; ValueData: """{app}\{#BrandIconName}"",0"
Root: HKCU; Subkey: "Software\Classes\WorkNotes.Markdown\shell\open\command"; ValueType: string; ValueData: """{app}\Puppy Assistant.exe"" --open-markdown ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\Puppy Assistant.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Puppy Assistant"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\Puppy Assistant.exe\SupportedTypes"; ValueType: string; ValueName: ".md"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Puppy Assistant.exe\shell\open\command"; ValueType: string; ValueData: """{app}\Puppy Assistant.exe"" --open-markdown ""%1"""

[Run]
Filename: "{app}\Puppy Assistant.exe"; Description: "立即启动 Puppy Assistant"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Puppy Assistant.exe"; Parameters: "--wait"; Flags: nowait skipifnotsilent

[Code]
var
  StageTitleLabel: TNewStaticText;
  PercentLabel: TNewStaticText;
  SlideImage: TBitmapImage;
  SlideFootLabel: TNewStaticText;
  PetBtn: TNewButton;
  Pats, StoryIndex: Integer;
  PrevSlideBtn: TNewButton;
  NextSlideBtn: TNewButton;
  SlideFiles: array[1..5] of String;
  CurrentSlide: Integer;
  ManualLockTick: DWORD;

function GetTickCount: DWORD;
  external 'GetTickCount@kernel32.dll stdcall';

procedure ShowSlide(Index: Integer);
begin
  if Index < 1 then Index := 5;
  if Index > 5 then Index := 1;
  CurrentSlide := Index;
  if (SlideImage <> nil) and FileExists(SlideFiles[Index]) then
    SlideImage.Bitmap.LoadFromFile(SlideFiles[Index]);
  if SlideFootLabel <> nil then
    SlideFootLabel.Caption := Format('我的新本领  %d / 5  ·  点卡片翻页', [Index]);
end;

procedure OnPrevSlideClick(Sender: TObject);
begin
  ManualLockTick := GetTickCount;
  ShowSlide(CurrentSlide - 1);
end;

procedure OnNextSlideClick(Sender: TObject);
begin
  ManualLockTick := GetTickCount;
  ShowSlide(CurrentSlide + 1);
end;

procedure PetClick(Sender: TObject);
begin
  ManualLockTick := GetTickCount;
  Pats := (Pats mod 3) + 1;
  case Pats of
    1: SlideFootLabel.Caption := '唔，左耳朵再挠两下嘛。';
    2: SlideFootLabel.Caption := '听见咚咚声了吗？是我的尾巴！';
    3: SlideFootLabel.Caption := '好啦，换我陪你。要听下一条吗？';
  end;
end;

procedure StoryClick(Sender: TObject);
var Story: String;
begin
  StoryIndex := (StoryIndex mod 5) + 1;
  case StoryIndex of
    1: Story := '首页日期条会随窗口宽度调整。点选中的日期就能打开日历。';
    2: Story := '汇报提醒会带上实际进展和草稿。点「整理汇报」就能修改提纲。';
    3: Story := '在「工作习惯」输入「每周一、三、五下午五点，整理全部项目本周进展」，再核对规则并保存。';
    4: Story := '在「工作习惯」开启「全部由 AI 自主决策」，自动安排跟进和核准草稿。资料外发仍需授权。';
    5: Story := '随手记录可直接加入文章。到「设置 → Writing」选择文章文件夹并测试模型连接。';
  end;
  Story := Format('我的新本领  %d / 5', [StoryIndex]) + #13#10 + #13#10 + Story + #13#10 + #13#10 + '再点我一下，接着讲。';
  if Sender = WizardForm.WizardBitmapImage then WizardForm.WelcomeLabel2.Caption := Story
  else WizardForm.FinishedLabel.Caption := Story;
end;

procedure InitializeWizard;
var
  I, CardTop, CardHeight, FootTop, BtnW, BtnH: Integer;
begin
  WizardForm.WizardBitmapImage.Cursor := crHand;
  WizardForm.WizardBitmapImage.OnClick := @StoryClick;
  WizardForm.WizardBitmapImage2.Cursor := crHand;
  WizardForm.WizardBitmapImage2.OnClick := @StoryClick;
  WizardForm.WelcomeLabel1.Font.Color := $001C2016;
  WizardForm.FinishedHeadingLabel.Font.Color := $00505F1D;
  WizardForm.PageNameLabel.Font.Color := $001C2016;
  WizardForm.InfoBeforeMemo.Font.Name := 'Microsoft YaHei UI';
  WizardForm.InfoBeforeMemo.Font.Size := 9;
  WizardForm.InfoBeforeMemo.Color := $00F8F9F7;

  for I := 1 to 5 do
  begin
    ExtractTemporaryFile(Format('slide-%d.bmp', [I]));
    SlideFiles[I] := ExpandConstant(Format('{tmp}\slide-%d.bmp', [I]));
  end;

  { Friendly stage headline & live percentage above ProgressGauge }
  WizardForm.StatusLabel.Visible := False;

  PercentLabel := TNewStaticText.Create(WizardForm);
  PercentLabel.Parent := WizardForm.InstallingPage;
  PercentLabel.AutoSize := False;
  PercentLabel.Width := ScaleX(54);
  PercentLabel.Height := ScaleY(18);
  PercentLabel.Left := WizardForm.ProgressGauge.Left + WizardForm.ProgressGauge.Width - PercentLabel.Width;
  PercentLabel.Top := ScaleY(0);
  PercentLabel.Alignment := taRightJustify;
  PercentLabel.Font.Style := [fsBold];
  PercentLabel.Font.Color := $00505F1D;
  PercentLabel.Caption := '0%';

  StageTitleLabel := TNewStaticText.Create(WizardForm);
  StageTitleLabel.Parent := WizardForm.InstallingPage;
  StageTitleLabel.AutoSize := False;
  StageTitleLabel.Left := WizardForm.ProgressGauge.Left;
  StageTitleLabel.Top := ScaleY(0);
  StageTitleLabel.Width := PercentLabel.Left - WizardForm.ProgressGauge.Left - ScaleX(8);
  StageTitleLabel.Height := ScaleY(18);
  StageTitleLabel.Font.Style := [fsBold];
  StageTitleLabel.Font.Color := $001C2016;
  StageTitleLabel.Caption := '先让我找个舒服的位置…';

  WizardForm.FilenameLabel.Visible := False;

  { Illustrated feature story card below ProgressGauge }
  CardTop := WizardForm.ProgressGauge.Top + WizardForm.ProgressGauge.Height + ScaleY(12);
  BtnH := ScaleY(23);
  BtnW := ScaleX(30);
  CardHeight := WizardForm.InstallingPage.Height - CardTop - BtnH - ScaleY(10);
  if CardHeight > ScaleY(144) then CardHeight := ScaleY(144);
  if CardHeight < ScaleY(104) then CardHeight := ScaleY(104);

  SlideImage := TBitmapImage.Create(WizardForm);
  SlideImage.Parent := WizardForm.InstallingPage;
  SlideImage.Left := WizardForm.ProgressGauge.Left;
  SlideImage.Top := CardTop;
  SlideImage.Width := WizardForm.ProgressGauge.Width;
  SlideImage.Height := CardHeight;
  SlideImage.Stretch := True;
  SlideImage.Cursor := crHand;
  SlideImage.OnClick := @OnNextSlideClick;

  FootTop := CardTop + CardHeight + ScaleY(6);

  NextSlideBtn := TNewButton.Create(WizardForm);
  NextSlideBtn.Parent := WizardForm.InstallingPage;
  NextSlideBtn.Width := BtnW;
  NextSlideBtn.Height := BtnH;
  NextSlideBtn.Left := WizardForm.ProgressGauge.Left + WizardForm.ProgressGauge.Width - BtnW;
  NextSlideBtn.Top := FootTop;
  NextSlideBtn.Caption := '›';
  NextSlideBtn.OnClick := @OnNextSlideClick;

  PrevSlideBtn := TNewButton.Create(WizardForm);
  PrevSlideBtn.Parent := WizardForm.InstallingPage;
  PrevSlideBtn.Width := BtnW;
  PrevSlideBtn.Height := BtnH;
  PrevSlideBtn.Left := NextSlideBtn.Left - BtnW - ScaleX(5);
  PrevSlideBtn.Top := FootTop;
  PrevSlideBtn.Caption := '‹';
  PrevSlideBtn.OnClick := @OnPrevSlideClick;

  PetBtn := TNewButton.Create(WizardForm);
  PetBtn.Parent := WizardForm.InstallingPage;
  PetBtn.Width := ScaleX(72);
  PetBtn.Height := BtnH;
  PetBtn.Left := PrevSlideBtn.Left - PetBtn.Width - ScaleX(8);
  PetBtn.Top := FootTop;
  PetBtn.Caption := '摸摸头';
  PetBtn.OnClick := @PetClick;

  SlideFootLabel := TNewStaticText.Create(WizardForm);
  SlideFootLabel.Parent := WizardForm.InstallingPage;
  SlideFootLabel.AutoSize := False;
  SlideFootLabel.Left := WizardForm.ProgressGauge.Left + ScaleX(2);
  SlideFootLabel.Top := FootTop + ScaleY(4);
  SlideFootLabel.Width := PetBtn.Left - WizardForm.ProgressGauge.Left - ScaleX(10);
  SlideFootLabel.Height := ScaleY(18);
  SlideFootLabel.Font.Color := $0082877B;

  ManualLockTick := 0;
  ShowSlide(1);
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
var
  Pct, TargetSlide: Integer;
begin
  if MaxProgress <= 0 then Exit;
  Pct := (CurProgress * 100) div MaxProgress;
  if Pct < 0 then Pct := 0;
  if Pct > 100 then Pct := 100;

  if PercentLabel <> nil then
    PercentLabel.Caption := IntToStr(Pct) + '%';

  if StageTitleLabel <> nil then
  begin
    if Pct < 24 then
      StageTitleLabel.Caption := '我在铺小毯子，等会儿就能陪你工作啦…'
    else if Pct < 55 then
      StageTitleLabel.Caption := '我把看文档要用的工具也带来了…'
    else if Pct < 84 then
      StageTitleLabel.Caption := '待办、提醒、随手记录，都帮你摆好了…'
    else
      StageTitleLabel.Caption := '等我系好领结，咱们就见面啦…';
  end;

  if Pct < 20 then TargetSlide := 1
  else if Pct < 40 then TargetSlide := 2
  else if Pct < 60 then TargetSlide := 3
  else if Pct < 80 then TargetSlide := 4
  else TargetSlide := 5;

  if (TargetSlide <> CurrentSlide) and ((ManualLockTick = 0) or ((GetTickCount - ManualLockTick) > 3500)) then
    ShowSlide(TargetSlide);
end;

function NeedsWebView2: Boolean;
var Version: String;
begin
  Result := not (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
  if Result then
    Result := not (RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
end;

procedure StopOrphanBackendPython;
var
  PyPath, EscPath, Cmd: String;
  ResultCode: Integer;
begin
  PyPath := ExpandConstant('{app}\backend\runtime\python.exe');
  if not FileExists(PyPath) then Exit;
  EscPath := PyPath;
  StringChangeEx(EscPath, '''', '''''', True);
  Cmd := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command ' +
    '"$p=''' + EscPath + '''; ' +
    'Get-CimInstance Win32_Process -Filter ''Name=''''python.exe'''''' -ErrorAction SilentlyContinue | ' +
    'Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Equals($p,[System.StringComparison]::OrdinalIgnoreCase) -and $_.CommandLine -and $_.CommandLine -like ''*desktop_backend.py*'' } | ' +
    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"';
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Cmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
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
    Exit;
  end;
  StopOrphanBackendPython;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Entry: String;
begin
  if (CurUninstallStep = usUninstall) and
    RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'WorkNotes', Entry) and
    ((CompareText(Entry, '"' + ExpandConstant('{app}\Puppy Assistant.exe') + '" --startup') = 0) or
     (CompareText(Entry, '"' + ExpandConstant('{app}\工作笔记.exe') + '" --startup') = 0)) then
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'WorkNotes');
end;
