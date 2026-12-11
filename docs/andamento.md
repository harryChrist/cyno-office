# Andamento do trabalho

Onde o trabalho parou, o que falta e o que já foi decidido. Atualizado em 10/12/2026, branch `windows-app`.
O que mudou em cada entrega fica no [CHANGELOG](../CHANGELOG.md); como usar, em [usando-o-escritorio](usando-o-escritorio.md).

## Testado no app instalado no Windows

- Tela **Preparando o Cyno**: aparece quando falta o navegador, baixa e confere o arquivo. Navegador e `uv` baixados pelo próprio app, inclusive numa rede que inspeciona o HTTPS.
- Página **Navegador**: o Chromium do Cyno abre sites.
- **Maestro**: o terminal liga e responde.
- **Pacote leve** (09/12/2026, com pacotes de teste postos à mão): o app subiu pelo pacote mais novo, voltou sozinho ao anterior quando o pacote estava quebrado, e o comando de reiniciar trocou o servidor sem fechar a janela. **Falta ver o caminho real**: baixar um pacote publicado pelo GitHub.
- **Troca de contas do Antigravity no Windows** (10/12/2026, pelo código, com o Gerenciador de Credenciais de verdade e o login do dono guardado antes em `cyno-office-backup:antigravity`): sem a credencial `gemini:antigravity` o `agy` mostra "You are currently not signed in" e oferece o login Google; com ela de volta o Cyno viu o login, guardou na conta e a marcou em uso; "Usar esta" trocou nos dois sentidos (2 a 3 s cada); a conta em uso não se apaga; apagar a outra levou junto o login guardado dela. Depois o dono entrou com duas contas Google de verdade numa instância de teste pelo código e trocou entre elas sem problema. **Falta ver no app instalado.**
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
- **Apagar conta extra do Antigravity** dava "O servidor teve um problema" (10/12/2026): o `agy` da janela Entrar (vivo por 60 s depois de fechada) segurava logs na pasta da conta. Agora o Apagar encerra essa sessão antes, tenta de novo por alguns instantes e, se ainda travar, diz que um programa usa a pasta. Testado pelo código no Windows (10/12/2026): com o `agy` do login segurando 6 arquivos, o Apagar respondeu em 1,7 s e a pasta sumiu. Falta ver no app instalado.
- **Entrar numa conta do Antigravity com agentes dele trabalhando**: o `agy` de um agente que renova o login nesse meio-tempo pode gravar o login antigo de volta, e o Cyno o tomaria pelo login novo. Não visto; por ora, entrar com os agentes do Antigravity parados.
- **Cópia de segurança do login do Antigravity** feita no teste de 10/12/2026 (`cyno-office-backup:antigravity` no Gerenciador de Credenciais): apagar depois que a troca for vista no app instalado.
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

- **Conta do motor por agente** (09/12/2026): vale para Claude Code e Antigravity; sem escolha, a conta em uso do motor. No Windows o `agy` guarda um login só (no Gerenciador de Credenciais), então os agentes do Antigravity usam todos a conta em uso, sem escolha por agente.
- **Troca de contas do Antigravity no Windows** (10/12/2026): o Cyno guarda uma cópia do login de cada conta no próprio Gerenciador de Credenciais (`cyno-office:antigravity:<conta>`) e põe a da conta escolhida em `gemini:antigravity`; o segredo nunca passa pelo servidor (o PowerShell copia de uma credencial para a outra). Entrar em qualquer conta dele guarda o login em uso e o tira do lugar, para o `agy` pedir login; se a janela fechar sem login, o anterior volta. A conta em uso não pode ser apagada.
- **Internet nos quadros** (11/12/2026): o dono quer quadros que puxem dados de APIs ao vivo, com o próprio token. Com a internet ligada, a CSP da página libera os endereços escolhidos para scripts, estilos, fontes, mídia, iframes e conexões diretas (também no link, no arquivo baixado e no PDF, que só busca o que a regra libera); `Quadro.fetch` vai pela tela ao servidor, que busca só nos endereços liberados e troca `{{secret:NOME}}` pelo segredo guardado em `boards/<id>/secrets.json` (fora do índice e dos eventos). Pelo servidor porque a maioria das APIs (ClickUp inclusive) recusa chamada direta do navegador (CORS) e para o token nunca ir para o link público ou o arquivo baixado. Banco de dados direto (Postgres, MySQL) ainda não: precisaria de fontes de dados no servidor.
- **Versão do produto** (11/12/2026): fica no `package.json` da raiz (1.0.2) e vai no `app-version.json` de cada pacote; a tela mostra essa, e a do instalador (`tauri.conf.json`) só vale para pacotes antigos e para o `minShell`.
- **Poda dos testes** (11/12/2026): o dono achou o CI lento demais (5 min 35 s só nos testes). Saíram os testes das ferramentas de dev, das migrações antigas, do atualizador por git e do fluxo do Freebuff, e os 40 arquivos mais pesados ficaram só com o caminho principal de cada recurso e os testes de segurança e de perda de dados (364 testes a menos, uns 20% do tempo). **Ficaram sem teste:** pausar um projeto em conjunto e o texto de status dele, o teto de memória da conversa do Cyno e a regra de ele nunca renovar a conversa sozinho, as conversas antigas do Cyno que dividem um processo, e a regra do Remote Control por workspace ("escolher o mesmo que o padrão volta ao padrão").
- **Remote Control por workspace** (10/12/2026): a chave da plataforma é o padrão; cada workspace pode ligar ou desligar o do próprio Maestro. Escolher o mesmo que o padrão apaga a escolha (volta a seguir a plataforma). Vale na hora: o Maestro do outro jeito reinicia quando livre.
- **Maestro na pasta "Cyno" do app do Claude** (10/12/2026): o app do Claude agrupa as sessões do Remote Control pelo nome do repositório do GitHub no `origin` do git (testado: sem git, sem `origin`, endereço fora do GitHub ou nome com espaço caem em "Nenhuma pasta"; o repositório não precisa existir). Com o Remote Control ligado, a pasta do Maestro vira um repositório vazio com `origin` `https://github.com/cyno_office/Cyno.git` (dono com `_`, que o GitHub não aceita) e `info/exclude` com `*`. Uma pasta só para os Maestros de todos os workspaces, escolha do dono.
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
