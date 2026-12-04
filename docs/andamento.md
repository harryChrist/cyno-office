# Andamento do trabalho

Onde o trabalho parou, o que falta e o que já foi decidido. Atualizado em 04/12/2026, branch `windows-app`.
O que mudou em cada entrega fica no [CHANGELOG](../CHANGELOG.md); como usar, em [usando-o-escritorio](usando-o-escritorio.md).

## Testado no app instalado no Windows

- Tela **Preparando o Cyno**: aparece quando falta o navegador, baixa e confere o arquivo. Navegador e `uv` baixados pelo próprio app, inclusive numa rede que inspeciona o HTTPS.
- Página **Navegador**: o Chromium do Cyno abre sites.
- **Maestro**: o terminal liga e responde.
- **Chat do Cyno**: mostra uma imagem que já estava na Mídia de um workspace (`show_workspace_media`).
- O servidor do app encerra sozinho se o programa que o abriu cair.

## Testado só fora do app instalado

- Imagem **nova** criada num workspace chegando sozinha ao chat do Cyno: turno completo com motor falso e navegador real.
- Download e uso do `git` e do `ffmpeg` do catálogo: pelo código do app (no computador de teste eles já existiam, então o app instalado não os baixa lá).
- Comandos para copiar no Linux e no Mac: só testes automáticos; a tela nunca foi vista nesses sistemas.

## Pendências

### App no Windows

- **Abrir em outra aba** um arquivo do chat: não testado. Pelo código, provavelmente não faz nada: falta a permissão `shell:allow-open` na casca Tauri.
- **Apps da Biblioteca**: ainda não instalam no Windows (receitas e runtimes só têm alvos de Linux). O `uv` usa a própria lista de certificados: numa rede que inspeciona o HTTPS, instalar o Python pode falhar (não testado; a saída provável é mandar o `uv` usar os certificados do sistema).
- **Desinstalação** apagando a pasta `componentes`: o gancho do instalador foi escrito, mas não testado.

### Entrega e publicação

- **CI nunca rodou na `windows-app`** (só roda em `dev`, `main` e pull requests): nada disso passou pelos testes em Linux.
- **Atualizador**: `pubkey` em `tauri.conf.json` ainda é `REPLACE_WITH_PUBLIC_KEY`. A chave é gerada e guardada pelo dono (passo a passo no topo de `.github/workflows/desktop.yml`). Não há release publicada, e o link de download do README depende dela.
- Instalador sem certificado pago: o Windows mostra o aviso do SmartScreen.

### Testes no Windows

Suíte completa rodada em 04/12/2026, antes das correções de terminal: 420 falhas em 6150. Tipos de falha:

- tempo esgotado (o limite local é de 5 s; no CI é de 20 s);
- links simbólicos (o Windows só cria com o modo de desenvolvedor);
- testes que esperam caminhos e permissões de arquivo do Linux;
- navegador ausente na máquina de teste;
- testes desatualizados: `config.test.ts` ainda espera o Remote Control ligado por padrão (desde 30/11 vem desligado); `maestro-pty-flow.test.ts` espera que o terminal do workspace ligue o do Maestro, que hoje é uma opção separada;
- sem diagnóstico: o login de motor em `engine-login.test.ts`, o multiplicador de modelo em `freebuff/terminal.test.ts` e boa parte das comparações de valor.

Os testes do terminal do Maestro passam no Windows depois das correções. A suíte completa no Windows deixa o snapshot de `reports.test.ts` alterado e arquivos `.pid` soltos na raiz do repositório: conferir `git status` depois.

### Planejado e não começado

- Entregas das equipes aparecendo no chat do Cyno.
- Prévia de CSV e planilha, limpeza dos arquivos temporários, "Baixar tudo" e aviso no desinstalador.
- Ideia em aberto: o Cyno no Claude Code pedir imagem gerada a um motor que gera imagem.

## Decisões

- O Cyno usa **só o próprio Chromium**, nunca o Chrome ou o Edge do computador.
- **Docker fica fora** do plano de dependências (o `Dockerfile` continua no repositório).
- Os programas que o Cyno usa ficam em `packages/server/src/platform/components/catalog.json`: no Windows o app baixa (sha256 fixado), no Linux e no Mac mostra o comando para copiar. O app nunca roda esses comandos.
- Arquivos: o que é entrega vai para uma biblioteca dentro do app; a pasta de trabalho é interna.

## Como retomar

```bash
npm install
npm run typecheck
```

Instalador do Windows:

```bash
npm run build -w @cyno/web
node packages/desktop/scripts/build-resources.mjs --platform win32-x64
cd packages/desktop && npm run tauri build
```

O instalador sai em `packages/desktop/src-tauri/target/release/bundle/nsis/`. O comando termina com erro por falta da chave de assinatura do atualizador, mas o instalador é gerado.

Rodando pelo código-fonte numa rede que inspeciona o HTTPS, inicie com `NODE_USE_SYSTEM_CA=1`.
