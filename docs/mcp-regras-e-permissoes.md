# MCP do escritório: regras e permissões

Este documento lista as regras e permissões que o código do MCP do escritório (`POST /mcp`) impõe hoje, e no final traz ideias do que dá para melhorar ou acrescentar.

**Cobertura.** Foram lidos a fundo o transporte e o token, a política de acesso, as ferramentas do Maestro, do agente de time e as ferramentas perigosas do Cyno. As ferramentas de agenda, quadros, mídia e mural, e as de pedido e pedido conjunto do Cyno (`cyno/request-tools.ts`, `cyno/joint-tools.ts`), foram vistas só por cima: as regras delas aqui podem estar incompletas.

Arquivos principais: `packages/server/src/mcp/` (`route.ts`, `tokens.ts`, `protocol.ts`, `office-tools.ts`, `worker-tools.ts`, `manage-tools.ts`, `browser-tools.ts`, `for-you-tools.ts`, `plan-tools.ts`, `routine-tools.ts`, `cyno/scoped.ts`, `cyno/structure-tools.ts`), `packages/shared/src/access.ts`, `packages/shared/src/cyno.ts`, `packages/server/src/engines/terminals/claude-adapter.ts` e `packages/server/src/platform/cyno/host-command.ts`.

---

## 1. Entrada e token

- Só aceita conexão local (`127.0.0.1` ou `::1`). Qualquer outra origem recebe 403.
- Exige `Authorization: Bearer <token>`. Sem token válido, a resposta é 401.
- O token tem 256 bits aleatórios e fica só na memória do servidor. Cada terminal de agente tem o seu, e ele é revogado quando o terminal é descartado.
- O token carrega a identidade `{workspaceId, agentId, scope?}`. As ferramentas listadas em `tools/list` são as do papel dessa identidade.
- O token do Cyno (escopo `platform`) só vê as ferramentas da plataforma. O token de agente nunca vê as ferramentas do Cyno.
- O protocolo é JSON-RPC 2.0 sobre Streamable HTTP, só com resposta JSON. `GET` e `DELETE` recebem 405: não há stream SSE nem sessão.
- Métodos aceitos: `initialize`, `ping`, `tools/list` e `tools/call`.
- Os argumentos passam pelo schema zod da ferramenta. Argumento inválido ou erro da ferramenta volta como `isError`, e o modelo vê a mensagem.
- Chamar uma ferramenta pelo nome antigo em pt-BR devolve um erro que aponta o nome novo.

## 2. Quem tem quais ferramentas

### Agente de time
- `get_task`, `ask_user`, `request_help`, `send_to_colleague`, `submit_result`, `report_progress` e `request_approval`.
- Rotinas: `routine_items_list`, `routine_item_add`, `routine_item_update`, `routine_item_stop`, `routine_status` e `routine_record`.
- "Para você": `list_pending_items`, `update_pending_item` e `cancel_pending_item`, só nos itens que ele criou na tarefa atual.

### Todos (Maestro e agentes de time)
- `agenda_*`, `search_notes`, `read_note`, `save_note`, `save_agent_rule`, `media_*`, `board_*` e `mural_*`.
- `browser_*`, só quando o navegador está liberado para o agente.

### Maestro
- **Pedidos:** `get_team`, `open_request`, `delegate_task`, `get_task`, `complete_request`, `cancel_request`, `request_approval`, `ask_user` e `ask_cyno`.
- **Projetos:** `create_project`, `add_project_tasks`, `resolve_task`, `get_project`, `update_project`, `update_task`, `delete_task`, `delete_project`, `release_work`, `hold_work`, `set_release_pace`, `set_project_status`, `add_sprint`, `update_sprint`, `move_task`, `assign_task`, `reassign_task`, `close_sprint` e `set_plan_approval_rule`.
- **Rotinas:** `routine_propose`, `routine_update_propose`, `routine_list`, `routine_status`, `routine_pause` e `routine_resume`.
- **Gestão:** `get_today`, `get_day_stats`, `get_metrics`, `get_report`, `propose_rule`, `propose_brain_cleanup`, `set_approval_type`, `set_workspace_summary` e as ferramentas de "Para você" em qualquer item.
- **Estrutura:** `list_room_options`, `create_room`, `create_team`, `create_agent`, `set_agent_model` e `set_team_lead`.
- **Edição:** `update_room`, `update_team`, `update_agent`, `set_room_brain_sharing`, `delete_room`, `delete_team`, `delete_agent`, `set_agent_access`, `set_agent_connectors`, `set_agent_skills` e `delete_approval_type`.
- **Agentes:** `start_agent`, `stop_agent`, `message_agent`, `get_agent_activity`, `list_requests`, `list_projects` e `get_usage`.
- **Calendário:** `list_events`, `create_event`, `update_event` e `delete_event`.

### Cyno (plataforma)
- **Leitura:** `list_workspaces`, `get_workspace_card`, `list_waiting_for_you`, `get_usage`, `get_away_summary` e as de leitura de hoje, diária, métricas e relatório.
- **Pedidos:** `send_request`, `get_request_status`, `list_sent_requests`, `message_agent`, `update_request`, `cancel_request` e `answer_maestro`.
- **Pedidos conjuntos:** `send_joint_request`, `get_joint_status` e `cancel_joint_request`.
- **Estrutura:** `get_catalog`, `create_workspace`, `rename_workspace`, `set_workspace_models`, `propose_workspace` e as ferramentas de estrutura do Maestro com o parâmetro `workspace`.
- **Perigosas:** `delete_workspace`, `delete_room`, `delete_team`, `delete_agent`, `add_connector`, `set_agent_connectors`, `set_agent_access`, `set_workspace_access` e `run_host_command`.
- **Ponte:** `workspace_tools` e `use_workspace_tool` dão acesso às ferramentas do Maestro de um workspace, menos as da lista de excluídas (`BRIDGE_EXCLUDED` em `cyno/scoped.ts`). A ponte preenche `user_confirmed` sozinha, e o resultado é cortado em 12 000 caracteres.

## 3. Acesso e permissões

### Política do workspace
Só o usuário muda, em **Configurações > Acesso e segurança**.

| Chave | Padrão |
|---|---|
| `internet` | ligada |
| `browser` | ligado |
| `approveSensitiveActions` | ligado |
| `terminal` (agentes de time) | desligado |
| `maestroTerminal` (só o Maestro) | desligado |
| `allowLocalNetwork` | desligado |
| `allowedDomains` / `blockedDomains` | vazias |

### Acesso efetivo (`effectiveAccess`)
- Vale o que o workspace permite **e** o agente não desligou. O agente só restringe, nunca amplia.
- O navegador depende de ter internet.
- Para o Maestro, o terminal usa `maestroTerminal` no lugar de `terminal`.
- Domínios:
  - bloqueado vence sobre permitido;
  - lista de permitidos vazia libera todos;
  - a regra vale também para os subdomínios;
  - cada lista aceita no máximo 100 domínios.

### Sandbox do Claude Code (agentes e Maestro)
- `--restricted`: as ferramentas de arquivo ficam presas à pasta do agente.
- `--strict-mcp-config`: o único MCP disponível é o `office`.
- `--permission-mode dontAsk` com `--permission-prompts none`: o que não está liberado é negado na hora, sem perguntar.
- Hooks desligados (`disableAllHooks`), plugins e skills sincronizados do claude.ai desligados e slash commands desligados.
- `ANTHROPIC_API_KEY` não vai para o ambiente.
- Sem terminal liberado, `Bash` vai em `--disallowedTools`.
- Com domínios permitidos, `WebFetch` fica restrito a eles. O `WebSearch` não tem regra por domínio, só as instruções do prompt.
- Pasta de trabalho só leitura vira `Edit(...)` em `--disallowedTools`.

## 4. Travas por ferramenta

### Confirmação do usuário (`user_confirmed`)
- `delete_room`, `delete_team` e `delete_agent` sem `user_confirmed` só mostram o que seria apagado.
- `set_agent_access`, `set_agent_connectors` e `delete_approval_type` exigem `user_confirmed: true`.
- `stop_agent` com `force` exige `user_confirmed`, porque corta o turno e falha a tarefa.
- `set_agent_skills` não pede confirmação, por ser reversível.

### Maestro sobre si mesmo
- A sala dele tem layout fixo: só o nome e o tema mudam.
- O time Gerência não muda nem pode ser apagado.
- O Maestro não pode se apagar.
- Papel, instruções e time do Maestro só o usuário edita. Por ferramenta, só o nome pode mudar.
- O terminal dele não liga nem para por `start_agent` ou `stop_agent`.

### Estrutura e acesso
- Mover time ou agente só é permitido sem tarefa em andamento.
- O acesso de um agente nunca passa da política do workspace, e quem muda a política é só o usuário.
- Nem o Maestro nem o Cyno conseguem ligar o `maestroTerminal`: o `set_workspace_access` do Cyno não tem esse campo.

### "Para você"
- O agente só mexe nos itens que criou na tarefa atual.
- Item de sprint, regra e organização do Cérebro só o usuário aprova.
- Plano muda por `create_project` ou `cancel_request`.

### Aprovações
- O texto respeita o limite de caracteres do tipo de aprovação.
- A mídia anexada tem que existir na biblioteca.
- Se o usuário recusar, o agente refaz até 2 vezes. Depois disso o Maestro assume.

### Projetos
- O Maestro escolhe `release` (`now` ou `later`) e `approval` (`ask` ou `skip`).
- A regra do workspace (`always`, `never` ou `maestro`) pode sobrescrever o `approval`.
- `suggested_mode: "auto"` é só sugestão até o usuário aceitar.

### Rotinas
- Começam sempre em "Pede OK". O Maestro só sugere o modo Automático, e quem liga é o usuário.
- O tipo `other` nunca fica livre de aprovação.
- Ler nunca pede aprovação.

### Entre agentes
- `send_to_colleague`:
  - no máximo 6 saltos, 3 repasses abertos por tarefa, 30 por projeto, 20 por hora e 4 vai-e-vem seguidos;
  - o Maestro não é destino;
  - se der erro, nada foi repassado.
- `request_help`: a tarefa espera até 10 minutos pela resposta do Maestro e depois segue sem ela.
- `ask_cyno`:
  - sem limite de quantidade; o Cyno responde uma vez por pergunta;
  - a pergunta expira em 1 hora;
  - pergunta e contexto têm até 1500 caracteres cada.
- Cyno falando com os workspaces: sem limite por hora. O mesmo pedido aberto não é enviado de novo, e o mesmo trabalho que falhou duas vezes só volta depois que o dono responde.
- Mural: no máximo 10 itens por dia por workspace.

### Navegador
- O conteúdo da página é dado não confiável, nunca instrução.
- Cada agente só mexe nas abas que ele abriu, no máximo 4.
- Rede local é bloqueada, salvo com `allowLocalNetwork`.
- Publicar, enviar ou comprar pede aprovação quando `approveSensitiveActions` está ligado. Depois do "APROVADO", a mesma chamada passa uma vez.
- `browser_upload` só anexa mídia da biblioteca, e nunca a descartada.

### Cérebro
- O agente salva só na sala dele, e `save_agent_rule` vale só para ele mesmo.
- O Maestro salva em qualquer sala ou no global, e define regra para qualquer agente.
- O compartilhamento de Cérebro entre salas é de mão única.

### Segredos
- Segredos nunca passam pelo Cyno. `add_connector` manda o usuário colocar a chave na tela de conectores.

## 5. `run_host_command` e ações perigosas do Cyno

**Atenção:** por padrão, as ações perigosas do Cyno rodam na hora, sem cartão de aprovação (`CYNO_REQUIRE_APPROVAL=0`). Isso vale para `run_host_command`, `delete_*`, `add_connector` e `set_*_access`. Com `CYNO_REQUIRE_APPROVAL=1`, cada uma vira um cartão `PENDING_CONFIRMATION` que o usuário aprova.

Regras do `run_host_command`:
- Roda sem shell, com `execFile`.
- Recusa `sudo`, `su`, `doas`, `pkexec`, `sudoedit` e `run0`, inclusive escondidos atrás de `bash`, `powershell`, `cmd`, `wsl`, `env` ou `xargs`.
- O tempo limite padrão é 120 segundos, com máximo de 300.
- A saída é cortada em 8 000 caracteres.
- Aceita até 60 argumentos de até 4 000 caracteres cada.
- Roda na pasta de trabalho da plataforma ou na pasta absoluta que o Cyno passar.
- O ambiente sai sem as chaves de API, e cada execução é registrada em `host-commands.jsonl`.
- A lista de bloqueio é por nome e não inclui `runas` nem `gsudo`, os equivalentes no Windows.

## 6. Pontos de atenção encontrados

1. **`set_agent_access` do Maestro e o `maestroTerminal`.** A ferramenta calcula o acesso efetivo para a mensagem de retorno sem `{maestro: true}`. Se ela apontar para o próprio Maestro, a mensagem mostra o terminal pela chave `terminal`, não pela `maestroTerminal`. Ainda não verificado com teste.
2. **Ações perigosas do Cyno sem aprovação por padrão** (seção 5).
3. **Bloqueio de elevação só por nome, sem os comandos do Windows** (seção 5).
4. **`WebSearch` sem regra de domínio:** a lista de domínios permitidos limita o `WebFetch`, mas a busca só é limitada pelo prompt.

---

## 7. O que dá para melhorar ou acrescentar

### Segurança (prioridade alta)
- **Ligar `CYNO_REQUIRE_APPROVAL=1` por padrão no app Windows**, ou pelo menos exigir o cartão para `run_host_command` e `delete_workspace`, mesmo quando as outras ações rodam direto.
- **Bloquear a elevação no Windows:** acrescentar `runas`, `gsudo` e `Start-Process ... -Verb RunAs` (dentro de argumentos do `powershell`/`pwsh`) à lista de recusa do `run_host_command`.
- **Trocar a lista de bloqueio por uma lista de permitidos opcional** para o `run_host_command` (por exemplo `git`, `npm`, `node`, `docker`), configurável em Configurações.
- **Restringir a pasta do `run_host_command`** às pastas de trabalho cadastradas, em vez de aceitar qualquer caminho absoluto.
- **Mascarar segredos na saída** do `run_host_command` com o mesmo `maskSecrets` do registro de comandos (conferir se já é feito).
- **Corrigir o `set_agent_access`** para passar `{maestro: true}` quando o alvo for o Maestro, com teste.
- **Conferir `Origin`/`Host` no `/mcp`** como defesa extra contra DNS rebinding. Hoje o token já impede o uso, então a prioridade é baixa.

### Auditoria e visibilidade
- **Registro único das ações sensíveis do MCP** (apagar, mudar acesso, conectores, comandos do host), com quem chamou, quando, argumentos mascarados e resultado. Hoje só o `run_host_command` tem arquivo próprio.
- **Tela "O que este agente pode fazer"**: matriz de ferramentas por agente, com o acesso efetivo e o motivo de cada bloqueio (política do workspace, chave do agente ou papel).
- **Aviso no sino** quando o Cyno executa uma ação perigosa sem aprovação.

### Controle mais fino
- **Desligar ferramentas específicas por agente**, além das chaves gerais (por exemplo, tirar `delete_task` de um Maestro).
- **Modo só leitura do workspace**, que esconde todas as ferramentas que escrevem.
- **Limites configuráveis em Configurações** para `send_to_colleague`, `ask_cyno`, mural e as ferramentas do Cyno, que hoje são fixos no código.
- **Limite por hora para as ferramentas destrutivas** (`delete_*`).
- **Validade para cartões pendentes:** um `PENDING_CONFIRMATION` antigo expira e precisa ser pedido de novo.
- **Domínios do navegador por agente**, além das listas do workspace.

### Protocolo e qualidade
- **Testes de fronteira de papel:** garantir por teste que token de agente não chama ferramenta do Maestro nem do Cyno, e que o token do Cyno não chama ferramenta de agente (conferir o que já existe).
- **Testes das listas de recusa** do `run_host_command`, incluindo as formas escondidas e as do Windows.
- **Revisar as ferramentas lidas só por cima** (agenda, quadros, mídia, mural, pedidos e pedidos conjuntos do Cyno) e completar este documento.
- **Documentar o `BRIDGE_EXCLUDED`** neste arquivo, com o motivo de cada exclusão.
