Unicode true
!include "MUI2.nsh"

!define APP_NAME "Emissor Fiscal"
!define APP_VERSION "1.0.0"
!define APP_EXE "EmissorFiscal.exe"
!ifndef PAYLOAD_DIR
!define PAYLOAD_DIR "..\staging"
!endif
!define ICON_PATH "..\bin\app.ico"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\release\Emissor-Fiscal-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Emissor Fiscal"
InstallDirRegKey HKCU "Software\EmissorFiscalWindows" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1046 "ProductName" "Emissor Fiscal Windows"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador Emissor Fiscal Windows ${APP_VERSION}"
VIAddVersionKey /LANG=1046 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1046 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1046 "LegalCopyright" "Copyright (c) 2026 David Ferreira"

!define MUI_ICON "${ICON_PATH}"
!define MUI_UNICON "${ICON_PATH}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Iniciar Emissor Fiscal agora"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Aplicativo Principal" SEC_MAIN
  ; Fecha instancias anteriores desta instalacao
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  nsExec::ExecToLog 'taskkill /F /IM "FiscalBridge.exe"'
  nsExec::ExecToLog 'powershell -NoProfile -Command "[System.Diagnostics.Process]::GetProcessesByName(''node'') | ForEach-Object { try { if ($_.MainModule.FileName -ieq ''$INSTDIR\runtime\node.exe'') { $_.Kill() } } catch {} }"'

  SetOutPath "$INSTDIR"
  File "${PAYLOAD_DIR}\EmissorFiscal.exe"
  File "${PAYLOAD_DIR}\LICENSE"
  File "${PAYLOAD_DIR}\README.md"
  File /oname=app.ico "${ICON_PATH}"

  SetOutPath "$INSTDIR\bin"
  File "${PAYLOAD_DIR}\bin\FiscalBridge.exe"
  File /oname=app.ico "${ICON_PATH}"

  SetOutPath "$INSTDIR\runtime"
  File "${PAYLOAD_DIR}\runtime\node.exe"

  SetOutPath "$INSTDIR\src\fiscal"
  File "${PAYLOAD_DIR}\src\fiscal\*"

  SetOutPath "$INSTDIR\src\server"
  File "${PAYLOAD_DIR}\src\server\*"

  SetOutPath "$INSTDIR\src\ui"
  File "${PAYLOAD_DIR}\src\ui\*"

  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Atalhos com icone oficial
  CreateDirectory "$SMPROGRAMS\Emissor Fiscal"
  CreateShortcut "$SMPROGRAMS\Emissor Fiscal\Emissor Fiscal.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\app.ico" 0
  CreateShortcut "$SMPROGRAMS\Emissor Fiscal\Desinstalar Emissor Fiscal.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\app.ico" 0
  CreateShortcut "$DESKTOP\Emissor Fiscal.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\app.ico" 0

  ; Registro no Painel de Controle (usuario atual)
  WriteRegStr HKCU "Software\EmissorFiscalWindows" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "DisplayIcon" "$INSTDIR\app.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "Publisher" "David Ferreira"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal" "InstallLocation" "$INSTDIR"
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  nsExec::ExecToLog 'taskkill /F /IM "FiscalBridge.exe"'
  nsExec::ExecToLog 'powershell -NoProfile -Command "[System.Diagnostics.Process]::GetProcessesByName(''node'') | ForEach-Object { try { if ($_.MainModule.FileName -ieq ''$INSTDIR\runtime\node.exe'') { $_.Kill() } } catch {} }"'

  Delete "$INSTDIR\EmissorFiscal.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\app.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\bin"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\src"
  ; Preserva intencionalmente $INSTDIR\data e $INSTDIR\Notas (banco, certificado A1 e notas emitidas)
  RMDir "$INSTDIR"

  Delete "$DESKTOP\Emissor Fiscal.lnk"
  Delete "$SMPROGRAMS\Emissor Fiscal\Emissor Fiscal.lnk"
  Delete "$SMPROGRAMS\Emissor Fiscal\Desinstalar Emissor Fiscal.lnk"
  RMDir "$SMPROGRAMS\Emissor Fiscal"

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EmissorFiscal"
  DeleteRegKey HKCU "Software\EmissorFiscalWindows"
SectionEnd
