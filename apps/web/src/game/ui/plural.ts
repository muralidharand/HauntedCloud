/** One plural rule for every count label: `plural(1, 'bridge', 'bridges')` is `bridge`; `count(2, 'bridge', 'bridges')` is `2 bridges`. */
export const plural = (n: number, one: string, other: string): string => (n === 1 ? one : other);
export const count = (n: number, one: string, other: string): string => `${n} ${plural(n, one, other)}`;
