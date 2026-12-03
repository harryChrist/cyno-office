import { useEffect } from "react";
import { useComponentsStore } from "../../store/componentsStore";
import { ErrorText } from "../../ui/widgets";
import { ComponentRow } from "../../system/ComponentRow";
import { OptionHead } from "./SettingsOption";

/** Configurações › Sistema › Componentes: os programas que o Cyno usa, com o botão de baixar ou o comando para rodar. */
export function ComponentsSettings() {
  const components = useComponentsStore((state) => state.components);
  const checking = useComponentsStore((state) => state.checking);
  const error = useComponentsStore((state) => state.error);
  useEffect(() => {
    void useComponentsStore.getState().refresh(true);
  }, []);
  return (
    <div className="settings__groups">
      <div className="settings__card settings__card--wide">
        <OptionHead title="Programas que o Cyno usa" line="O que ele baixa fica na pasta dele. Comandos ele só mostra: quem roda é você." seal="plataforma" />
        {components === null ? (
          <p className="settings__card-hint" role="status">
            Conferindo…
          </p>
        ) : components.length === 0 ? (
          <p className="settings__card-hint">Neste sistema não há nada para conferir.</p>
        ) : (
          components.map((component) => (
            <ComponentRow key={component.id} component={component}>
              {component.method === "download" && (component.state === "missing" || component.state === "error") && (
                <button type="button" className="ui-button ui-button--small prepare__engines" onClick={() => void useComponentsStore.getState().install([component.id])} data-testid={`components-download-${component.id}`}>
                  {component.state === "error" ? "Tentar de novo" : "Baixar"}
                </button>
              )}
            </ComponentRow>
          ))
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <div>
          <button type="button" className="ui-button ui-button--secondary" onClick={() => void useComponentsStore.getState().refresh(true)} disabled={checking} data-testid="components-recheck">
            {checking ? "Conferindo…" : "Conferir de novo"}
          </button>
        </div>
      </div>
    </div>
  );
}
