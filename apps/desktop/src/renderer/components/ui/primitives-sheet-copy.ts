import type { PrimitiveSample } from "./primitives-sheet";

/** Every word the primitives sheet shows, so a capture in another language is not half English. */
export interface SheetCopy {
  title: string;
  controls: {
    heading: string;
    add: string;
    secondary: string;
    quiet: string;
    link: string;
    searchLabel: string;
    openBesideLabel: string;
    density: string;
    comfortable: string;
    compact: string;
    keys: { close: string; open: string; openHere: string; peek: string };
  };
  menus: {
    heading: string;
    add: string;
    addFile: string;
    addLink: string;
    addLinkHelp: string;
    moreWays: string;
    rightClick: string;
    openBeside: string;
  };
  hoverCard: {
    heading: string;
    trigger: string;
    kind: string;
    title: string;
    body: string;
  };
  palette: {
    heading: string;
    label: string;
    placeholder: string;
    bestMatch: string;
    item: string;
    itemKind: string;
    doGroup: string;
    goToMap: string;
  };
  quickLook: {
    heading: string;
    title: string;
    peeking: string;
    closes: string;
    opensBeside: string;
    peekNext: string;
    openHere: string;
    meta: string;
    body: string;
    counts: string;
    close: string;
    note: string;
  };
  states: {
    heading: string;
    errorMessage: string;
    errorKept: string;
    emptyHeadline: string;
    emptyBody: string;
    emptyAction: string;
  };
  /** The list the States block shows when it is ready. */
  samples: readonly PrimitiveSample[];
}

export const english: SheetCopy = {
  title: "Primitives",
  controls: {
    heading: "Buttons, keys and the segmented control",
    add: "Add",
    secondary: "Secondary",
    quiet: "Quiet",
    link: "Link",
    searchLabel: "Search the library",
    openBesideLabel: "Open beside",
    density: "Density",
    comfortable: "Comfortable",
    compact: "Compact",
    keys: { close: "close", open: "open", openHere: "open here", peek: "peek" }
  },
  menus: {
    heading: "Menu and context menu",
    add: "Add",
    addFile: "Add a file",
    addLink: "Add a link",
    addLinkHelp: "A web page or an article",
    moreWays: "More ways to add…",
    rightClick: "Right-click a row",
    openBeside: "Open beside"
  },
  hoverCard: {
    heading: "Hover card",
    trigger: "Hover or focus this link",
    kind: "Note",
    title: "Lactic fermentation",
    body: "Opens after 300 ms, closes with Esc."
  },
  palette: {
    heading: "Command (Cmd-K)",
    label: "Command palette",
    placeholder: "Search or type a command",
    bestMatch: "Best match",
    item: "Lactic fermentation",
    itemKind: "Note",
    doGroup: "Do",
    goToMap: "Go to the Map"
  },
  quickLook: {
    heading: "Sheet (quick-look, not modal)",
    title: "Lactic fermentation",
    peeking: "Peeking",
    closes: "closes",
    opensBeside: "opens beside",
    peekNext: "peek the next",
    openHere: "open in this panel",
    meta: "Note · 3 min",
    body: "Bacteria turn sugars into acid, which keeps the food for months.",
    counts: "2 connections · 1 source",
    close: "close",
    note: "The list stays here; nothing was opened."
  },
  states: {
    heading: "States: loading, empty, error, success",
    errorMessage: "The samples did not load.",
    errorKept: "Nothing was changed.",
    emptyHeadline: "No samples yet",
    emptyBody: "A sample appears here as soon as one exists. Add the first one to see the list.",
    emptyAction: "Add a sample"
  },
  samples: [
    { id: "s1", title: "Lactic fermentation", meta: "Note · 3 min" },
    { id: "s2", title: "Salt, acid and the cold chain", meta: "Source · PDF" },
    { id: "s3", title: "Food preservation", meta: "Topic · 32 notes" },
    { id: "s4", title: "Microbiology of foods, chapter 3", meta: "Source · EPUB" },
    { id: "s5", title: "Why vinegar keeps", meta: "Question" },
    { id: "s6", title: "Brine concentration", meta: "Note · yesterday" }
  ]
};

export const portuguese: SheetCopy = {
  title: "Primitivos",
  controls: {
    heading: "Botões, teclas e o controle segmentado",
    add: "Adicionar",
    secondary: "Secundário",
    quiet: "Discreto",
    link: "Link",
    searchLabel: "Buscar na biblioteca",
    openBesideLabel: "Abrir ao lado",
    density: "Densidade",
    comfortable: "Confortável",
    compact: "Compacta",
    keys: { close: "fechar", open: "abrir", openHere: "abrir aqui", peek: "espiar" }
  },
  menus: {
    heading: "Menu e menu de contexto",
    add: "Adicionar",
    addFile: "Adicionar um arquivo",
    addLink: "Adicionar um link",
    addLinkHelp: "Uma página da web ou um artigo",
    moreWays: "Mais formas de adicionar…",
    rightClick: "Clique com o botão direito numa linha",
    openBeside: "Abrir ao lado"
  },
  hoverCard: {
    heading: "Cartão ao passar o mouse",
    trigger: "Passe o mouse ou foque este link",
    kind: "Nota",
    title: "Fermentação lática",
    body: "Abre após 300 ms e fecha com Esc."
  },
  palette: {
    heading: "Comandos (Cmd-K)",
    label: "Paleta de comandos",
    placeholder: "Busque ou digite um comando",
    bestMatch: "Melhor resultado",
    item: "Fermentação lática",
    itemKind: "Nota",
    doGroup: "Fazer",
    goToMap: "Ir para o Mapa"
  },
  quickLook: {
    heading: "Folha (espiada, não modal)",
    title: "Fermentação lática",
    peeking: "Espiando",
    closes: "fecha",
    opensBeside: "abre ao lado",
    peekNext: "espiar a próxima",
    openHere: "abrir neste painel",
    meta: "Nota · 3 min",
    body: "Bactérias transformam açúcares em ácido, que conserva o alimento por meses.",
    counts: "2 conexões · 1 fonte",
    close: "fechar",
    note: "A lista fica aqui; nada foi aberto."
  },
  states: {
    heading: "Estados: carregando, vazio, erro, sucesso",
    errorMessage: "Os exemplos não carregaram.",
    errorKept: "Nada foi alterado.",
    emptyHeadline: "Nenhum exemplo ainda",
    emptyBody:
      "Um exemplo aparece aqui assim que existir um. Adicione o primeiro para ver a lista.",
    emptyAction: "Adicionar um exemplo"
  },
  samples: [
    { id: "s1", title: "Fermentação lática", meta: "Nota · 3 min" },
    { id: "s2", title: "Sal, ácido e a cadeia do frio", meta: "Fonte · PDF" },
    { id: "s3", title: "Conservação de alimentos", meta: "Tópico · 32 notas" },
    { id: "s4", title: "Microbiologia dos alimentos, capítulo 3", meta: "Fonte · EPUB" },
    { id: "s5", title: "Por que o vinagre conserva", meta: "Pergunta" },
    { id: "s6", title: "Concentração da salmoura", meta: "Nota · ontem" }
  ]
};
