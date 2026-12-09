; Ganchos extras do instalador NSIS (tauri.conf.json > bundle.windows.nsis.installerHooks).
;
; 1) Arquivos web antigos: o Vite gera nomes com hash (index-AbC123.js) que mudam a cada build, e o instalador só
;    sobrescreve/apaga os arquivos da versão atual. Sem limpar, cada versão deixa para trás os da anterior (e a pasta
;    resources sobrava até depois de desinstalar). Só mexe em resources\web e resources\server, que são do próprio app,
;    e ao instalar só numa pasta onde o app já esteve (o executável principal existe).
;
; 2) Desinstalar: a caixa "apagar os dados do aplicativo" do Tauri só apaga as pastas do WebView (app.cyno.office).
;    Os workspaces, as conversas e a senha do Cyno ficam em %LOCALAPPDATA%\CynoOffice (a mesma pasta do programa: o
;    desinstalador só apaga os arquivos que instalou e tenta remover a pasta sem recursão, então data e backups ficam).
;    Quando a caixa está marcada (e não é uma atualização: nela o desinstalador antigo roda por baixo e os dados NUNCA
;    podem ser apagados), pergunta de forma explícita se apaga também essa pasta. O padrão do botão é "Não" (e no modo
;    silencioso nada é apagado).
;
; 3) Componentes que o app baixou (o navegador do Cyno, em %LOCALAPPDATA%\CynoOffice\componentes): saem ao desinstalar,
;    nunca numa atualização. Não são dados do usuário e o app baixa de novo se for reinstalado.
;
; CYNO_DATA_ROOT e CYNO_ASK_DEFAULT só existem para o teste do gancho com uma pasta temporária.

!ifndef CYNO_DATA_ROOT
  !define CYNO_DATA_ROOT "$LOCALAPPDATA\CynoOffice"
!endif
!ifndef CYNO_ASK_DEFAULT
  !define CYNO_ASK_DEFAULT IDNO
!endif

!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    RMDir /r "$INSTDIR\resources\web"
    RMDir /r "$INSTDIR\resources\server"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Sobras de arquivos web com hash de versões anteriores (numa atualização o instalador novo cuida disso).
  ${If} $UpdateMode <> 1
    RMDir /r "$INSTDIR\resources\web"
    RMDir /r "$INSTDIR\resources\server"
    RMDir "$INSTDIR\resources"
    RMDir /r "${CYNO_DATA_ROOT}\componentes"
    RMDir "${CYNO_DATA_ROOT}"
    RMDir "$INSTDIR"
  ${EndIf}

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
