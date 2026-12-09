import { useRef, useState } from "react";
import { BotaoCopiar, Cabecalho, GITHUB, Revela } from "../components/pequenos";

const INSTALADOR = `${GITHUB}/releases/latest/download/CynoOffice-x64-setup.exe`;

const COMANDOS = {
  pm2: {
    nome: "Linux e macOS",
    codigo: `git clone https://github.com/harryChrist/cyno-office.git
cd cyno-office
npm install
npm i -g pm2
npm run pm2:start`,
    nota: "Tenha ao menos uma CLI de agente instalada e logada, como o claude. No próprio computador você só cria a senha. Para o primeiro acesso de outro aparelho, veja o código com:",
    codigoNota: "npm run auth:code",
  },
} as const;

const ABAS = ["windows", "pm2"] as const;
type Aba = (typeof ABAS)[number];

const NOMES: Record<Aba, string> = { windows: "Windows", pm2: COMANDOS.pm2.nome };

const PASSOS_WINDOWS = [
  <>
    Baixe o <code>CynoOffice-x64-setup.exe</code>.
  </>,
  <>Rode o instalador. Ele instala só para o seu usuário e não pede senha de administrador.</>,
  <>
    Se o Windows mostrar a tela azul do SmartScreen, clique em <b>Mais informações</b> e depois em <b>Executar assim mesmo</b>: o instalador ainda não tem
    certificado de assinatura pago.
  </>,
  <>
    Abra o <b>Cyno Office</b> pelo Menu Iniciar e crie a sua senha. Faça login, na CLI, de ao menos um agente, como o Claude Code.
  </>,
];

export function Instalar() {
  const [aba, setAba] = useState<Aba>("windows");
  const ref = useRef<HTMLElement>(null);
  return (
    <section className="secao" id="instalar" aria-labelledby="t-instalar">
      <div className="wrap wrap-estreito">
        <Cabecalho rotulo="Instalar" titulo={<span id="t-instalar">Instale e o escritório abre.</span>}>
          No Windows, é um instalador comum, sem terminal. No Linux e no macOS, rode pelo código com Node 22.12 ou mais novo e o pm2.
          Sem senha, o app fica fechado até você criar uma.
        </Cabecalho>
        <Revela>
          <div className="instalar-caixa">
            <div className="abas" role="tablist" aria-label="Forma de instalar">
              {ABAS.map((k, i) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  id={`aba-${k}`}
                  aria-selected={aba === k}
                  aria-controls="painel-instalar"
                  tabIndex={aba === k ? 0 : -1}
                  onClick={() => setAba(k)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                    const prox = ABAS[(i + (e.key === "ArrowRight" ? 1 : ABAS.length - 1)) % ABAS.length]!;
                    setAba(prox);
                    document.getElementById(`aba-${prox}`)?.focus();
                  }}
                >
                  {NOMES[k]}
                </button>
              ))}
            </div>
            <div id="painel-instalar" role="tabpanel" aria-labelledby={`aba-${aba}`} className="painel">
              {aba === "windows" ? (
                <>
                  <ol className="passos-win">
                    {PASSOS_WINDOWS.map((passo, i) => (
                      <li key={i}>{passo}</li>
                    ))}
                  </ol>
                  <div className="painel-acoes">
                    <a className="btn btn-primario" href={INSTALADOR} target="_blank" rel="noopener noreferrer">
                      Baixar para Windows
                    </a>
                    <span>Windows 11, 64 bits. Atualiza sozinho.</span>
                  </div>
                  <p className="nota">Seus dados ficam em uma pasta só, <code>%LOCALAPPDATA%\CynoOffice</code>, e a desinstalação não os apaga sem perguntar.</p>
                </>
              ) : (
                <>
                  <div className="painel-topo">
                    <span>Terminal</span>
                    <BotaoCopiar texto={COMANDOS[aba].codigo} alvo={ref} />
                  </div>
                  <pre>
                    <code ref={ref}>{COMANDOS[aba].codigo}</code>
                  </pre>
                  <p className="nota">
                    {COMANDOS[aba].nota} <code>{COMANDOS[aba].codigoNota}</code>
                  </p>
                </>
              )}
            </div>
          </div>
        </Revela>
        <p className="nota-fora">
          Mais detalhes, variáveis e o passo a passo estão no{" "}
          <a href={`${GITHUB}#installation`} target="_blank" rel="noopener noreferrer">
            README
          </a>{" "}
          e em docs/como-rodar.md, no repositório.
        </p>
      </div>
    </section>
  );
}
