; IT EYES Employee installer (Inno Setup 6). Build: ISCC /DAppVersion=1.0.0 installer\employee.iss
; Installs the Collector as the Windows service "IT EYES Collector" (LocalSystem) and the tray app for every user.
; Silent install on many PCs:
;   IT-EYES-Employee-Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /ENROLL="\\server\share\enroll.json"
; Without /ENROLL, an enroll.json next to the setup .exe is used. Updates (PC already enrolled) need no enroll file.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define Stage "..\build\stage\employee"
#define TrayExe "IT EYES.exe"

[Setup]
AppId={{9B3D2E4A-7C1F-4E8B-A6D2-3F0C1B2A9E02}
AppName=IT EYES
AppVersion={#AppVersion}
AppVerName=IT EYES {#AppVersion}
AppPublisher=IT EYES
DefaultDirName={autopf}\IT EYES\Employee
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\build\installers
OutputBaseFilename=IT-EYES-Employee-Setup-{#AppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=no
RestartApplications=no
UninstallDisplayName=IT EYES (employee)
VersionInfoVersion={#AppVersion}

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[CustomMessages]
en.EnrollTitle=Connect this PC to IT EYES
en.EnrollDesc=Choose the enrollment file (enroll.json) your IT administrator gave you.
en.EnrollSub=After installing, the administrator approves this PC. IT EYES collects only: PC name, Windows version, CPU/RAM/disk use, uptime, important errors and installed software. No keylogging, no webcam, no microphone, no screen recording.
en.EnrollLabel=Enrollment file:
en.ErrEnroll=This is not an IT EYES enrollment file.
en.ErrNoEnroll=No enrollment file. Use /ENROLL="path\to\enroll.json" or put enroll.json next to the installer.
fr.EnrollTitle=Connecter ce PC à IT EYES
fr.EnrollDesc=Choisissez le fichier d'inscription (enroll.json) donné par votre administrateur informatique.
fr.EnrollSub=Après l'installation, l'administrateur approuve ce PC. IT EYES collecte seulement : nom du PC, version de Windows, utilisation CPU/RAM/disque, durée de fonctionnement, erreurs importantes et logiciels installés. Pas d'enregistrement des frappes, pas de webcam, pas de micro, pas d'enregistrement d'écran.
fr.EnrollLabel=Fichier d'inscription :
fr.ErrEnroll=Ce n'est pas un fichier d'inscription IT EYES.
fr.ErrNoEnroll=Pas de fichier d'inscription. Utilisez /ENROLL="chemin\enroll.json" ou placez enroll.json à côté de l'installateur.

[Files]
Source: "{#Stage}\collector\*"; DestDir: "{app}\collector"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Stage}\tray\*"; DestDir: "{app}\tray"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{commonappdata}\IT EYES\logs"; Permissions: system-full admins-full
Name: "{commonappdata}\IT EYES\logs\collector"; Permissions: system-full admins-full

[Icons]
; The AppUserModelID must match app.setAppUserModelId() in the tray app, or Windows does not show its notifications.
Name: "{commonprograms}\IT EYES"; Filename: "{app}\tray\{#TrayExe}"; AppUserModelID: "com.iteyes.employee"

[Registry]
; Start the tray app for every user at sign-in (no admin rights needed to run it).
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "IT EYES"; ValueData: """{app}\tray\{#TrayExe}"" --hidden"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\tray\{#TrayExe}"; Flags: nowait runasoriginaluser skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM ""{#TrayExe}"""; Flags: runhidden waituntilterminated; RunOnceId: "KillTray"
Filename: "{app}\collector\IT-EYES-Collector-Service.exe"; Parameters: "stop"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "{app}\collector\IT-EYES-Collector-Service.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /F /TN ""IT EYES Tray Start"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveTask"
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /F /TN ""IT EYES Update"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveUpdateTask"
; Remove the MeshCentral remote support agent that IT EYES installed.
Filename: "{commonpf64}\Mesh Agent\MeshAgent.exe"; Parameters: "-fulluninstall"; Flags: runhidden waituntilterminated skipifdoesntexist; RunOnceId: "RemoveMeshAgent"

[UninstallDelete]
; This PC's identity and keys (it would have to be enrolled again).
Type: filesandordirs; Name: "{commonappdata}\IT EYES\collector"
Type: filesandordirs; Name: "{commonappdata}\IT EYES\sessions"

[Code]
var
  EnrollPage: TInputFileWizardPage;
  Enrolled: Boolean;

function CollectorData(): String;
begin
  Result := ExpandConstant('{commonappdata}\IT EYES\collector');
end;

function DefaultEnroll(): String;
begin
  Result := ExpandConstant('{param:ENROLL|}');
  if (Result = '') and FileExists(ExpandConstant('{src}\enroll.json')) then Result := ExpandConstant('{src}\enroll.json');
end;

function IsEnrollFile(F: String): Boolean;
var
  S: AnsiString;
begin
  Result := FileExists(F) and LoadStringFromFile(F, S) and (Pos('"it-eyes-enroll"', String(S)) > 0);
end;

function InitializeSetup(): Boolean;
begin
  Enrolled := FileExists(CollectorData() + '\identity.secret');
  Result := True;
  if WizardSilent() and not Enrolled and not IsEnrollFile(DefaultEnroll()) then begin
    Log(CustomMessage('ErrNoEnroll'));
    Result := False;
  end;
end;

procedure InitializeWizard();
begin
  EnrollPage := CreateInputFilePage(wpWelcome, CustomMessage('EnrollTitle'), CustomMessage('EnrollDesc'), CustomMessage('EnrollSub'));
  EnrollPage.Add(CustomMessage('EnrollLabel'), 'IT EYES enrollment (*.json)|*.json', '.json');
  EnrollPage.Values[0] := DefaultEnroll();
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := Enrolled and (PageID = EnrollPage.ID);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  // Silent installs take their values from the command line; the setup tool and InitializeSetup check them.
  if WizardSilent() then Exit;
  if (CurPageID = EnrollPage.ID) and not IsEnrollFile(EnrollPage.Values[0]) then begin
    MsgBox(CustomMessage('ErrEnroll'), mbError, MB_OK);
    Result := False;
  end;
end;

procedure RunHidden(Exe, Params: String);
var
  Rc: Integer;
begin
  if not Exec(Exe, Params, '', SW_HIDE, ewWaitUntilTerminated, Rc) then Rc := -1;
  Log(Format('ran %s %s -> %d', [Exe, Params, Rc]));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  RunHidden(ExpandConstant('{sys}\taskkill.exe'), '/F /IM "{#TrayExe}"');
  if FileExists(ExpandConstant('{app}\collector\IT-EYES-Collector-Service.exe')) then begin
    RunHidden(ExpandConstant('{app}\collector\IT-EYES-Collector-Service.exe'), 'stop');
    Sleep(2000);
  end;
end;

{ Restart the tray app in the sessions of signed-in users after a silent update (run by the Collector as SYSTEM). }
procedure RegisterTrayStartTask();
var
  Xml, F: String;
  Lines: TArrayOfString;
begin
  F := ExpandConstant('{tmp}\tray-start.xml');
  Xml :=
    '<?xml version="1.0" encoding="UTF-8"?>' + #13#10 +
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">' +
    '<RegistrationInfo><Description>Starts the IT EYES tray app for signed-in users after an update.</Description></RegistrationInfo>' +
    '<Principals><Principal id="Users"><GroupId>S-1-5-32-545</GroupId><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>' +
    '<Settings><MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>' +
    '<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowStartOnDemand>true</AllowStartOnDemand><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>' +
    '<Actions Context="Users"><Exec><Command>' + ExpandConstant('{app}\tray\{#TrayExe}') + '</Command><Arguments>--hidden</Arguments></Exec></Actions></Task>';
  SetArrayLength(Lines, 1);
  Lines[0] := Xml;
  SaveStringsToUTF8File(F, Lines, False);
  RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/Create /F /TN "IT EYES Tray Start" /XML "' + F + '"');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Svc, Src, Data: String;
begin
  if CurStep = ssPostInstall then begin
    Data := CollectorData();
    ForceDirectories(Data);
    // SYSTEM and Administrators only, before the enrollment token is copied in.
    RunHidden(ExpandConstant('{sys}\icacls.exe'), '"' + Data + '" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F');
    if not Enrolled then begin
      Src := EnrollPage.Values[0];
      if WizardSilent() then Src := DefaultEnroll();
      if IsEnrollFile(Src) then begin
        if not FileCopy(Src, Data + '\enroll.json', False) then Log('could not copy enroll.json');
      end;
    end;
    Svc := ExpandConstant('{app}\collector\IT-EYES-Collector-Service.exe');
    RunHidden(Svc, 'install');
    RunHidden(Svc, 'start');
    RegisterTrayStartTask();
    RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/Delete /F /TN "IT EYES Update"');
    if WizardSilent() then RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/Run /TN "IT EYES Tray Start"');
  end;
end;
