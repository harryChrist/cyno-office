; Ganchos extras do instalador NSIS (tauri.conf.json > bundle.windows.nsis.installerHooks).
;
; Desinstalar: a caixa "apagar os dados do aplicativo" do Tauri só apaga as pastas do WebView (app.cyno.office).
; Os workspaces, as conversas e a senha do Cyno ficam em %LOCALAPPDATA%\CynoOffice. Quando a caixa está marcada
; (e não é uma atualização: nela o desinstalador antigo roda por baixo e os dados NUNCA podem ser apagados), pergunta de
; forma explícita se apaga também essa pasta. O padrão do botão é "Não" (e no modo silencioso nada é apagado).
;
; CYNO_DATA_ROOT e CYNO_ASK_DEFAULT só existem para o teste do gancho com uma pasta temporária.

!ifndef CYNO_DATA_ROOT
  !define CYNO_DATA_ROOT "$LOCALAPPDATA\CynoOffice"
!endif
!ifndef CYNO_ASK_DEFAULT
  !define CYNO_ASK_DEFAULT IDNO
!endif

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIf} ${FileExists} "${CYNO_DATA_ROOT}\*.*"
    Push $0
    ${If} $LANGUAGE = 1046
      StrCpy $0 "Apagar também os seus dados do Cyno Office?$\r$\n$\r$\nIsso remove seus workspaces, conversas, a senha de acesso e os backups, na pasta:$\r$\n${CYNO_DATA_ROOT}$\r$\n$\r$\nNão dá para desfazer."
    ${Else}
      StrCpy $0 "Also delete your Cyno Office data?$\r$\n$\r$\nThis removes your workspaces, conversations, access password and backups, in the folder:$\r$\n${CYNO_DATA_ROOT}$\r$\n$\r$\nThis cannot be undone."
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$0" /SD ${CYNO_ASK_DEFAULT} IDNO +2
    RmDir /r "${CYNO_DATA_ROOT}"
    Pop $0
  ${EndIf}
!macroend