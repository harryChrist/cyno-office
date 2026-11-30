import { COMMAND_LIMITS, type Agent, type AgentCommand } from "@cyno/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, describeError } from "../../api/client";
import { useNavStore } from "../../store/navStore";
import { useOfficeStore } from "../../store/officeStore";
import { AvatarSprite } from "../../ui/AvatarSprite";
import { copyText } from "../../ui/clipboard";
import {
  COMMANDS_PER_CARD,
  COMMANDS_POLL_MS,
  commandDurationText,
  commandHeadline,
  commandStatusText,
  commandTimeText,
  commandTone,
  filterCommands,
  groupByAgent,
  sinceText,
  type AgentCommandGroup,
} from "./scriptsView";
import "./scripts.css";

const BADGE_TONES = { live: "busy", ok: "success", danger: "danger" } as const;

/**
 * Lê os comandos de terminal dos agentes e relê de tempos em tempos enquanto a página está aberta. O servidor devolve os
 * mais novos primeiro; a leitura nova substitui a anterior (um comando "rodando" vira "terminou" no lugar).
 */
function useCommands(workspaceId: string | undefined): { commands: AgentCommand[] | null; error: string | null } {
  const [state, setState] = useState<{ workspaceId: string; commands: AgentCommand[] | null; error: string | null }>({ workspaceId: "", commands: null, error: null });
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const read = async () => {
      try {
        const response = await api.listCommands(COMMAND_LIMITS.maxLimit);
        if (alive) setState({ workspaceId, commands: response.commands, error: null });
      } catch (error) {
        if (alive) setState((current) => ({ workspaceId, commands: current.workspaceId === workspaceId ? current.commands : null, error: describeError(error) }));
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), COMMANDS_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [workspaceId]);
  // Dados de outro workspace não valem para este.
  return state.workspaceId === workspaceId ? { commands: state.commands, error: state.error } : { commands: null, error: null };
}

function CommandRow({ command, now }: { command: AgentCommand; now: number }) {
  const [copied, setCopied] = useState(false);
  const tone = commandTone(command.status);
  const duration = commandDurationText(command);
  const copy = useCallback(() => {
    void copyText(command.command).then((ok) => {
      setCopied(ok);
      window.setTimeout(() => setCopied(false), 1800);
    });
  }, [command.command]);
  return (
    <li>
      <details className="cmd-row" data-testid="commands-row" data-command-id={command.id} data-status={command.status}>
        <summary className="cmd-row__summary">
          <span className={`cmd-dot cmd-dot--${tone}`} aria-hidden="true" />
          <code className="cmd-row__command">{commandHeadline(command.command)}</code>
          <span className="cmd-row__meta">
            {command.subagent && <span className="cmd-row__sub">subagente</span>}
            <span className="cmd-row__time">{commandTimeText(command.at, now)}</span>
            <span className={`ui-badge ui-badge--${BADGE_TONES[tone]}`}>
              {commandStatusText(command.status)}
              {duration ? ` · ${duration}` : ""}
            </span>
          </span>
        </summary>
        <div className="cmd-row__body">
          <div className="cmd-row__block">
            <pre className="cmd-code" data-testid="commands-full">
              {command.command}
            </pre>
            <button type="button" className="ui-button ui-button--secondary ui-button--small" onClick={copy} data-testid="commands-copy">
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
          {command.output ? (
            <pre className="cmd-code cmd-code--output" data-testid="commands-output">
              {command.output}
            </pre>
          ) : (
            <p className="cmd-row__none">{command.status === "running" ? "Ainda sem resposta." : "Sem saída guardada."}</p>
          )}
        </div>
      </details>
    </li>
  );
}

function AgentCard({ group, agent, now }: { group: AgentCommandGroup; agent: Agent | undefined; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? group.commands : group.commands.slice(0, COMMANDS_PER_CARD);
  const hidden = group.commands.length - shown.length;
  return (
    <section className="cmd-card" aria-label={`Comandos de ${group.agentName}`} data-testid="commands-card" data-agent-id={group.agentId}>
      <header className="cmd-card__head">
        <span className="cmd-card__avatar" aria-hidden="true">
          {agent ? <AvatarSprite avatar={agent.avatar} seedId={agent.id} size={44} framing="head" /> : <span className="cmd-card__initial">{group.agentName.slice(0, 1).toUpperCase()}</span>}
          {group.running > 0 && <span className="cmd-card__live" />}
        </span>
        <div className="cmd-card__who">
          <h3 className="cmd-card__name">{group.agentName}</h3>
          <p className="cmd-card__role">{agent?.role ?? "Agente"}</p>
        </div>
        <div className="cmd-card__stats">
          {group.running > 0 && <span className="ui-badge ui-badge--busy">{group.running} rodando</span>}
          {group.errors > 0 && <span className="ui-badge ui-badge--danger">{group.errors} com erro</span>}
          <span className="cmd-card__count">
            {group.commands.length} {group.commands.length === 1 ? "comando" : "comandos"} · {sinceText(group.lastAt, now)}
          </span>
        </div>
      </header>
      <ul className="cmd-list">
        {shown.map((command) => (
          <CommandRow key={command.id} command={command} now={now} />
        ))}
      </ul>
      {(hidden > 0 || all) && group.commands.length > COMMANDS_PER_CARD && (
        <button type="button" className="cmd-card__more" onClick={() => setAll((value) => !value)} data-testid="commands-more">
          {all ? "Ver menos" : `Ver mais ${hidden}`}
        </button>
      )}
    </section>
  );
}

/**
 * Página "Scripts dos agentes": os comandos de terminal que cada agente rodou, um cartão por agente (foto, função,
 * contagens e os comandos mais recentes). Clicar num comando abre ele inteiro e um trecho da saída. Só registro, lido do
 * log de trabalho: nada ao vivo e nada para parar (o comando roda dentro da CLI do agente). Atualiza sozinha.
 */
export function ScriptsPage() {
  const workspaceId = useNavStore((state) => state.workspaceId);
  const office = useOfficeStore((state) => state.office);
  const { commands, error } = useCommands(workspaceId ?? undefined);
  const [text, setText] = useState("");
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const officeAgents = office?.agents;
  const agents = useMemo(() => new Map((officeAgents ?? []).map((agent) => [agent.id, agent] as const)), [officeAgents]);
  const groups = useMemo(() => groupByAgent(filterCommands(commands ?? [], { text, onlyErrors })), [commands, text, onlyErrors]);
  const total = commands?.length ?? 0;

  return (
    <section className="page page--scripts page--fill" aria-labelledby="page-title-scripts" data-testid="scripts-page">
      <header className="page__header page__header--row scripts-header">
        <div className="page__heading">
          <h2 className="page__title" id="page-title-scripts">
            Scripts dos agentes
          </h2>
          <p className="page__subtitle">Os comandos de terminal que cada agente rodou, do mais recente para o mais antigo. Só registro: o comando roda dentro da CLI do agente.</p>
        </div>
        <div className="cmd-tools">
          <input
            type="search"
            className="cmd-tools__search"
            placeholder="Buscar comando, saída ou agente"
            aria-label="Buscar nos comandos"
            value={text}
            onChange={(event) => setText(event.target.value)}
            data-testid="commands-search"
          />
          <label className="cmd-tools__check">
            <input type="checkbox" checked={onlyErrors} onChange={(event) => setOnlyErrors(event.target.checked)} data-testid="commands-errors" />
            <span>Só com erro</span>
          </label>
        </div>
      </header>
      {error && commands === null && (
        <p className="page__empty" role="alert">
          Não deu para carregar os comandos: {error}
        </p>
      )}
      {commands === null && !error && <p className="page__empty">Carregando os comandos…</p>}
      {commands !== null && groups.length === 0 && (
        <p className="page__empty" data-testid="commands-empty">
          {total === 0 ? "Nenhum comando de terminal ainda. Quando um agente rodar um comando, ele aparece aqui." : "Nenhum comando com esse filtro."}
        </p>
      )}
      {groups.length > 0 && (
        <div className="cmd-grid" data-testid="commands-list">
          {groups.map((group) => (
            <AgentCard key={group.agentId} group={group} agent={agents.get(group.agentId)} now={now} />
          ))}
        </div>
      )}
    </section>
  );
}
