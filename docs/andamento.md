# Andamento do trabalho

Onde o trabalho parou, o que falta e o que já foi decidido. Atualizado em 08/12/2026, branch `windows-app`.
O que mudou em cada entrega fica no [CHANGELOG](../CHANGELOG.md); como usar, em [usando-o-escritorio](usando-o-escritorio.md).

## Testado no app instalado no Windows

- Tela **Preparando o Cyno**: aparece quando falta o navegador, baixa e confere o arquivo. Navegador e `uv` baixados pelo próprio app, inclusive numa rede que inspeciona o HTTPS.
- Página **Navegador**: o Chromium do Cyno abre sites.
- **Maestro**: o terminal liga e responde.
- **Pacote leve** (09/12/2026, com pacotes de teste postos à mão): o app subiu pelo pacote mais novo, voltou sozinho ao anterior quando o pacote estava quebrado, e o comando de reiniciar trocou o servidor sem fechar a janela. **Falta ver o caminho real**: baixar um pacote publicado pelo GitHub.
- **Duas contas do Antigravity ao mesmo tempo não dá no Windows** (09/12/2026): o `agy` guarda um login só no Gerenciador de Credenciais. A troca manual dele (guardar e restaurar o login) fica para depois de um teste com a segunda conta.
- **Chat do Cyno**: mostra uma imagem que já estava na Mídia de um workspace (`show_workspace_media`).
- O servidor do app encerra sozinho se o programa que o abriu cair.
- **Copiar o link** de um arquivo do Cyno: colado no navegador do computador, abriu sem pedir senha (08/12/2026).

## Testado só fora do app instalado

- Imagem **nova** criada num workspace chegando sozinha ao chat do Cyno: turno completo com motor falso e navegador real.
- Download e uso do `git` e do `ffmpeg` do catálogo: pelo código do app (no computador de teste eles já existiam, então o app instalado não os baixa lá).
- Comandos para copiar no Linux e no Mac: só testes automáticos; a tela nunca foi vista nesses sistemas.
- **Conta do motor por agente** (campo Conta no formulário do agente, 09/12/2026): só testes automáticos, com a CLI falsa. Falta ver um agente subir com uma conta extra de verdade, inclusive o Maestro no terminal interativo.

## Pendências

### App no Windows

- **Links, seletor de pastas e notificações** no app: corrigidos (os comandos nativos eram recusados). Testado no app gerado, com dados descartáveis: link e `window.open` abrem janela do app. No app instalado, abrir uma imagem em outra aba abriu uma janela do app, já logada (08/12/2026). Falta ver: um endereço de fora abrir no navegador, o seletor de pastas e uma notificação.
- **Apps da Biblioteca**: ainda não instalam no Windows (receitas e runtimes só têm alvos de Linux). O `uv` usa a própria lista de certificados: numa rede que inspeciona o HTTPS, instalar o Python pode falhar (não testado; a saída provável é mandar o `uv` usar os certificados do sistema).
- **Desinstalação** apagando a pasta `componentes`: o gancho do instalador foi escrito, mas não testado.

### Entrega e publicação

- **CI nunca rodou na `windows-app`** (só roda em `dev`, `main` e pull requests): nada disso passou pelos testes em Linux.
- **Atualizador**: o par de chaves foi gerado (09/12/2026) e a chave pública está em `tauri.conf.json`. A privada e a senha ficam só com o dono. Falta criar os segredos `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` no GitHub, rodar o workflow `desktop.yml` e publicar o rascunho: sem release publicada, o link de download do README e o atualizador não funcionam. O app instalado hoje foi gerado sem essa chave e não se atualiza sozinho: quem o tem precisa reinstalar uma vez.
- Instalador sem certificado pago: o Windows mostra o aviso do SmartScreen.

### Testes no Windows

Investigados em 08/12/2026. A última suíte completa, **antes** das correções, teve 5968 passando e 97 falhando. As causas eram: testes presos ao Linux (script de shell, caminho com `/`, `/dev/null`, quebra de linha), navegador de teste ausente, lentidão com a máquina cheia e quatro defeitos do app (corrigidos, ver CHANGELOG). Os arquivos corrigidos passam rodados à parte; **a suíte completa não foi rodada de novo** e nada disso passou no CI (Linux).

- Com a máquina cheia, testes de git (atualizador, versão), navegador e terminais ainda podem estourar o prazo: rodar de novo com `--no-file-parallelism`.
- Os testes de navegador precisam do Chromium: `PLAYWRIGHT_BROWSERS_PATH` apontando para a pasta `componentes` do app resolve.
- Pulados no Windows: o que depende de link simbólico, permissão de arquivo, `/proc` (Hermes), script de shell das receitas do Linux e ferramenta de App com `#!`.

### Possíveis defeitos no Windows, ainda não confirmados

- Motor instalado como `.cmd` (por exemplo pelo `npm install -g`, como OpenClaw): a checagem de versão e o turno usam `spawn`/`execFile` sem o `cmd.exe`, que o Node recusa (`EINVAL`).

### Terminais no Windows

Fechar um terminal derrubava o processo inteiro (0xC0000374) quando outro abria ou fechava junto. A saída está em `engines/terminals/node-pty.ts`: conpty.dll do pacote, encerrar pela árvore de processos e só soltar o console depois. Ao atualizar o `@lydell/node-pty`, conferir se isso ainda é preciso. No app instalado com essa mudança, o Maestro ligou e respondeu (08/12/2026); falta ver a troca de modelo e o desligar e ligar.

### Planejado e não começado

- Entregas das equipes aparecendo no chat do Cyno.
- Prévia de CSV e planilha, limpeza dos arquivos temporários, "Baixar tudo" e aviso no desinstalador.
- Ideia em aberto: o Cyno no Claude Code pedir imagem gerada a um motor que gera imagem.

## Decisões

- **O app de Windows se atualiza pela `main`** (09/12/2026): pacote leve (servidor + tela) publicado a cada push com CI verde, sem instalador. A `main` só recebe o que o dono manda, e o que vai para ela chega a quem usa o app. Falta publicar o primeiro instalador 1.0.1, que é o primeiro a saber receber os pacotes: a 1.0.0 publicada não sabe.

- **Conta do motor por agente** (09/12/2026): vale para Claude Code e Antigravity; sem escolha, a conta padrão. No Windows o `agy` guarda um login só (no Gerenciador de Credenciais), então os agentes do Antigravity ficam sempre na padrão, e entrar numa conta extra dele troca o login da padrão (a tela avisa antes).
- O Cyno usa **só o próprio Chromium**, nunca o Chrome ou o Edge do computador.
- **Docker fica fora** do plano de dependências (o `Dockerfile` continua no repositório).
- Os programas que o Cyno usa ficam em `packages/server/src/platform/components/catalog.json`: no Windows o app baixa (sha256 fixado), no Linux e no Mac mostra o comando para copiar. O app nunca roda esses comandos.
- Arquivos: o que é entrega vai para uma biblioteca dentro do app; a pasta de trabalho é interna.
- **Link copiado de um anexo abre sem senha** (decisão de 08/12/2026), mas só neste computador, por 24 horas e até o app reiniciar. Qualquer programa ou pessoa neste computador com o link vê o arquivo.
- **Workspace excluído é excluído**: ao atualizar de uma versão antiga (que guardava `excluidos/` para sempre), o que está lá há mais de 7 dias é apagado na primeira abertura. É o esperado (decisão de 08/12/2026). O resto dos dados da `main` é preservado (testado com dados de exemplo).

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
