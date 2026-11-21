import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { PrimitivesForms, type FormsGalleryCopy } from "./primitives-forms";

export const surface = "primitives-forms";

const t = screenTranslator();

// The gallery's sample words in the capture's language (pt-BR, or English for every other locale):
// a developer reference, not product copy, so they live here and not in the locales.
const english: FormsGalleryCopy = {
  title: "Forms",
  select: {
    heading: "Select",
    kind: "Source type",
    kinds: { book: "Book", article: "Article", page: "Web page", video: "Video" },
    format: "Format",
    formatPlaceholder: "Choose a format",
    formats: { pdf: "PDF", epub: "EPUB" },
    language: "Language",
    languageValue: "Portuguese (Brazil)",
    collection: "Collection",
    collectionPlaceholder: "Choose a collection",
    license: "License",
    licensePlaceholder: "Choose a license",
    licenseError: "Choose a license to continue."
  },
  checkbox: {
    heading: "Checkboxes",
    summary: "Write a summary",
    summaryHelp: "One paragraph on top.",
    quotes: "Extract quotations",
    chapters: "Every chapter",
    chaptersHelp: "3 of 12 checked",
    audio: "Transcribe the audio",
    audioHelp: "The file has no audio.",
    captions: "Keep the captions",
    captionsHelp: "The file has no captions.",
    parts: "Every part",
    partsHelp: "Set by the import mode.",
    rowBox: "Choose Chapter 1",
    rowTitle: "Chapter 1 · The brine",
    rowMeta: "24 pages",
    rights: "I may import this file",
    rightsError: "Confirm to import.",
    attachments: "Also import the attachments, the images and the footnotes of every chapter",
    attachmentsError: "The attachments pass the 50 MB limit."
  },
  radio: {
    heading: "Choices",
    mode: "Processing",
    fast: "Quick",
    fastHelp: "The text only, in seconds.",
    full: "Complete",
    fullHelp: "Text, structure and notes.",
    local: "On this Mac",
    localHelp: "Install a local model first.",
    visibility: "Visibility",
    private: "Private",
    shared: "Shared",
    visibilityError: "Choose one.",
    summaryLanguage: "Summary language",
    portuguese: "Portuguese",
    english: "English",
    summaryLanguageHelp: "Follows the source's language."
  },
  textarea: {
    heading: "Long text",
    description: "Description",
    descriptionValue:
      "A field guide to lactic fermentation at home, from brine strength to the cold chain.",
    descriptionCount: (count) => `${count} of 300`,
    note: "Note",
    noteError: "Write at least one sentence.",
    transcript: "Transcript",
    transcriptValue: "Made after the import.",
    summary: "Summary",
    summaryPlaceholder: "A short summary, in your words",
    origin: "Origin",
    originValue: "Imported from fermentation.pdf"
  },
  disclosure: {
    heading: "Disclosure",
    details: "Details",
    detailsMeta: "2 fields",
    detailsRows: [
      ["Publisher", "Editora Senac"],
      ["Year", "2019"]
    ],
    more: "More options",
    moreMeta: "2 changed"
  },
  confirm: {
    heading: "Confirmation",
    states: { loading: "counting", error: "failed", empty: "nothing to confirm", success: "ready" },
    title: (count) => `Delete ${count} records?`,
    pendingTitle: "Delete the old records?",
    description: "The records go for good. The sources and notes stay.",
    action: "Delete records",
    working: "Deleting…",
    counting: "Counting the records…",
    emptyTitle: "Nothing to delete",
    emptyDescription: "No record is older than the date you chose.",
    run: {
      caption: "long action, default words",
      title: "Erase everything and start over?",
      description: "The library, the notes and the settings leave this Mac.",
      action: "Erase everything and start over"
    }
  }
};

const portuguese: FormsGalleryCopy = {
  title: "Formulários",
  select: {
    heading: "Seleção",
    kind: "Tipo de fonte",
    kinds: { book: "Livro", article: "Artigo", page: "Página da web", video: "Vídeo" },
    format: "Formato",
    formatPlaceholder: "Escolha um formato",
    formats: { pdf: "PDF", epub: "EPUB" },
    language: "Idioma",
    languageValue: "Português (Brasil)",
    collection: "Coleção",
    collectionPlaceholder: "Escolha uma coleção",
    license: "Licença",
    licensePlaceholder: "Escolha uma licença",
    licenseError: "Escolha uma licença para continuar."
  },
  checkbox: {
    heading: "Caixas de seleção",
    summary: "Escrever um resumo",
    summaryHelp: "Um parágrafo no topo.",
    quotes: "Extrair citações",
    chapters: "Todos os capítulos",
    chaptersHelp: "3 de 12 marcados",
    audio: "Transcrever o áudio",
    audioHelp: "Sem áudio no arquivo.",
    captions: "Manter as legendas",
    captionsHelp: "O arquivo não tem legendas.",
    parts: "Todas as partes",
    partsHelp: "Definido pelo modo de importação.",
    rowBox: "Escolher Capítulo 1",
    rowTitle: "Capítulo 1 · A salmoura",
    rowMeta: "24 páginas",
    rights: "Posso importar este arquivo",
    rightsError: "Confirme para importar.",
    attachments: "Importar também os anexos, as imagens e as notas de rodapé de cada capítulo",
    attachmentsError: "Os anexos passam do limite de 50 MB."
  },
  radio: {
    heading: "Escolhas",
    mode: "Processamento",
    fast: "Rápido",
    fastHelp: "Só o texto, em segundos.",
    full: "Completo",
    fullHelp: "Texto, estrutura e notas.",
    local: "Neste Mac",
    localHelp: "Instale um modelo local primeiro.",
    visibility: "Visibilidade",
    private: "Privada",
    shared: "Compartilhada",
    visibilityError: "Escolha uma opção.",
    summaryLanguage: "Idioma do resumo",
    portuguese: "Português",
    english: "Inglês",
    summaryLanguageHelp: "Segue o idioma da fonte."
  },
  textarea: {
    heading: "Texto longo",
    description: "Descrição",
    descriptionValue:
      "Um guia prático de fermentação lática em casa, da concentração da salmoura à cadeia do frio.",
    descriptionCount: (count) => `${count} de 300`,
    note: "Nota",
    noteError: "Escreva ao menos uma frase.",
    transcript: "Transcrição",
    transcriptValue: "Feita depois da importação.",
    summary: "Resumo",
    summaryPlaceholder: "Um resumo curto, com suas palavras",
    origin: "Origem",
    originValue: "Importada de fermentacao.pdf"
  },
  disclosure: {
    heading: "Mostrar e ocultar",
    details: "Detalhes",
    detailsMeta: "2 campos",
    detailsRows: [
      ["Editora", "Editora Senac"],
      ["Ano", "2019"]
    ],
    more: "Mais opções",
    moreMeta: "2 alterados"
  },
  confirm: {
    heading: "Confirmação",
    states: {
      loading: "contando",
      error: "falhou",
      empty: "nada a confirmar",
      success: "pronta"
    },
    title: (count) => `Apagar ${count} registros?`,
    pendingTitle: "Apagar os registros antigos?",
    description: "Os registros somem para sempre. As fontes e as notas ficam.",
    action: "Apagar registros",
    working: "Apagando…",
    counting: "Contando os registros…",
    emptyTitle: "Nada para apagar",
    emptyDescription: "Nenhum registro é mais antigo que a data escolhida.",
    run: {
      caption: "ação longa, palavras padrão",
      title: "Apagar tudo e recomeçar?",
      description: "A biblioteca, as notas e os ajustes saem deste Mac.",
      action: "Apagar tudo e recomeçar"
    }
  }
};

const copy = screenLocale() === "pt-BR" ? portuguese : english;

/** The records the confirmation would delete. */
const records = Array.from({ length: 12 }, (_, index) => `record-${index + 1}`);

export const fixtures: ScreenModule["fixtures"] = {
  success: { "primitivesForms.records": records },
  empty: { "primitivesForms.records": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly string[]> =>
  (
    window.app as unknown as { primitivesForms: { records(): Promise<readonly string[]> } }
  ).primitivesForms.records();

export function render() {
  return <PrimitivesForms t={t} copy={copy} load={load} />;
}
