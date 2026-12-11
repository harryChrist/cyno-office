import { BOARD_ANY_DOMAIN, BOARD_NETWORK_LIMITS, BOARD_SECRET_NAME_PATTERN, boardDomainSchema, type Board } from "@cyno/shared";
import { useState, type FormEvent } from "react";
import { api } from "../../api/client";
import { useAsyncAction } from "../../ui/useAsyncAction";
import { ErrorText, Field, Modal } from "../../ui/widgets";

/** Os endereços digitados (um por linha, ou separados por vírgula ou espaço), já normalizados; erro no primeiro inválido. */
export function parseDomainList(text: string): { domains: string[] } | { error: string } {
  const domains: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    if (!raw.trim()) continue;
    const parsed = boardDomainSchema.safeParse(raw);
    if (!parsed.success) return { error: `“${raw}” não é um endereço válido: use um domínio como api.clickup.com, um IP ou * para qualquer site.` };
    if (!domains.includes(parsed.data)) domains.push(parsed.data);
  }
  if (domains.length > BOARD_NETWORK_LIMITS.domains) return { error: `Até ${BOARD_NETWORK_LIMITS.domains} endereços por quadro.` };
  return { domains };
}

/**
 * Internet e segredos do quadro (só o dono): ligada, a página busca dados com `Quadro.fetch` pelo servidor do Cyno, nos
 * endereços liberados; os segredos ficam no servidor e a página só escreve `{{secret:NOME}}`. O valor de um segredo
 * nunca volta para a tela: dá para trocar ou apagar, não para ver.
 */
export function NetworkDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const [enabled, setEnabled] = useState(Boolean(board.network));
  const [domainsText, setDomainsText] = useState((board.network?.domains ?? []).join("\n"));
  const network = useAsyncAction();
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const saveNetwork = async (event: FormEvent) => {
    event.preventDefault();
    setSavedNote(null);
    const parsed = parseDomainList(domainsText);
    if ("error" in parsed) {
      await network.run(() => Promise.reject(new Error(parsed.error)));
      return;
    }
    if (enabled && parsed.domains.length === 0) {
      await network.run(() => Promise.reject(new Error("Escreva pelo menos um endereço (ou * para qualquer site).")));
      return;
    }
    const done = await network.run(() => api.setBoardNetwork(board.id, { enabled, domains: parsed.domains }));
    if (done) {
      setDomainsText(parsed.domains.join("\n"));
      setSavedNote(enabled ? "Internet ligada." : "Internet desligada.");
    }
  };

  return (
    <Modal title="Internet e segredos" onClose={onClose} testId="quadro-network-dialog">
      <div className="quadro-form">
        <p className="quadro-network__intro">
          Ligada, a página deste quadro pode carregar arquivos dos endereços abaixo (scripts, estilos, fontes, vídeos, iframes), falar direto com eles e buscar dados com <code>Quadro.fetch</code>, que
          passa pelo servidor do Cyno e é o único caminho dos segredos. Vale também no link público, no arquivo baixado e no PDF, mas lá sem os segredos.
        </p>
        <form className="quadro-form" onSubmit={(event) => void saveNetwork(event)}>
          <label className="quadro-network__toggle">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} data-testid="quadro-network-enabled" />
            Internet neste quadro
          </label>
          <Field label="Endereços liberados" hint={`Um por linha: api.clickup.com (vale também para os subdomínios), um IP, ou ${BOARD_ANY_DOMAIN} para qualquer site. Com ${BOARD_ANY_DOMAIN}, a rede local só funciona listada pelo nome.`}>
            {(props) => <textarea {...props} className="ui-input" rows={4} value={domainsText} disabled={!enabled} placeholder="api.clickup.com" onChange={(event) => setDomainsText(event.target.value)} data-testid="quadro-network-domains" />}
          </Field>
          <ErrorText>{network.error}</ErrorText>
          <div className="ui-actions">
            {savedNote && !network.pending && (
              <span className="quadro-network__saved" role="status">
                {savedNote}
              </span>
            )}
            <button type="submit" className="ui-button" disabled={network.pending} data-testid="quadro-network-save">
              {network.pending ? "Salvando…" : "Salvar internet"}
            </button>
          </div>
        </form>
        <SecretsSection board={board} />
        <div className="ui-actions">
          <button type="button" className="ui-button ui-button--secondary" onClick={onClose} data-testid="quadro-network-close">
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Segredos: nome e valor. A lista mostra só os nomes; trocar é guardar de novo com o mesmo nome. */
function SecretsSection({ board }: { board: Board }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const save = useAsyncAction();
  const remove = useAsyncAction();
  const names = board.secretNames ?? [];
  const nameOk = BOARD_SECRET_NAME_PATTERN.test(name.trim());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!nameOk || !value) return;
    const done = await save.run(() => api.setBoardSecret(board.id, name.trim(), value));
    if (done) {
      setName("");
      setValue("");
    }
  };

  return (
    <section className="quadro-network__secrets" aria-labelledby="quadro-secrets-title">
      <h3 id="quadro-secrets-title" className="quadro-network__title">
        Segredos
      </h3>
      <p className="quadro-network__hint">
        Tokens e senhas de API. A página escreve <code>{"{{secret:NOME}}"}</code> num cabeçalho, na URL ou no corpo, e o servidor troca pelo valor na hora de buscar: a página nunca vê o segredo.
      </p>
      {names.length > 0 ? (
        <ul className="quadro-network__list" data-testid="quadro-secrets-list">
          {names.map((secret) => (
            <li key={secret} className="quadro-network__item">
              <code>{`{{secret:${secret}}}`}</code>
              <span className="quadro-network__actions">
                <button type="button" className="ui-button ui-button--secondary ui-button--small" onClick={() => setName(secret)} data-testid={`quadro-secret-replace-${secret}`}>
                  Trocar
                </button>
                <button
                  type="button"
                  className="ui-button ui-button--secondary ui-button--small"
                  disabled={remove.pending}
                  onClick={() => void remove.run(() => api.deleteBoardSecret(board.id, secret))}
                  data-testid={`quadro-secret-delete-${secret}`}
                >
                  Apagar
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="quadro-network__hint">Nenhum segredo guardado.</p>
      )}
      <ErrorText>{remove.error}</ErrorText>
      <form className="quadro-network__new" onSubmit={(event) => void submit(event)}>
        <Field label="Nome" hint="Letras, números, - e _ (ex.: clickup).">
          {(props) => <input {...props} className="ui-input" value={name} maxLength={40} autoComplete="off" spellCheck={false} onChange={(event) => setName(event.target.value)} data-testid="quadro-secret-name" />}
        </Field>
        <Field label="Valor">
          {(props) => <input {...props} type="password" className="ui-input" value={value} maxLength={BOARD_NETWORK_LIMITS.secretValueChars} autoComplete="new-password" onChange={(event) => setValue(event.target.value)} data-testid="quadro-secret-value" />}
        </Field>
        <ErrorText>{save.error}</ErrorText>
        <div className="ui-actions">
          <button type="submit" className="ui-button" disabled={!nameOk || !value || save.pending} data-testid="quadro-secret-save">
            {save.pending ? "Guardando…" : names.includes(name.trim()) ? "Trocar o segredo" : "Guardar segredo"}
          </button>
        </div>
      </form>
    </section>
  );
}
