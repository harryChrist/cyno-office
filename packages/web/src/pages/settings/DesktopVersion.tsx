import type { VersionResponse } from "@cyno/shared";
import { useState } from "react";
import { restartDesktopApp } from "../../desktop/desktopBridge";
import { useVersionStore } from "../../store/versionStore";
import { ErrorText } from "../../ui/widgets";
import { commitLine, lastCheckedText } from "../../version/versionView";
import { OptionHead, StateBadge } from "./SettingsOption";

/**
 * "Versão e atualizações" no app de Windows: o app baixa a versão nova sozinho e ela vale no próximo reinício. Aqui o
 * dono vê o que roda, procura agora e reinicia quando quiser.
 */
export function DesktopVersion({ data }: { data: VersionResponse }) {
  const checking = useVersionStore((state) => state.checking);
  const check = useVersionStore((state) => state.check);
  const error = useVersionStore((state) => state.error);
  const [restart, setRestart] = useState<{ going: boolean; error: string | null }>({ going: false, error: null });
  const { version, check: state, update } = data;
  const busy = checking || state.checking || update.job?.state === "running";
  const status = update.restartNeeded ? "Pronta para reiniciar" : busy ? "Procurando…" : state.status === "unavailable" ? "Não deu para atualizar" : state.status === "none" ? "Ainda não verificado" : "Em dia";
  const detail = update.job?.state === "failed" ? update.job.message : state.reason;

  const apply = () => {
    setRestart({ going: true, error: null });
    restartDesktopApp().catch((failure: unknown) => setRestart({ going: false, error: failure instanceof Error ? failure.message : String(failure) }));
  };

  return (
    <div className="settings__groups version" data-testid="settings-version">
      <section className="settings__card" data-testid="settings-version-desktop">
        <OptionHead
          title="Versão instalada"
          line="O app baixa as versões novas sozinho. Elas valem quando ele reinicia."
          seal="plataforma"
          state={<StateBadge tone={update.restartNeeded ? "warn" : "value"}>{status}</StateBadge>}
        />
        <p className="settings__card-hint">{version.label}</p>
        {detail && <p className="settings__notice">{detail}</p>}
        <div className="version__toolbar">
          {update.restartNeeded ? (
            <button type="button" className="ui-button" disabled={restart.going} aria-busy={restart.going} onClick={apply} data-testid="settings-version-restart-now">
              {restart.going ? "Reiniciando…" : "Reiniciar agora"}
            </button>
          ) : (
            <button type="button" className="ui-button ui-button--secondary ui-button--small" disabled={busy} aria-busy={busy} onClick={() => void check()} data-testid="settings-version-check-now">
              {busy ? "Verificando…" : "Verificar agora"}
            </button>
          )}
          <span className="version__when" role="status">
            {lastCheckedText(state)}
          </span>
        </div>
        {update.restartNeeded && <p className="version__warning">Reiniciar interrompe o que os agentes estiverem fazendo agora.</p>}
        <ErrorText testId="settings-version-error">{restart.error ?? error}</ErrorText>
        {update.restartNeeded && state.commits && state.commits.length > 0 && (
          <div className="version__news">
            <h5 className="version__news-title">O que mudou</h5>
            <ul className="version__commits">
              {state.commits.map((commit) => (
                <li key={commit.hash} className="version__commit">
                  <span className="version__commit-subject">{commitLine(commit).subject}</span>
                  <span className="version__commit-meta">{commitLine(commit).meta}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
