/** Quanto cada pedaço lido em voz alta tem no máximo: vozes do navegador se calam no meio de falas muito longas. */
const SPEECH_CHUNK = 220;

/** A fala sem as marcas do Markdown, para ser lida em voz alta. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " Trecho de código. ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/g, "link")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/[*_~`]+/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Corta em frases (e junta as curtas) para a leitura não parar no meio. */
export function speechChunks(text: string): string[] {
  const chunks: string[] = [];
  for (const line of text.split(/\n+/)) {
    let current = "";
    for (const sentence of line.match(/[^.!?;]+[.!?;]*\s*/g) ?? []) {
      if (current && current.length + sentence.length > SPEECH_CHUNK) {
        chunks.push(current.trim());
        current = "";
      }
      current += sentence;
    }
    if (current.trim()) chunks.push(current.trim());
  }
  return chunks;
}

const FULL_DATE = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** "quinta-feira, 3 de dezembro de 2026" (vazio se a data não vale). */
export function fullDateLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : FULL_DATE.format(date);
}
