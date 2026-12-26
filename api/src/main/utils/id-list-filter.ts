/** The most ids one listing filter takes, e.g. the pricings or collections a user visited lately. */
export const MAX_IDS_PER_FILTER = 100;

/**
 * A query parameter listing ids, `name=a,b,c` (or repeated): the documents a
 * listing is narrowed to, lower-cased and without repeats. Blank or absent
 * means no filter; anything that is not a MongoDB id is refused (422).
 */
export function parseIdListFilter(value: unknown, param: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const ids = [
    ...new Set(
      (Array.isArray(value) ? value : [value])
        .join(',')
        .split(',')
        .map(id => id.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
  if (ids.length === 0) return undefined;
  if (ids.length > MAX_IDS_PER_FILTER || ids.some(id => !/^[a-f0-9]{24}$/.test(id))) {
    throw new Error(`INVALID DATA: \`${param}\` takes up to ${MAX_IDS_PER_FILTER} ids separated by commas`);
  }
  return ids;
}
