Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"

!define PRODUCT "Santa Scan"
!define VERSION "1.0.0"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SantaScan"
!ifdef ALLUSERS
  RequestExecutionLevel admin
  InstallDir "$PROGRAMFILES64\Santa Scan"
  !define ROOT HKLM
  OutFile "..\release\SantaScan-1.0.0-Windows-x64-Empresa-Setup.exe"
!else
  RequestExecutionLevel user
  InstallDir "$LOCALAPPDATA\Programs\Santa Scan"
  !define ROOT HKCU
  OutFile "..\release\SantaScan-1.0.0-Windows-x64-Setup.exe"
!endif

Name "${PRODUCT} ${VERSION}"
BrandingText "Santa Print · Santa Scan"
SetCompressor /SOLID lzma
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1046 "ProductName" "Santa Scan"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador Santa Scan Windows 64 bits"
VIAddVersionKey /LANG=1046 "FileVersion" "1.0.0"
VIAddVersionKey /LANG=1046 "LegalCopyright" "Santa Print"
!define MUI_ICON "bin\SantaScan.ico"
!define MUI_UNICON "bin\SantaScan.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\SantaScan.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir Santa Scan"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Este instalador requer Windows de 64 bits."
    SetErrorLevel 10
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "O Santa Scan requer Windows 10 ou Windows 11."
    SetErrorLevel 10
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 528040
    MessageBox MB_ICONSTOP "Instale o Microsoft .NET Framework 4.8 ou superior e execute novamente. https://dotnet.microsoft.com/download/dotnet-framework/net48"
    SetErrorLevel 11
    Abort
  ${EndIf}
  !ifdef ALLUSERS
    SetShellVarContext all
  !else
    SetShellVarContext current
  !endif
FunctionEnd

Section "Santa Scan" SEC_MAIN
  SetOutPath "$INSTDIR"
  File "bin\SantaScan.exe"
  File "SantaScan.exe.config"
  File "bin\SantaScan.ico"
  File /oname=LEIA-ME.txt "..\docs\INSTALACAO-WINDOWS.txt"
  CreateDirectory "$SMPROGRAMS\Santa Scan"
  CreateShortcut "$SMPROGRAMS\Santa Scan\Santa Scan.lnk" "$INSTDIR\SantaScan.exe" "" "$INSTDIR\SantaScan.ico"
  CreateShortcut "$SMPROGRAMS\Santa Scan\Configuração e diagnóstico.lnk" "$INSTDIR\SantaScan.exe" "--settings" "$INSTDIR\SantaScan.ico"
  CreateShortcut "$DESKTOP\Santa Scan.lnk" "$INSTDIR\SantaScan.exe" "" "$INSTDIR\SantaScan.ico"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "DisplayName" "Santa Scan"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "Publisher" "Santa Print"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\SantaScan.exe"
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Desinstalar.exe$\"'
  WriteRegStr ${ROOT} "${UNINSTALL_KEY}" "QuietUninstallString" '$\"$INSTDIR\Desinstalar.exe$\" /S'
  WriteRegDWORD ${ROOT} "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD ${ROOT} "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Function un.onInit
  SetRegView 64
  !ifdef ALLUSERS
    SetShellVarContext all
  !else
    SetShellVarContext current
  !endif
FunctionEnd

Section "Uninstall"
  ; Remove only installed files. Documents and browser data are never removed.
  Delete "$INSTDIR\SantaScan.exe"
  Delete "$INSTDIR\SantaScan.exe.config"
  Delete "$INSTDIR\SantaScan.ico"
  Delete "$INSTDIR\LEIA-ME.txt"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\Santa Scan.lnk"
  Delete "$SMPROGRAMS\Santa Scan\Santa Scan.lnk"
  Delete "$SMPROGRAMS\Santa Scan\Configuração e diagnóstico.lnk"
  RMDir "$SMPROGRAMS\Santa Scan"
  DeleteRegKey ${ROOT} "${UNINSTALL_KEY}"
SectionEnd
