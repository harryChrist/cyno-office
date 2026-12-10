import { REMOTE_CONTROL_PATH, type RemoteControlSettingResponse } from "@cyno/shared";
import { useEffect, useRef, useState } from "react";
import { describeError, requestJson } from "../../api/client";
import { useAsyncAction } from "../../ui/useAsyncAction";
import { ErrorText } from "../../ui/widgets";
import { OptionHead, SettingSwitch } from "./SettingsOption";

/**
 * Seção da plataforma "Remote Control": a sessão do Maestro (Claude Code) aparece no app do Claude e em claude.ai/code, e dá para
 * continuar a mesma conversa de lá. É um recurso do Claude Code: o Antigravity e os outros motores não têm. Padrão: desligado;
 * sem escolha sua, vale o `MAESTRO_REMOTE_CONTROL` do `.env`. Vale na próxima vez que o terminal do Maestro subir.
 */
export function RemoteControlSettings() {
  const [data, setData] = useState<RemoteControlSettingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const reset = useAsyncAction();

  useEffect(() => {
    alive.current = true;
    requestJson<RemoteControlSettingResponse>(REMOTE_CONTROL_PATH).then(
      (next) => alive.current && setData(next),
      (caught: unknown) => alive.current && setError(describeError(caught)),
    );
    return () => {
      alive.current = false;
    };
  }, []);

  if (!data) {
    return (
      <div className="settings__groups">
        <ErrorText testId="settings-remote-error">{error}</ErrorText>
        {!error && (
          <p className="settings__card-hint" role="status">
            Lendo se o Remote Control está ligado…
          </p>
        )}
      </div>
    );
  }

  const set = async (enabled: boolean) => {
    const next = await requestJson<RemoteControlSettingResponse>(REMOTE_CONTROL_PATH, { method: "PUT", body: { enabled } });
    if (alive.current) setData(next);
    return next;
  };
  const backToDefault = async () => {
    const next = await reset.run(() => requestJson<RemoteControlSettingResponse>(REMOTE_CONTROL_PATH, { method: "DELETE" }));
    if (next && alive.current) setData(next);
  };
  return (
    <div className="settings__groups" data-testid="settings-remote">
      <section className="settings__card">
        <OptionHead title="Remote Control (só no Claude Code)" seal="plataforma" line="Continue a conversa do Maestro pelo app do Claude ou em claude.ai/code." />
        <details className="settings__more">
          <summary>Como funciona</summary>
          <p>
            É um recurso do Claude Code: o Antigravity e os outros motores não têm Remote Control. Ligado, o terminal do Maestro (Claude Code) abre com o Remote Control e a mesma conversa aparece no app do Claude e em claude.ai/code. O Cyno ainda não tem: ele
            conversa por um processo sem terminal interativo, que não aceita Remote Control.{" "}
            {data.source === "env" ? `Agora vale o padrão do servidor (${data.envDefault ? "ligado" : "desligado"} pelo .env).` : `Você escolheu; o padrão do servidor (.env) é ${data.envDefault ? "ligado" : "desligado"}.`}
          </p>
        </details>
        <SettingSwitch
          title="Remote Control nos Maestros"
          line="É o padrão: cada workspace pode ligar ou desligar o Maestro dele em Modelos e Maestro. Vale na hora (o Maestro reinicia quando estiver livre)."
          seal="plataforma"
          checked={data.enabled}
          inherited={data.source === "env"}
          onToggle={set}
          testId="settings-remote-switch"
        />
        {data.source === "owner" && (
          <div>
            <button type="button" className="ui-button ui-button--secondary ui-button--small" onClick={() => void backToDefault()} disabled={reset.pending} data-testid="settings-remote-reset">
              Voltar ao padrão do servidor
            </button>
            <ErrorText>{reset.error}</ErrorText>
          </div>
        )}
      </section>
    </div>
  );
}
