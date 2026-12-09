import { isComponentBusy, type CynoComponent } from "@cyno/shared";
import { useState, type ReactNode } from "react";
import { copyText } from "../ui/clipboard";
import { componentSize, componentStatus, MANAGER_LABELS, progressPercent } from "./prepareView";
import "./prepare.css";

/** Um comando para o dono rodar, com o botão de copiar. */
function CommandBox({ command, system }: { command: string; system: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="prepare__command">
      {system && <span className="prepare__system">{system}</span>}
      <code className="prepare__code">{command}</code>
      <button type="button" className="ui-button ui-button--secondary ui-button--small" onClick={() => void copyText(command).then((ok) => setCopied(ok))}>
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

/**
 * Um programa que o Cyno usa: nome, para que serve e como está. O que o app baixa mostra tamanho e andamento; o que se
 * instala por comando mostra o comando. `choose` põe a caixinha (os recomendados); `children` é a ação da linha.
 */
export function ComponentRow({ component, choose, children }: { component: CynoComponent; choose?: { checked: boolean; onToggle: () => void }; children?: ReactNode }) {
  const busy = isComponentBusy(component.state);
  const size = component.state === "ready" ? undefined : componentSize(component);
  return (
    <div className="prepare__item" data-testid={`component-${component.id}`} data-state={component.state}>
      {choose ? (
        <label className="prepare__choose">
          <input type="checkbox" checked={choose.checked} onChange={choose.onToggle} />
          <strong className="prepare__name">{component.label}</strong>
        </label>
      ) : (
        <strong className="prepare__name">{component.label}</strong>
      )}
      <span className="prepare__text">{component.purpose}</span>
      {size && <span className="prepare__size">{size}</span>}
      {busy && (
        <progress className="prepare__bar" max={100} {...(component.state === "downloading" ? { value: progressPercent(component) } : {})} aria-label={`Andamento: ${component.label}`} />
      )}
      <span className={`prepare__status prepare__status--${component.state}`} role={component.state === "error" ? "alert" : "status"}>
        {componentStatus(component)}
      </span>
      {component.note && <span className="prepare__size">{component.note}</span>}
      {component.commands?.map((entry) => <CommandBox key={entry.manager} command={entry.command} system={MANAGER_LABELS[entry.manager]} />)}
      {children}
    </div>
  );
}
