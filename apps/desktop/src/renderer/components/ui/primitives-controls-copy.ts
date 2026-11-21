import type { ControlsGalleryCopy } from "./primitives-controls";
import { galleryNow } from "./gallery-format";
import type { TableRecord } from "./primitives-feedback";

// The galleries' sample words in the capture's language (pt-BR, or English for every other locale): a
// developer reference, not product copy, so they live beside the galleries and not in the locales.
export const english: ControlsGalleryCopy = {
  title: "Controls",
  settingsTitle: "Settings",
  feedbackTitle: "Feedback",
  locale: "en",
  buttons: {
    heading: "Buttons",
    rest: "Rest",
    disabled: "Disabled",
    variants: {
      primary: "Primary",
      secondary: "Secondary",
      ghost: "Quiet",
      link: "Link",
      danger: "Danger",
      dangerOutline: "Danger, outlined"
    },
    labels: {
      primary: "Import",
      secondary: "Cancel",
      ghost: "Show more",
      link: "Learn more",
      danger: "Delete",
      dangerOutline: "Erase all…"
    },
    chips: {
      heading: "Chips (filters)",
      books: "Books",
      articles: "Articles",
      videos: "Videos",
      podcasts: "Podcasts",
      states: {
        selected: "selected",
        rest: "rest",
        disabled: "disabled",
        disabledSelected: "disabled, selected"
      }
    },
    working: { heading: "Working", action: "Import", words: "Importing 3 of 12…" },
    unavailable: {
      heading: "Unavailable, keeps its focus",
      action: "Delete records",
      reason: "Tick the confirmation to delete."
    },
    row: {
      heading: "Beside a field",
      field: "Title",
      placeholder: "A title",
      save: "Save"
    },
    wrap: { heading: "A long name wraps", label: "Also import the attachments and images" }
  },
  text: {
    heading: "Text fields",
    title: "Title",
    titleValue: "Lactic fermentation at home",
    titleHelp: "Shown in the list and in search.",
    titleCount: (count) => `${count} of 120`,
    summary: "Summary",
    summaryError: "Write a summary to continue.",
    language: "Language",
    languageValue: "Portuguese (Brazil)",
    languageHelp: "Set by the source.",
    origin: "Origin",
    originValue: "fermentation.pdf",
    readOnlyHelp: "Read-only.",
    author: "Author",
    authorPlaceholder: "Name and surname"
  },
  number: {
    heading: "Numbers",
    from: "From page",
    to: "To page",
    pages: "pp.",
    budget: "Monthly limit",
    currency: "$",
    confidence: "Minimum confidence",
    year: "Year",
    yearError: "Enter a year between 1500 and 2026.",
    cap: "Passes",
    capHelp: "Set by the import mode.",
    count: "Notes in the topic",
    countHelp: "Read-only.",
    countEmpty: "No notes in this topic yet. Read-only.",
    countErrorMessage: "The count did not load.",
    countErrorKept: "Nothing was changed.",
    unreadable: "Type digits only."
  },
  slider: {
    heading: "Sliders",
    threshold: "Similarity threshold",
    thresholdHelp: "Higher keeps fewer, closer matches.",
    radius: "Search radius",
    radiusHelp: "Set by the search preset."
  },
  toggle: {
    heading: "Switches",
    pause: "Pause the automatic analysis",
    pauseHelp: "Nothing is analysed until you turn it on.",
    sync: "Keep the vault in sync",
    sendUsage: "Share anonymous usage",
    sendUsageHelp: "Off while the app stays offline.",
    lock: "Protect the library",
    lockHelp: "Required by this Mac's policy.",
    on: "On",
    off: "Off"
  },
  meter: {
    heading: "Meters",
    importing: "Importing",
    inProgress: "In progress",
    done: "Backup",
    finished: "Done",
    countingValue: "Counting…",
    topics: "Direct topics",
    within: "4 · limit 6",
    over: "7 · limit 6",
    overWord: "Over the limit",
    arrivals: "Arrived this week",
    arrivalsValue: "7 of about 18",
    budgetWithin: "Spent last month",
    budgetWithinValue: "$18 · limit $30",
    budget: "Spent this month",
    budgetValue: "$31 · limit $30",
    budgetWord: "Over the limit"
  },
  table: {
    heading: "Table",
    caption: "Topics by notes",
    name: "Topic",
    kind: "Kind",
    notes: "Notes",
    updated: "Updated",
    errorMessage: "The topics did not load.",
    errorKept: "Nothing was changed.",
    emptyHeadline: "No topics yet",
    emptyBody: "A topic appears here as soon as a source is organised.",
    emptyAction: "Add a source"
  },
  tags: {
    heading: "Tag field",
    errorMessage: "The tags did not load.",
    errorKept: "Nothing was changed.",
    values: ["fermentation", "error", "danger", "microbiology"],
    off: "Source tags",
    offValues: ["imported", "pdf"],
    offHelp: "Set by the import; edit them on the source."
  },
  toasts: {
    heading: "Toasts",
    dismiss: "Dismiss",
    success: "Source imported.",
    error: "The change could not be saved. Try again.",
    info: "3 new notes arrived in the inbox.",
    long: "The import of “Complete streets” finished with 2 notes waiting for review in the inbox."
  }
};

export const portuguese: ControlsGalleryCopy = {
  title: "Controles",
  settingsTitle: "Ajustes",
  feedbackTitle: "Retorno",
  locale: "pt-BR",
  buttons: {
    heading: "Botões",
    rest: "Repouso",
    disabled: "Desativado",
    variants: {
      primary: "Principal",
      secondary: "Secundário",
      ghost: "Discreto",
      link: "Link",
      danger: "Perigo",
      dangerOutline: "Perigo, contorno"
    },
    labels: {
      primary: "Importar",
      secondary: "Cancelar",
      ghost: "Mostrar mais",
      link: "Saiba mais",
      danger: "Apagar",
      dangerOutline: "Apagar tudo…"
    },
    chips: {
      heading: "Chips (filtros)",
      books: "Livros",
      articles: "Artigos",
      videos: "Vídeos",
      podcasts: "Podcasts",
      states: {
        selected: "selecionado",
        rest: "repouso",
        disabled: "desativado",
        disabledSelected: "desativado, selecionado"
      }
    },
    working: { heading: "Em andamento", action: "Importar", words: "Importando 3 de 12…" },
    unavailable: {
      heading: "Indisponível, mantém o foco",
      action: "Apagar registros",
      reason: "Marque a confirmação para apagar."
    },
    row: {
      heading: "Ao lado de um campo",
      field: "Título",
      placeholder: "Um título",
      save: "Salvar"
    },
    wrap: { heading: "Um nome longo quebra", label: "Importar também os anexos e as imagens" }
  },
  text: {
    heading: "Campos de texto",
    title: "Título",
    titleValue: "Fermentação lática em casa",
    titleHelp: "Aparece na lista e na busca.",
    titleCount: (count) => `${count} de 120`,
    summary: "Resumo",
    summaryError: "Escreva um resumo para continuar.",
    language: "Idioma",
    languageValue: "Português (Brasil)",
    languageHelp: "Definido pela fonte.",
    origin: "Origem",
    originValue: "fermentacao.pdf",
    readOnlyHelp: "Somente leitura.",
    author: "Autor",
    authorPlaceholder: "Nome e sobrenome"
  },
  number: {
    heading: "Números",
    from: "Da página",
    to: "Até a página",
    pages: "pág.",
    budget: "Limite mensal",
    currency: "R$",
    confidence: "Confiança mínima",
    year: "Ano",
    yearError: "Informe um ano entre 1500 e 2026.",
    cap: "Passadas",
    capHelp: "Definido pelo modo de importação.",
    count: "Notas no tópico",
    countHelp: "Somente leitura.",
    countEmpty: "Nenhuma nota neste tópico ainda. Somente leitura.",
    countErrorMessage: "A contagem não carregou.",
    countErrorKept: "Nada foi alterado.",
    unreadable: "Escreva só números."
  },
  slider: {
    heading: "Controles deslizantes",
    threshold: "Limiar de similaridade",
    thresholdHelp: "Mais alto mantém menos resultados, mais próximos.",
    radius: "Raio de busca",
    radiusHelp: "Definido pelo modo de busca."
  },
  toggle: {
    heading: "Interruptores",
    pause: "Pausar a análise automática",
    pauseHelp: "Nada é analisado até você ligar de novo.",
    sync: "Manter o cofre sincronizado",
    sendUsage: "Compartilhar uso anônimo",
    sendUsageHelp: "Desligado enquanto o app fica offline.",
    lock: "Proteger a biblioteca",
    lockHelp: "Exigido pela política deste Mac.",
    on: "Ligado",
    off: "Desligado"
  },
  meter: {
    heading: "Medidores",
    importing: "Importando",
    inProgress: "Em andamento",
    done: "Cópia de segurança",
    finished: "Concluído",
    countingValue: "Contando…",
    topics: "Tópicos diretos",
    within: "4 · limite 6",
    over: "7 · limite 6",
    overWord: "Acima do limite",
    arrivals: "Chegou esta semana",
    arrivalsValue: "7 de cerca de 18",
    budgetWithin: "Gasto no mês passado",
    budgetWithinValue: "R$ 18 · limite R$ 30",
    budget: "Gasto no mês",
    budgetValue: "R$ 31 · limite R$ 30",
    budgetWord: "Acima do limite"
  },
  table: {
    heading: "Tabela",
    caption: "Tópicos por notas",
    name: "Tópico",
    kind: "Tipo",
    notes: "Notas",
    updated: "Atualizado",
    errorMessage: "Os tópicos não carregaram.",
    errorKept: "Nada foi alterado.",
    emptyHeadline: "Nenhum tópico ainda",
    emptyBody: "Um tópico aparece aqui assim que uma fonte for organizada.",
    emptyAction: "Adicionar uma fonte"
  },
  tags: {
    heading: "Campo de tags",
    errorMessage: "As tags não carregaram.",
    errorKept: "Nada foi alterado.",
    values: ["fermentação", "erro", "perigo", "microbiologia"],
    off: "Tags da fonte",
    offValues: ["importada", "pdf"],
    offHelp: "Definidas pela importação; edite-as na fonte."
  },
  toasts: {
    heading: "Avisos",
    dismiss: "Dispensar",
    success: "Fonte importada.",
    error: "Não foi possível salvar. Tente de novo.",
    info: "3 notas novas chegaram na caixa de entrada.",
    long: "A importação de “Ruas completas” terminou, com 2 notas esperando revisão na caixa de entrada."
  }
};

/** The table's records, named in the language of `copy`; each says when it was updated as an instant. */
export const recordsFor = (copy: ControlsGalleryCopy): readonly TableRecord[] => {
  const pt = copy.locale === "pt-BR";
  const ago = (hours: number) => new Date(galleryNow - hours * 3_600_000).toISOString();
  return [
    {
      id: "r1",
      name: pt ? "Conservação de alimentos" : "Food preservation",
      kind: pt ? "Área" : "Area",
      notes: 32,
      updatedAt: ago(2)
    },
    {
      id: "r2",
      name: pt ? "Fermentação lática" : "Lactic fermentation",
      kind: pt ? "Tópico" : "Topic",
      notes: 18,
      updatedAt: ago(24)
    },
    {
      id: "r3",
      name: pt ? "Salmoura e concentração" : "Brine and concentration",
      kind: pt ? "Subtópico" : "Subtopic",
      notes: 9,
      updatedAt: ago(72)
    },
    {
      id: "r4",
      name: pt ? "Microbiologia dos alimentos" : "Microbiology of foods",
      kind: pt ? "Tópico" : "Topic",
      notes: 6,
      updatedAt: ago(168)
    },
    {
      id: "r5",
      name: pt ? "Acidez e pH" : "Acidity and pH",
      kind: pt ? "Tópico" : "Topic",
      notes: 5,
      updatedAt: ago(336)
    },
    {
      id: "r6",
      name: pt ? "Fermentação alcoólica" : "Alcoholic fermentation",
      kind: pt ? "Tópico" : "Topic",
      notes: 4,
      updatedAt: ago(504)
    },
    {
      id: "r7",
      name: pt ? "Cadeia do frio" : "Cold chain",
      kind: pt ? "Subtópico" : "Subtopic",
      notes: 3,
      updatedAt: ago(720)
    }
  ];
};
