; IT EYES Admin installer (Inno Setup 6). Build: ISCC /DAppVersion=1.0.0 installer\admin.iss

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define Stage "..\build\stage\admin"
#define AdminExe "IT EYES Admin.exe"

[Setup]
AppId={{3C8A5F21-0D4B-4F7E-9B61-2E5D7A8C4F03}
AppName=IT EYES Admin
AppVersion={#AppVersion}
AppVerName=IT EYES Admin {#AppVersion}
AppPublisher=IT EYES
DefaultDirName={autopf}\IT EYES\Admin
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\build\installers
OutputBaseFilename=IT-EYES-Admin-Setup-{#AppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=yes
UninstallDisplayName=IT EYES Admin
UninstallDisplayIcon={app}\{#AdminExe}
VersionInfoVersion={#AppVersion}

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{commonprograms}\IT EYES Admin"; Filename: "{app}\{#AdminExe}"
Name: "{commondesktop}\IT EYES Admin"; Filename: "{app}\{#AdminExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AdminExe}"; Description: "{cm:LaunchProgram,IT EYES Admin}"; Flags: nowait postinstall skipifsilent runasoriginaluser
