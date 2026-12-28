; IT EYES Server installer (Inno Setup 6). Build: ISCC /DAppVersion=1.0.0 installer\server.iss
; Installs node.exe + the bundled server + MeshCentral as the Windows service "IT EYES Server",
; creates the CA and the admin account on first install (wizard pages, or /IP= /ADMINUSER= /ADMINNAME= /ADMINPASSFILE= when silent),
; and opens TCP 8443 (IT EYES) and 4430 (remote support) for the local subnet only.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define Stage "..\build\stage\server"

[Setup]
AppId={{6E2B6C1F-3A51-4C1C-9A0E-1E7E5A0B5E01}
AppName=IT EYES Server
AppVersion={#AppVersion}
AppVerName=IT EYES Server {#AppVersion}
AppPublisher=IT EYES
DefaultDirName={autopf}\IT EYES\Server
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\build\installers
OutputBaseFilename=IT-EYES-Server-Setup-{#AppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=no
UninstallDisplayName=IT EYES Server
VersionInfoVersion={#AppVersion}

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[CustomMessages]
en.IpTitle=Server address
en.IpDesc=The address the PCs will use to reach this server.
en.IpSub=Use this PC's fixed IP address on the company network (set a DHCP reservation in your router). It is written into the server certificate.
en.IpLabel=IP address of this server:
en.AdminTitle=Administrator account
en.AdminDesc=Your IT EYES login. You will also set up a two-factor code.
en.AdminSub=The password needs at least 14 characters and 3 of: lowercase, uppercase, digit, symbol.
en.AdminUser=User name (letters, digits, . _ -):
en.AdminName=Your name (employees see it when you help them):
en.AdminPass=Password:
en.AdminPass2=Repeat the password:
en.ErrIp=Enter an IPv4 address such as 192.168.1.10.
en.ErrUser=The user name must be 3 to 32 letters, digits, dots, dashes or underscores.
en.ErrName=Enter your name (2 to 60 characters, no quotes).
en.ErrPass=The password needs at least 14 characters and 3 of: lowercase, uppercase, digit, symbol. It must not contain the user name.
en.ErrPass2=The two passwords are different.
en.SetupFailed=The first setup failed. Details:
en.OpenSheet=Open the setup sheet (two-factor code and next steps)
fr.IpTitle=Adresse du serveur
fr.IpDesc=L'adresse que les PC utiliseront pour joindre ce serveur.
fr.IpSub=Utilisez l'adresse IP fixe de ce PC sur le réseau de l'entreprise (réservation DHCP dans le routeur). Elle est écrite dans le certificat du serveur.
fr.IpLabel=Adresse IP de ce serveur :
fr.AdminTitle=Compte administrateur
fr.AdminDesc=Votre connexion IT EYES. Vous configurerez aussi un code à deux facteurs.
fr.AdminSub=Le mot de passe doit avoir au moins 14 caractères et 3 types parmi : minuscule, majuscule, chiffre, symbole.
fr.AdminUser=Nom d'utilisateur (lettres, chiffres, . _ -) :
fr.AdminName=Votre nom (visible par les employés quand vous les aidez) :
fr.AdminPass=Mot de passe :
fr.AdminPass2=Répétez le mot de passe :
fr.ErrIp=Saisissez une adresse IPv4, par exemple 192.168.1.10.
fr.ErrUser=Le nom d'utilisateur doit avoir 3 à 32 lettres, chiffres, points, tirets ou soulignés.
fr.ErrName=Saisissez votre nom (2 à 60 caractères, sans guillemets).
fr.ErrPass=Le mot de passe doit avoir au moins 14 caractères et 3 types parmi : minuscule, majuscule, chiffre, symbole. Il ne doit pas contenir le nom d'utilisateur.
fr.ErrPass2=Les deux mots de passe sont différents.
fr.SetupFailed=La première configuration a échoué. Détails :
fr.OpenSheet=Ouvrir la fiche de configuration (code à deux facteurs et étapes suivantes)

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{commonappdata}\IT EYES\logs"; Permissions: system-full admins-full
Name: "{commonappdata}\IT EYES\logs\server"; Permissions: system-full admins-full

[Icons]
Name: "{commonprograms}\IT EYES\IT EYES Server logs"; Filename: "{commonappdata}\IT EYES\logs\server"

[Run]
Filename: "{code:SheetPath}"; Description: "{cm:OpenSheet}"; Flags: postinstall shellexec skipifsilent nowait; Check: HasSheet

[UninstallRun]
Filename: "{app}\IT-EYES-Server-Service.exe"; Parameters: "stop"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "{app}\IT-EYES-Server-Service.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""IT EYES Server"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewall"

[Code]
var
  IpPage, AdminPage: TInputQueryWizardPage;
  Initialised: Boolean;
  Sheet: String;

function DataDir(): String;
begin
  Result := ExpandConstant('{commonappdata}\IT EYES\server');
end;

function SheetPath(Param: String): String;
begin
  Result := Sheet;
end;

function HasSheet(): Boolean;
begin
  Result := (Sheet <> '') and FileExists(Sheet);
end;

function DetectIp(): String;
var
  F: String;
  S: AnsiString;
  Rc: Integer;
begin
  Result := '';
  F := ExpandConstant('{tmp}\ip.txt');
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$c = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq ''Up'' } | Select-Object -First 1; if ($c) { [IO.File]::WriteAllText(''' + F + ''', $c.IPv4Address[0].IPAddress) }"',
    '', SW_HIDE, ewWaitUntilTerminated, Rc) then
    if LoadStringFromFile(F, S) then Result := Trim(String(S));
end;

function IsIPv4(S: String): Boolean;
var
  I, Dots, Num, Digits: Integer;
  C: Char;
begin
  Result := False;
  Dots := 0; Num := 0; Digits := 0;
  if (Length(S) < 7) or (Length(S) > 15) then Exit;
  for I := 1 to Length(S) do begin
    C := S[I];
    if C = '.' then begin
      if Digits = 0 then Exit;
      Dots := Dots + 1; Num := 0; Digits := 0;
    end else if (C >= '0') and (C <= '9') then begin
      Num := Num * 10 + (Ord(C) - Ord('0')); Digits := Digits + 1;
      if (Num > 255) or (Digits > 3) then Exit;
    end else Exit;
  end;
  Result := (Dots = 3) and (Digits > 0);
end;

function ValidUser(S: String): Boolean;
var
  I: Integer;
  C: Char;
begin
  Result := (Length(S) >= 3) and (Length(S) <= 32);
  for I := 1 to Length(S) do begin
    C := S[I];
    if not (((C >= 'a') and (C <= 'z')) or ((C >= 'A') and (C <= 'Z')) or ((C >= '0') and (C <= '9')) or (C = '.') or (C = '_') or (C = '-')) then Result := False;
  end;
end;

function ValidName(S: String): Boolean;
begin
  Result := (Length(Trim(S)) >= 2) and (Length(S) <= 60) and (Pos('"', S) = 0) and (Pos('%', S) = 0) and (Pos('^', S) = 0) and (Pos('&', S) = 0) and (Pos('|', S) = 0) and (Pos('<', S) = 0) and (Pos('>', S) = 0);
end;

function StrongPassword(P, U: String): Boolean;
var
  I, Lower, Upper, Digit, Sym, Classes: Integer;
  C: Char;
begin
  Lower := 0; Upper := 0; Digit := 0; Sym := 0;
  for I := 1 to Length(P) do begin
    C := P[I];
    if (C >= 'a') and (C <= 'z') then Lower := 1
    else if (C >= 'A') and (C <= 'Z') then Upper := 1
    else if (C >= '0') and (C <= '9') then Digit := 1
    else Sym := 1;
  end;
  Classes := Lower + Upper + Digit + Sym;
  Result := (Length(P) >= 14) and (Classes >= 3) and (Pos(Lowercase(U), Lowercase(P)) = 0);
end;

procedure InitializeWizard();
var
  Ip: String;
begin
  Initialised := FileExists(DataDir() + '\config.json');
  IpPage := CreateInputQueryPage(wpWelcome, CustomMessage('IpTitle'), CustomMessage('IpDesc'), CustomMessage('IpSub'));
  IpPage.Add(CustomMessage('IpLabel'), False);
  Ip := ExpandConstant('{param:IP|}');
  if Ip = '' then Ip := DetectIp();
  IpPage.Values[0] := Ip;
  AdminPage := CreateInputQueryPage(IpPage.ID, CustomMessage('AdminTitle'), CustomMessage('AdminDesc'), CustomMessage('AdminSub'));
  AdminPage.Add(CustomMessage('AdminUser'), False);
  AdminPage.Add(CustomMessage('AdminName'), False);
  AdminPage.Add(CustomMessage('AdminPass'), True);
  AdminPage.Add(CustomMessage('AdminPass2'), True);
  AdminPage.Values[0] := ExpandConstant('{param:ADMINUSER|admin}');
  AdminPage.Values[1] := ExpandConstant('{param:ADMINNAME|}');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := Initialised and ((PageID = IpPage.ID) or (PageID = AdminPage.ID));
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  // Silent installs take their values from the command line; the setup tool and InitializeSetup check them.
  if WizardSilent() then Exit;
  if CurPageID = IpPage.ID then begin
    if not IsIPv4(Trim(IpPage.Values[0])) then begin MsgBox(CustomMessage('ErrIp'), mbError, MB_OK); Result := False; end;
  end else if CurPageID = AdminPage.ID then begin
    if not ValidUser(AdminPage.Values[0]) then begin MsgBox(CustomMessage('ErrUser'), mbError, MB_OK); Result := False; end
    else if not ValidName(AdminPage.Values[1]) then begin MsgBox(CustomMessage('ErrName'), mbError, MB_OK); Result := False; end
    else if not StrongPassword(AdminPage.Values[2], AdminPage.Values[0]) then begin MsgBox(CustomMessage('ErrPass'), mbError, MB_OK); Result := False; end
    else if AdminPage.Values[2] <> AdminPage.Values[3] then begin MsgBox(CustomMessage('ErrPass2'), mbError, MB_OK); Result := False; end;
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
  // Upgrade: stop the running service (it also stops MeshCentral) so files can be replaced.
  if FileExists(ExpandConstant('{app}\IT-EYES-Server-Service.exe')) then begin
    RunHidden(ExpandConstant('{app}\IT-EYES-Server-Service.exe'), 'stop');
    Sleep(3000);
  end;
end;

function FirstSetup(): Boolean;
var
  Node, Cli, Ip, User, Name, PwFile, OutDir, LogFile, Owner, Params: String;
  Rc: Integer;
  OutText: AnsiString;
  Lines: TArrayOfString;
begin
  Result := True;
  if Initialised then Exit;
  Node := ExpandConstant('{app}\node.exe');
  Cli := ExpandConstant('{app}\app\cli.mjs');
  Ip := Trim(IpPage.Values[0]);
  User := AdminPage.Values[0];
  Name := AdminPage.Values[1];
  OutDir := ExpandConstant('{param:SETUPDIR|{userdesktop}\IT EYES setup}');
  LogFile := ExpandConstant('{tmp}\setup-out.txt');
  Owner := GetEnv('USERDOMAIN') + '\' + GetUserNameString();
  PwFile := ExpandConstant('{param:ADMINPASSFILE|}');
  if PwFile = '' then begin
    // Handed to the setup tool in a file only this installer can read; the tool deletes it at once.
    PwFile := ExpandConstant('{tmp}\admin-pw.txt');
    SetArrayLength(Lines, 1);
    Lines[0] := AdminPage.Values[2];
    SaveStringsToUTF8File(PwFile, Lines, False);
  end;
  if WizardSilent() and not IsIPv4(Ip) then begin Log('Silent install: give /IP='); Result := False; Exit; end;
  if not FileExists(PwFile) then Log('Password file not found: ' + PwFile) else Log('Password file found: ' + PwFile);
  Log('Setup tool: user=' + User + ' name=' + Name + ' ip=' + Ip + ' out=' + OutDir + ' owner=' + Owner);
  Params := '/C ""' + Node + '" "' + Cli + '" setup --ip ' + Ip + ' --name ' + GetComputerNameString() + ' --username "' + User + '" --display-name "' + Name +
    '" --password-file "' + PwFile + '" --out-dir "' + OutDir + '" --owner "' + Owner + '" > "' + LogFile + '" 2>&1"';
  if not Exec(ExpandConstant('{cmd}'), Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Rc) then Rc := -1;
  DeleteFile(ExpandConstant('{tmp}\admin-pw.txt'));
  if LoadStringFromFile(LogFile, OutText) then Log(String(OutText));
  if Rc <> 0 then begin
    Result := False;
    if not WizardSilent() then MsgBox(CustomMessage('SetupFailed') + #13#10#13#10 + String(OutText), mbError, MB_OK);
  end else
    Sheet := OutDir + '\IT EYES first setup.html';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Svc: String;
begin
  if CurStep = ssPostInstall then begin
    if not FirstSetup() then begin
      Log('First setup failed; the service is not started.');
      Exit;
    end;
    // LAN only: Windows Firewall allows the two ports from the local subnet, on Domain/Private networks.
    RunHidden(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="IT EYES Server"');
    RunHidden(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall add rule name="IT EYES Server" dir=in action=allow protocol=TCP localport=8443,4430 remoteip=localsubnet profile=domain,private');
    Svc := ExpandConstant('{app}\IT-EYES-Server-Service.exe');
    RunHidden(Svc, 'install');
    RunHidden(Svc, 'start');
  end;
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    Log('Data kept in ' + ExpandConstant('{commonappdata}\IT EYES\server') + ' (delete it by hand to remove everything).');
end;
