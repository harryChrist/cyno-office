import type { EngineStatus } from "@cyno/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { CynoPet } from "../pages/cyno/CynoPet";
import { useComponentsStore } from "../store/componentsStore";
import { useNavStore } from "../store/navStore";
import { ComponentRow } from "./ComponentRow";
import { engineSummary, needsPreparing, prepareStep } from "./prepareView";
import "./prepare.css";

/**
 * Ao abrir o app: se falta algo necessário (o navegador do Cyno), a tela "Preparando o Cyno" mostra o necessário e os
 * recomendados, baixa o que o dono pedir ou mostra o comando para ele rodar. "Continuar sem" abre o app mesmo assim.
 */
export function PrepareCyno() {
  const open = useComponentsStore((state) => state.open);
  const components = useComponentsStore((state) => state.components);
  useEffect(() => {
    void useComponentsStore.getState().boot();
  }, []);
  if (!open || !components) return null;
  return <PrepareDialog />;
}

function PrepareDialog() {
  const components = useComponentsStore((state) => state.components) ?? [];
  const unchecked = useComponentsStore((state) => state.unchecked);
  const checking = useComponentsStore((state) => state.checking);
  const error = useComponentsStore((state) => state.error);
  const { installPending, toggle, refresh, dismiss } = useComponentsStore.getState();
  const ref = useRef<HTMLDialogElement>(null);
  const [engines, setEngines] = useState<EngineStatus[] | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .getEngineStatus()
      .then((response) => alive && setEngines(response.engines))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const step = prepareStep(components, unchecked);
  const missingRequired = needsPreparing(components);
  const required = components.filter((component) => component.level === "required");
  const recommended = components.filter((component) => component.level === "recommended");
  const runsCommand = components.some((component) => component.state === "missing" && component.method === "command");
  const engine = engines ? engineSummary(engines) : null;
  const openEngines = () => {
    dismiss();
    useNavStore.getState().go("configuracoes", "motores");
  };

  return (
    <dialog
      ref={ref}
      className="prepare"
      aria-labelledby="prepare-title"
      data-testid="prepare-cyno"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="prepare__card">
        <CynoPet status={step === "busy" ? "working" : step === "done" ? "waking" : "sleeping"} size="lg" px={64} label="Mascote do Cyno" />
        <h2 id="prepare-title" className="prepare__title">
          {step === "done" ? "Tudo pronto" : "Preparando o Cyno"}
        </h2>
        <p className="prepare__lead">
          {step === "done" ? "O Cyno tem o que precisa para trabalhar." : "Veja o que o Cyno usa. O que ele baixa fica na pasta dele e não mexe nos programas do seu computador."}
        </p>
        {/* Só a lista rola: o título e os botões ficam sempre à vista. */}
        <div className="prepare__body">
          <section className="prepare__list" aria-label="Necessário">
            <h3 className="prepare__group">Necessário</h3>
            {required.map((component) => (
              <ComponentRow key={component.id} component={component} />
            ))}
            {engine && (
              <div className="prepare__item" data-testid="prepare-engines">
                <strong className="prepare__name">Motor de IA</strong>
                <span className="prepare__text">{engine.line}</span>
                {!engine.found && (
                  <button type="button" className="ui-button ui-button--secondary ui-button--small prepare__engines" onClick={openEngines}>
                    Instalar em Motores
                  </button>
                )}
              </div>
            )}
          </section>
          {recommended.length > 0 && (
            <section className="prepare__list" aria-label="Recomendados">
              <h3 className="prepare__group">Recomendados</h3>
              {recommended.map((component) => {
                const selectable = component.method === "download" && (component.state === "missing" || component.state === "error");
                return <ComponentRow key={component.id} component={component} {...(selectable ? { choose: { checked: !unchecked.has(component.id), onToggle: () => toggle(component.id) } } : {})} />;
              })}
            </section>
          )}
        </div>
        {error && (
          <p className="prepare__status prepare__status--error" role="alert">
            {error}
          </p>
        )}
        <div className="prepare__actions">
          {runsCommand && step !== "busy" && (
            <button type="button" className="ui-button ui-button--secondary" onClick={() => void refresh(true)} disabled={checking} data-testid="prepare-recheck">
              {checking ? "Conferindo…" : "Conferir de novo"}
            </button>
          )}
          <button type="button" className={step === "done" ? "ui-button" : "ui-button ui-button--ghost"} onClick={dismiss} data-testid="prepare-later">
            {step === "busy" ? "Continuar em segundo plano" : missingRequired ? "Continuar sem" : "Entrar no Cyno"}
          </button>
          {(step === "download" || step === "retry") && (
            <button type="button" className="ui-button" onClick={() => void installPending()} data-testid="prepare-download">
              {step === "retry" ? "Tentar de novo" : "Baixar e preparar"}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
