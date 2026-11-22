/**
 * The typed subset of `turndown` 7.2.4 the renderer uses (F6 D46: the composer's paste converter).
 * The package ships no types and `@types/turndown` is not a dependency by decision, so only what
 * `workspace/panels/import/composer/paste-converter.ts` calls is declared here.
 */
declare module "turndown" {
  type Filter = string | readonly string[] | ((node: HTMLElement, options: Options) => boolean);

  interface Options {
    headingStyle?: "setext" | "atx";
    hr?: string;
    bulletListMarker?: "-" | "+" | "*";
    codeBlockStyle?: "indented" | "fenced";
    fence?: "```" | "~~~";
    emDelimiter?: "_" | "*";
    strongDelimiter?: "**" | "__";
    linkStyle?: "inlined" | "referenced";
    br?: string;
  }

  interface Rule {
    filter: Filter;
    replacement: (content: string, node: HTMLElement, options: Options) => string;
  }

  class TurndownService {
    constructor(options?: Options);
    addRule(key: string, rule: Rule): this;
    remove(filter: Filter): this;
    turndown(input: string | Node): string;
    escape(text: string): string;
  }

  export default TurndownService;
}
