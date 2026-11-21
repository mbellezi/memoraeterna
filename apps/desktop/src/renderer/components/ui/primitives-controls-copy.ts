import type { ControlsGalleryCopy } from "./primitives-controls";
import type { TableRecord } from "./primitives-feedback";

// The galleries' sample words in the capture's language (pt-BR, or English for every other locale): a
// developer reference, not product copy, so they live beside the galleries and not in the locales.
export const english: ControlsGalleryCopy = {
  title: "Controls",
  feedbackTitle: "Settings and feedback",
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
      off: "Podcasts"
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
      save: "Save",
      small: "More"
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
    countValue: "32",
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
    lockHelp: "Required by the policy of this Mac.",
    on: "On",
    off: "Off"
  },
  meter: {
    heading: "Meters",
    importing: "Importing",
    importingValue: "42 %",
    inProgress: "In progress",
    done: "Backup",
    doneValue: "100 %",
    finished: "Done",
    counting: "Counting the records",
    countingValue: "Counting…",
    topics: "Direct topics",
    within: "4 · limit 6",
    over: "7 · limit 6",
    overWord: "Over the limit",
    budget: "Spent this month",
    budgetValue: "$31 · limit $30",
    budgetWord: "Over the limit"
  },
  table: {
    heading: "Table",
    states: { loading: "loading", error: "failed", empty: "empty", success: "ready" },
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
    heading: "Tags",
    label: "Tags",
    states: { loading: "loading", error: "failed", empty: "none yet", success: "ready" },
    errorMessage: "The tags did not load.",
    errorKept: "Nothing was changed.",
    values: ["fermentation", "error", "danger", "microbiology"],
    off: "Tags of the source",
    offValues: ["imported", "pdf"],
    offHelp: "Set by the import; edit them on the source."
  },
  toasts: {
    heading: "Toasts",
    dismiss: "Dismiss",
    success: "Source imported.",
    error: "The change could not be saved. Try again.",
    info: "3 new notes arrived in the inbox."
  }
};

export const portuguese: ControlsGalleryCopy = {
  title: "Controles",
  feedbackTitle: "Ajustes e retorno",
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
      off: "Podcasts"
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
      save: "Salvar",
      small: "Mais"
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
    countValue: "32",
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
    importingValue: "42 %",
    inProgress: "Em andamento",
    done: "Cópia de segurança",
    doneValue: "100 %",
    finished: "Concluído",
    counting: "Contando os registros",
    countingValue: "Contando…",
    topics: "Tópicos diretos",
    within: "4 · limite 6",
    over: "7 · limite 6",
    overWord: "Acima do limite",
    budget: "Gasto no mês",
    budgetValue: "R$ 31 · limite R$ 30",
    budgetWord: "Acima do limite"
  },
  table: {
    heading: "Tabela",
    states: { loading: "carregando", error: "falhou", empty: "vazia", success: "pronta" },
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
    heading: "Etiquetas",
    label: "Etiquetas",
    states: { loading: "carregando", error: "falhou", empty: "nenhuma", success: "pronta" },
    errorMessage: "As etiquetas não carregaram.",
    errorKept: "Nada foi alterado.",
    values: ["fermentação", "erro", "perigo", "microbiologia"],
    off: "Etiquetas da fonte",
    offValues: ["importada", "pdf"],
    offHelp: "Definidas pela importação; edite-as na fonte."
  },
  toasts: {
    heading: "Avisos",
    dismiss: "Dispensar",
    success: "Fonte importada.",
    error: "Não foi possível salvar a alteração. Tente de novo.",
    info: "3 notas novas chegaram na caixa de entrada."
  }
};

/** The table's records, named in the language of `copy`. */
export const recordsFor = (copy: ControlsGalleryCopy): readonly TableRecord[] =>
  ([] = [
    {
      id: "r1",
      name: copy.locale === "pt-BR" ? "Conservação de alimentos" : "Food preservation",
      kind: copy.locale === "pt-BR" ? "Área" : "Area",
      notes: 32,
      updated: copy.locale === "pt-BR" ? "hoje" : "today"
    },
    {
      id: "r2",
      name: copy.locale === "pt-BR" ? "Fermentação lática" : "Lactic fermentation",
      kind: copy.locale === "pt-BR" ? "Tópico" : "Topic",
      notes: 18,
      updated: copy.locale === "pt-BR" ? "ontem" : "yesterday"
    },
    {
      id: "r3",
      name: copy.locale === "pt-BR" ? "Salmoura e concentração" : "Brine and concentration",
      kind: copy.locale === "pt-BR" ? "Subtópico" : "Subtopic",
      notes: 9,
      updated: copy.locale === "pt-BR" ? "3 dias" : "3 days"
    },
    {
      id: "r4",
      name: copy.locale === "pt-BR" ? "Microbiologia dos alimentos" : "Microbiology of foods",
      kind: copy.locale === "pt-BR" ? "Tópico" : "Topic",
      notes: 6,
      updated: copy.locale === "pt-BR" ? "1 semana" : "1 week"
    }
  ]);
