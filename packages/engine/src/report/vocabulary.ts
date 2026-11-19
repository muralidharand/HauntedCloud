/**
 * Words the renderers use. The engine ships only the plain set; an app may pass a themed one as data
 * (`packages/theme`). No Node-only APIs.
 */
export interface Vocabulary {
  /** What the change is called: "change", "PR". */
  change: string;
  /** Singular and plural. */
  entryPoint: readonly [string, string];
  attackPath: readonly [string, string];
  crownJewel: readonly [string, string];
}

export const PLAIN_VOCABULARY: Vocabulary = {
  change: 'change',
  entryPoint: ['entry point', 'entry points'],
  attackPath: ['attack path', 'attack paths'],
  crownJewel: ['crown jewel', 'crown jewels'],
};

/** "1 attack path", "3 attack paths". */
export const countWord = (n: number, forms: readonly [string, string]): string => `${n} ${n === 1 ? forms[0] : forms[1]}`;
