#define MyAppName "برنامج إدارة المحل"
#define MyAppVersion "2.0.0"
#define MyAppPublisher "Shop Manager"
#define MyAppExeName "start.vbs"

[Setup]
AppId={{7B2E4E4A-8D4F-4E9C-9F6A-3D2E5E1D9002}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\ShopManager
DisableProgramGroupPage=yes
OutputDir=..\dist
OutputBaseFilename=ShopManager-Setup
SetupIconFile=..\public\icon.ico
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "إنشاء اختصار على سطح المكتب"; GroupDescription: "الاختصارات:"

[Files]
Source: "..\dist\ShopManager\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "wscript.exe"; Parameters: """{app}\start.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"
Name: "{autoprograms}\إيقاف {#MyAppName}"; Filename: "wscript.exe"; Parameters: """{app}\stop.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "wscript.exe"; Parameters: """{app}\start.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"; Tasks: desktopicon

[Run]
Filename: "wscript.exe"; Parameters: """{app}\start.vbs"""; Description: "تشغيل برنامج إدارة المحل الآن"; Flags: nowait postinstall skipifsilent

[Code]
procedure StopRunningApp();
var
  ResultCode: Integer;
begin
  Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-RestMethod -Uri ''http://127.0.0.1:3000/shutdown'' -Method Post -Headers @{''x-shutdown''=''shop''} | Out-Null; Start-Sleep -Milliseconds 1200 } catch {}"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningApp();
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    StopRunningApp();
  end;
end;
