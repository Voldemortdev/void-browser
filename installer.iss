; Makes the Void setup file with Inno Setup (https://jrsoftware.org).
; build.ps1 runs this and passes AppVersion.
#ifndef AppVersion
  #error Run build.ps1 instead of this file.
#endif

[Setup]
AppId={{7C1E6A52-0B5D-4E0B-9C5E-3D1F0A6B8E41}
AppName=Void
AppVersion={#AppVersion}
AppVerName=Void {#AppVersion}
AppPublisher=Noor Butt
AppCopyright=Copyright (c) 2026 Noor Butt
; For the current user only, so no administrator rights are needed.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Void
DisableProgramGroupPage=yes
DisableDirPage=auto
LicenseFile=LICENSE
SetupIconFile=app\logo.ico
UninstallDisplayIcon={app}\Void.exe
UninstallDisplayName=Void
OutputDir=dist
OutputBaseFilename=Void-{#AppVersion}-setup
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
Compression=lzma2/normal
SolidCompression=yes
LZMANumBlockThreads=2
WizardStyle=modern
CloseApplications=yes
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Void setup

[Tasks]
Name: desktopicon; Description: "Add Void to the Desktop"

[InstallDelete]
; Clear the old program code when updating.
Type: filesandordirs; Name: "{app}\resources\app"

[Files]
Source: "dist\Void\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Void"; Filename: "{app}\Void.exe"
Name: "{autodesktop}\Void"; Filename: "{app}\Void.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Void.exe"; Description: "Open Void"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if (Step = usPostUninstall) and not UninstallSilent then
    if MsgBox('Also delete your Void password and settings?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\void-browser'), True, True, True);
      DelTree(ExpandConstant('{localappdata}\void-browser-temp'), True, True, True);
    end;
end;
