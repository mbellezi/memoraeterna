/**
 * Words a cut must never end on, written independently of the production lists in
 * `label-board.ts` (T200 review C1-2 / C2-01): a sample of each interface language's prepositions,
 * conjunctions, articles, possessives and auxiliaries, so a test does not check the lists against
 * themselves.
 */
export const danglingWords: Readonly<Record<string, ReadonlySet<string>>> = {
  "pt-BR": new Set(
    "a o as os de da do em no na com por para sem após até entre sobre sob desde contra durante como mas nem que e ou é são ser foi seu sua este esta".split(
      " "
    )
  ),
  en: new Set(
    "a an the of to in on at by for with from after before about between through over under within without against during and or but be is are was were its their his her".split(
      " "
    )
  ),
  es: new Set(
    "el la los las de del en con por para sin sobre entre hasta tras desde como pero y o es son su".split(
      " "
    )
  ),
  fr: new Set(
    "le la les de du des en dans sur sous avec par pour sans entre après avant vers chez mais et ou est sont sa ses".split(
      " "
    )
  ),
  it: new Set(
    "il lo la di del della in nel con per su tra fra dopo prima senza ma e o è sono suo sua".split(
      " "
    )
  )
};
