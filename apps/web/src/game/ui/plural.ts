/** One plural rule for every count label: `plural(1, 'bridge', 'bridges')` is `bridge`; `count(2, 'bridge', 'bridges')` is `2 bridges`. */
export const plural = (n: number, one: string, other: string): string => (n === 1 ? one : other);
export const count = (n: number, one: string, other: string): string => `${n} ${plural(n, one, other)}`;

/** "closes 1 of 1 path" / "closes 2 of 3 paths", from the engine's numbers (the engine's own label string is not changed). */
export const closesText = (closes: number, of: number): string => `closes ${closes} of ${of} ${plural(of, 'path', 'paths')}`;
