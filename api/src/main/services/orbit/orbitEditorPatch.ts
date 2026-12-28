import YAML, { isMap, isPair, isScalar, isSeq, type Document, type Node, type Pair, type YAMLMap } from 'yaml';
import { cleanTag, declareTags, orderFeatures, placeNewFeatures, RECOMMENDED_ORDER, tagsInOrder, withTag } from './orbitFeatureOrder';

/**
 * How ORBIT's changes to a pricing in the editor are applied: a JSON Patch
 * (RFC 6902) on the document read as data, written back into the user's own
 * text so that only what changed is rewritten, and, for a document that is not
 * valid YAML yet, plain find-and-replace edits on its text. Pure: no I/O.
 */

export type PatchOperation =
  | { op: 'add' | 'replace' | 'test'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'copy' | 'move'; from: string; path: string };

export interface TextEdit {
  find: string;
  replace: string;
}

export const MAX_PATCH_OPERATIONS = 200;
export const MAX_TEXT_EDITS = 20;
const OPERATIONS = ['add', 'remove', 'replace', 'move', 'copy', 'test'];
// Keys that would reach an object's prototype rather than its data.
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** A change that cannot be applied, worded for the model to correct it. */
export class PatchError extends Error {}

/** The operations of a model's answer, or a PatchError saying what is wrong with them. */
export function parseJsonPatch(raw: unknown): PatchOperation[] {
  if (!Array.isArray(raw)) throw new PatchError('"patch" must be an array of operations.');
  if (raw.length > MAX_PATCH_OPERATIONS) {
    throw new PatchError(`A patch has at most ${MAX_PATCH_OPERATIONS} operations.`);
  }
  return raw.map((item, index) => {
    const where = `Operation ${index + 1}`;
    if (!isPlainObject(item)) throw new PatchError(`${where} is not an object.`);
    const { op, path, from } = item as Record<string, unknown>;
    if (typeof op !== 'string' || !OPERATIONS.includes(op)) {
      throw new PatchError(`${where} has an unknown "op"; use one of ${OPERATIONS.join(', ')}.`);
    }
    if (typeof path !== 'string') throw new PatchError(`${where} needs a "path".`);
    pointerTokens(path, where);
    if (op === 'copy' || op === 'move') {
      if (typeof from !== 'string') throw new PatchError(`${where} (${op}) needs a "from".`);
      pointerTokens(from, where);
      return { op, from, path };
    }
    if (op === 'remove') return { op, path };
    if (!('value' in item)) throw new PatchError(`${where} (${op}) needs a "value".`);
    return { op: op as 'add' | 'replace' | 'test', path, value: withInfinity((item as Record<string, unknown>).value) };
  });
}

/** JSON has no infinity, so the model writes an unlimited value as YAML does, in quotes: ".inf". */
function withInfinity(value: unknown): unknown {
  if (typeof value === 'string' && /^\+?\.inf$/i.test(value.trim())) return Number.POSITIVE_INFINITY;
  if (Array.isArray(value)) return value.map(withInfinity);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withInfinity(inner)]));
  return value;
}

/** Applies a JSON Patch to a copy of `document` and returns the copy. */
export function applyJsonPatch(document: unknown, operations: PatchOperation[]): unknown {
  let root = clone(document);
  operations.forEach((operation, index) => {
    const where = `Operation ${index + 1} (${operation.op} ${operation.path})`;
    const path = pointerTokens(operation.path, where);
    switch (operation.op) {
      case 'add':
      case 'replace':
        root = put(root, path, clone(operation.value), where);
        break;
      case 'remove':
        root = take(root, path, where).root;
        break;
      case 'copy': {
        const value = read(root, pointerTokens(operation.from, where), where);
        root = put(root, path, clone(value), where);
        break;
      }
      case 'move': {
        const from = pointerTokens(operation.from, where);
        if (startsWith(path, from) && path.length > from.length) {
          throw new PatchError(`${where} cannot move an element inside itself.`);
        }
        root = rename(root, from, path) ?? put(take(root, from, where).root, path, read(root, from, where), where);
        break;
      }
      case 'test':
        if (!sameValue(read(root, path, where), operation.value)) {
          throw new PatchError(`${where} failed: the value there is different.`);
        }
        break;
    }
  });
  return root;
}

// Maps whose entries users read in order of price: the pricing shows them as written.
const PRICED_MAPS = ['plans', 'addOns'];
// Maps the model may reorder with "order"; their order is the order users see.
export const ORDERABLE_MAPS = ['plans', 'addOns', 'features', 'usageLimits'];

/**
 * Reorders maps of the document as the model's "order" lists them, e.g.
 * {"plans": ["BASIC", "SILVER", "GOLD"]}: the entries listed take the places
 * they held among themselves, in the listed order, and the others stay put.
 * Cheaper and surer than a patch, which can only reorder by writing a map again.
 * {"features": "recommended"} puts them all in the order of `orbitFeatureOrder.ts`.
 */
export function applyOrder(document: unknown, raw: unknown): unknown {
  if (raw === undefined || raw === null) return document;
  if (!isPlainObject(raw)) throw new PatchError('"order" must be an object such as {"plans": ["BASIC", "PRO"]}.');
  let result = document;
  for (const [name, list] of Object.entries(raw)) {
    const map = isPlainObject(result) ? result[name] : undefined;
    if (!ORDERABLE_MAPS.includes(name) || !isPlainObject(map) || !isPlainObject(result)) {
      throw new PatchError(`"order" reorders only ${ORDERABLE_MAPS.join(', ')} that the document has, not "${name}".`);
    }
    if (name === 'features' && list === RECOMMENDED_ORDER) {
      result = orderFeatures(result);
      continue;
    }
    if (!Array.isArray(list) || list.some(key => typeof key !== 'string')) {
      throw new PatchError(`"order.${name}" must be a list of names.`);
    }
    const missing = list.find(key => !Object.prototype.hasOwnProperty.call(map, key));
    if (missing !== undefined) throw new PatchError(`"order.${name}" names "${missing}", which is not in ${name}.`);
    if (new Set(list).size !== list.length) throw new PatchError(`"order.${name}" names an entry twice.`);
    const queue = [...(list as string[])];
    const keys = Object.keys(map).map(key => (list.includes(key) ? queue.shift()! : key));
    result = { ...result, [name]: Object.fromEntries(keys.map(key => [key, map[key]])) };
  }
  return result;
}

/**
 * Gives features a tag as the model's "tags" lists them, e.g.
 * {"Security": ["sso", "auditLog"]}: a few words per feature, where a patch
 * needs an operation for each. The features not listed keep theirs.
 */
export function applyTags(document: unknown, raw: unknown): unknown {
  if (raw === undefined || raw === null) return document;
  if (!isPlainObject(raw)) throw new PatchError('"tags" must be an object such as {"Security": ["sso", "auditLog"]}.');
  if (Object.keys(raw).length === 0) return document;
  if (!isPlainObject(document) || !isPlainObject(document.features)) throw new PatchError('"tags" groups features, and the document has none.');
  const features = { ...document.features };
  const known = tagsInOrder(document);
  const given = new Set<string>();
  for (const [name, list] of Object.entries(raw)) {
    const tag = cleanTag(name, known);
    if (!tag) throw new PatchError('"tags" has a tag without a name.');
    if (!Array.isArray(list) || list.some(item => typeof item !== 'string')) throw new PatchError(`"tags.${name}" must be a list of feature names.`);
    for (const key of list as string[]) {
      const feature = Object.prototype.hasOwnProperty.call(features, key) ? features[key] : undefined;
      if (!isPlainObject(feature)) throw new PatchError(`"tags.${name}" names "${key}", which is not in features.`);
      if (given.has(key)) throw new PatchError(`"tags" names "${key}" twice: a feature has one tag.`);
      given.add(key);
      features[key] = withTag(feature, tag);
    }
    if (!known.includes(tag)) known.push(tag);
  }
  return { ...document, features };
}

/**
 * JSON Patch can only append a new key, so a plan or add-on the patch added at
 * the end of its map goes after the last one that costs no more (before the
 * first priced one if it is the cheapest), as long as the others rise in price.
 * One without a numeric price stays last. New features go where the recommended
 * order puts them, with their tags declared; nothing else moves.
 */
export function placeNewEntries(before: unknown, after: unknown): unknown {
  if (!isPlainObject(before) || !isPlainObject(after)) return after;
  let result = after;
  for (const name of PRICED_MAPS) {
    const old = before[name];
    const next = after[name];
    if (!isPlainObject(old) || !isPlainObject(next)) continue;
    const placed = placeByPrice(Object.keys(old), next);
    if (placed) result = { ...result, [name]: placed };
  }
  return placeNewFeatures(before, declareTags(before, result));
}

function placeByPrice(oldKeys: string[], next: Record<string, unknown>): Record<string, unknown> | null {
  const keys = Object.keys(next);
  // Kept entries in their old order: a map the patch reordered stays as it is.
  const kept = keys.filter(key => oldKeys.includes(key));
  if (kept.join('\u0000') !== oldKeys.filter(key => key in next).join('\u0000')) return null;
  // Only the new keys at the end were appended; one elsewhere was placed (or renamed) there.
  let split = keys.length;
  while (split > 0 && !oldKeys.includes(keys[split - 1])) split--;
  if (split === keys.length || split === 0) return null;
  const order = keys.slice(0, split);
  const prices = order.map(key => priceOf(next[key])).filter((price): price is number => price !== null);
  if (prices.length === 0 || prices.some((price, index) => index > 0 && price < prices[index - 1])) return null;

  for (const key of keys.slice(split)) {
    const price = priceOf(next[key]);
    if (price === null) {
      order.push(key);
      continue;
    }
    let at = order.findIndex(other => priceOf(next[other]) !== null);
    order.forEach((other, index) => {
      const otherPrice = priceOf(next[other]);
      if (otherPrice !== null && otherPrice <= price) at = index + 1;
    });
    order.splice(at, 0, key);
  }
  if (order.join('\u0000') === keys.join('\u0000')) return null;
  return Object.fromEntries(order.map(key => [key, next[key]]));
}

/** A plan's or add-on's price when it is a number (not an expression or "Contact sales"). */
function priceOf(entry: unknown): number | null {
  const price = isPlainObject(entry) ? entry.price : undefined;
  if (typeof price === 'number') return Number.isFinite(price) ? price : null;
  if (typeof price === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(price)) return Number(price);
  return null;
}

/**
 * Applies find-and-replace edits in order. Each `find` must appear exactly once
 * in the text as it stands when its edit is applied.
 */
export function applyTextEdits(text: string, raw: unknown): string {
  if (!Array.isArray(raw)) throw new PatchError('"edits" must be an array of {"find", "replace"}.');
  if (raw.length > MAX_TEXT_EDITS) throw new PatchError(`At most ${MAX_TEXT_EDITS} edits.`);
  return raw.reduce<string>((current, edit, index) => {
    const where = `Edit ${index + 1}`;
    if (!isPlainObject(edit) || typeof edit.find !== 'string' || typeof edit.replace !== 'string') {
      throw new PatchError(`${where} needs "find" and "replace" texts.`);
    }
    if (!edit.find) throw new PatchError(`${where} has an empty "find".`);
    const at = current.indexOf(edit.find);
    if (at === -1) throw new PatchError(`${where}: its "find" text is not in the document; copy it exactly.`);
    if (current.indexOf(edit.find, at + 1) !== -1) {
      throw new PatchError(`${where}: its "find" text appears more than once; include more lines.`);
    }
    return current.slice(0, at) + edit.replace + current.slice(at + edit.find.length);
  }, text);
}

/**
 * Writes `next` as YAML, keeping the text of `original` wherever its data did
 * not change: comments, quotes and line breaks stay, and only the entries that
 * changed are written again. Falls back to writing the whole document when the
 * original cannot be followed (anchors, unusual layouts).
 */
export function writePatchedYaml(original: string, next: unknown): string {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const text = eol === '\r\n' ? original.replace(/\r\n/g, '\n') : original;
  let result: string | null = null;
  try {
    let source = text;
    let doc = YAML.parseDocument(source);
    if (doc.errors.length === 0 && doc.contents) {
      // Entries `next` puts in another order are first moved with their own text,
      // then what changed is written into the moved text.
      const mover = new SplicingWriter(source, doc);
      const moves = mover.reorder(doc.contents as Node, next, 0);
      const moved = moves.length ? mover.apply(moves) : null;
      const movedDoc = moved === null ? null : YAML.parseDocument(moved);
      if (moved !== null && movedDoc && movedDoc.errors.length === 0 && movedDoc.contents) {
        source = moved;
        doc = movedDoc;
      }
    }
    if (doc.errors.length === 0 && doc.contents) {
      const writer = new SplicingWriter(source, doc);
      const edits = writer.node(doc.contents as Node, next, 0);
      if (edits) result = writer.apply(edits);
    }
  } catch {
    result = null;
  }
  if (result !== null && !readsAs(result, next)) result = null;
  if (result === null) result = YAML.stringify(next, { lineWidth: 0 });
  return eol === '\r\n' ? result.replace(/\n/g, '\r\n') : result;
}

/** Whether a spliced text is valid YAML holding exactly `next`. */
function readsAs(text: string, next: unknown): boolean {
  try {
    return sameValue(parseYaml(text), next);
  } catch {
    return false;
  }
}

/** The data of a YAML text, as `writePatchedYaml` and the patch see it. */
export function parseYaml(text: string): unknown {
  return YAML.parse(text, { maxAliasCount: 100 });
}

/** Whether a text parses as YAML; the first problem otherwise. */
export function yamlSyntaxError(text: string): string | null {
  const doc = YAML.parseDocument(text);
  const [first] = doc.errors;
  return first ? first.message.split('\n')[0] : null;
}

// ---------------------------------------------------------------------------

interface Splice {
  start: number;
  end: number;
  text: string;
}

/** Turns the differences between a parsed document and new data into text splices. */
class SplicingWriter {
  private indentUnit: number;
  private indentSeq: boolean;

  constructor(private text: string, private doc: Document) {
    this.indentUnit = detectIndent(text);
    this.indentSeq = detectIndentSeq(text, doc);
  }

  /**
   * The text with the splices made, or null when two overlap. Splices come in
   * text order, so at one offset (the end of a map that is also the end of the
   * map holding it) a nested map's new keys stay before the outer map's, and
   * an insertion goes before a pair written again there.
   */
  apply(splices: Splice[]): string | null {
    const ordered = splices
      .map((splice, index) => ({ splice, index }))
      .sort(
        (a, b) =>
          a.splice.start - b.splice.start ||
          Number(a.splice.end > a.splice.start) - Number(b.splice.end > b.splice.start) ||
          a.index - b.index
      );
    let out = '';
    let at = 0;
    for (const { splice } of ordered) {
      if (splice.start < at) return null;
      out += this.text.slice(at, splice.start) + splice.text;
      at = splice.end;
    }
    return out + this.text.slice(at);
  }

  /** Splices that turn `node` into `next`; null when only a full rewrite would do. */
  node(node: Node, next: unknown, depth: number): Splice[] | null {
    if (sameValue(node.toJS(this.doc), next)) return [];
    // An emptied map is written as "{}": a key left without entries would read as null.
    if (!isMap(node) || node.flow || !isPlainObject(next) || node.items.length === 0 || Object.keys(next).length === 0) {
      return null;
    }
    return this.map(node, next, depth);
  }

  private map(map: YAMLMap, next: Record<string, unknown>, depth: number): Splice[] | null {
    const pairs = map.items as Pair[];
    const keys: string[] = [];
    for (const pair of pairs) {
      if (!isScalar(pair.key) || !pair.key.range) return null;
      keys.push(String(pair.key.value));
    }
    if (new Set(keys).size !== keys.length) return null;
    const nextKeys = Object.keys(next);
    // Kept keys keep their order (`reorder` already moved them); otherwise the map is written again whole.
    const kept = nextKeys.filter(key => keys.includes(key));
    if (kept.join('\u0000') !== keys.filter(key => key in next).join('\u0000')) return null;

    const column = this.columnOf((pairs[0].key as Node).range![0]);
    const splices: Splice[] = [];

    pairs.forEach((pair, index) => {
      const key = keys[index];
      const start = this.lineStart((pair.key as Node).range![0]);
      const end = this.pairEnd(pair);
      if (!(key in next)) {
        splices.push(this.splice(start, end, ''));
        return;
      }
      const value = pair.value as Node | null;
      if (value && sameValue(value.toJS(this.doc), next[key])) return;
      const inner = value && isMap(value) && !value.flow && depth < 32 ? this.node(value, next[key], depth + 1) : null;
      splices.push(...(inner ?? [this.splice(start, end, this.renderPair(key, next[key], column))]));
    });

    // New keys go right after the key that precedes them in the new order.
    let insertAt = this.lineStart((pairs[0].key as Node).range![0]);
    let pending: string[] = [];
    const flush = () => {
      if (pending.length) splices.push(this.splice(insertAt, insertAt, pending.join('')));
      pending = [];
    };
    for (const key of nextKeys) {
      const index = keys.indexOf(key);
      if (index === -1) {
        pending.push(this.renderPair(key, next[key], column));
      } else {
        flush();
        insertAt = this.pairEnd(pairs[index]);
      }
    }
    flush();
    return splices;
  }

  /**
   * Splices that put the entries of each block map in the order `next` gives
   * them, moving each entry's own text and the comment right above it; blank
   * lines and other comments between entries stay where they were, and entries
   * `next` drops keep their place.
   * Maps that cannot be followed are left to `node`, which writes them again.
   */
  reorder(node: Node, next: unknown, depth: number): Splice[] {
    if (!isMap(node) || node.flow || !isPlainObject(next) || node.items.length === 0 || depth > 32) return [];
    const pairs = node.items as Pair[];
    const keys: string[] = [];
    for (const pair of pairs) {
      if (!isScalar(pair.key) || !pair.key.range) return [];
      keys.push(String(pair.key.value));
    }
    if (new Set(keys).size !== keys.length) return [];
    const kept = Object.keys(next).filter(key => keys.includes(key));
    if (kept.join('\u0000') === keys.filter(key => key in next).join('\u0000')) {
      return pairs.flatMap((pair, index) =>
        keys[index] in next && pair.value ? this.reorder(pair.value as Node, next[keys[index]], depth + 1) : []
      );
    }

    // Each entry must start its own line and end before the next one starts.
    const starts = pairs.map(pair => this.lineStart((pair.key as Node).range![0]));
    const ends = pairs.map(pair => this.pairEnd(pair));
    if (pairs.some((pair, index) => this.text.slice(starts[index], (pair.key as Node).range![0]).trim() !== '')) return [];
    if (ends.some((end, index) => index < pairs.length - 1 && end > starts[index + 1])) return [];
    pairs.forEach((pair, index) => {
      const column = this.columnOf((pair.key as Node).range![0]);
      ends[index] = this.commentsBelow(ends[index], column);
      starts[index] = this.commentsAbove(starts[index], column, index > 0 ? ends[index - 1] : 0);
    });
    const blocks = pairs.map((_, index) => {
      const block = this.text.slice(starts[index], ends[index]);
      return block.endsWith('\n') ? block : `${block}\n`;
    });

    const queue = [...kept];
    let text = '';
    keys.forEach((key, index) => {
      text += key in next ? blocks[keys.indexOf(queue.shift()!)] : blocks[index];
      if (index < keys.length - 1) text += this.text.slice(ends[index], starts[index + 1]);
    });
    return [{ start: starts[0], end: ends[ends.length - 1], text }];
  }

  /** Where the comment lines right above an entry start, up to a blank line, the entry before or a comment of an outer level. */
  private commentsAbove(start: number, column: number, floor: number): number {
    let at = start;
    while (at > floor) {
      const previous = this.lineStart(at - 1);
      const comment = /^( *)#/.exec(this.text.slice(previous, at));
      if (previous < floor || !comment || comment[1].length !== column) break;
      at = previous;
    }
    return at;
  }

  /** Where the comment lines right below an entry end, when they are indented as part of it. */
  private commentsBelow(end: number, column: number): number {
    let at = end;
    while (at < this.text.length) {
      const newline = this.text.indexOf('\n', at);
      const next = newline === -1 ? this.text.length : newline + 1;
      const comment = /^( *)#/.exec(this.text.slice(at, next));
      if (!comment || comment[1].length <= column) break;
      at = next;
    }
    return at;
  }

  private renderPair(key: string, value: unknown, column: number): string {
    const rendered = YAML.stringify({ [key]: value }, {
      lineWidth: 0,
      indent: this.indentUnit,
      indentSeq: this.indentSeq,
    });
    const pad = ' '.repeat(column);
    return rendered
      .split('\n')
      .filter((line, index, lines) => line !== '' || index < lines.length - 1)
      .map(line => (line ? pad + line : line))
      .join('\n') + '\n';
  }

  private lineStart(offset: number): number {
    return this.text.lastIndexOf('\n', offset - 1) + 1;
  }

  private columnOf(offset: number): number {
    return offset - this.lineStart(offset);
  }

  /** Just past the newline that ends a pair's last line (its trailing comment included). */
  private pairEnd(pair: Pair): number {
    const end = Math.max((pair.key as Node).range![1], this.contentEnd(pair.value as Node | null));
    if (end > 0 && this.text[end - 1] === '\n') return end;
    const newline = this.text.indexOf('\n', end);
    return newline === -1 ? this.text.length : newline + 1;
  }

  /**
   * Where a node's own text ends. A block map or list's range also takes the
   * blank lines, comments and indentation after its last entry, up to the next
   * key, so it ends where its last entry does.
   */
  private contentEnd(node: Node | null): number {
    if (!node?.range) return 0;
    if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0) {
      const last = node.items[node.items.length - 1];
      if (isPair(last)) return Math.max((last.key as Node | null)?.range?.[1] ?? 0, this.contentEnd(last.value as Node | null));
      return this.contentEnd(last as Node);
    }
    return node.range[1];
  }

  /** A splice that starts a line, even after a last line without its newline. */
  private splice(start: number, end: number, text: string): Splice {
    const needsBreak = text !== '' && start > 0 && this.text[start - 1] !== '\n';
    return { start, end, text: needsBreak ? `\n${text}` : text };
  }
}

function detectIndent(text: string): number {
  const match = /^[^\s#][^\n]*:\s*\n( +)[^\s-]/m.exec(text);
  const width = match?.[1].length ?? 2;
  return width >= 1 && width <= 8 ? width : 2;
}

/** Whether block sequences are indented under their key ("  - a") rather than level with it ("- a"). */
function detectIndentSeq(text: string, doc: Document): boolean {
  let indented: boolean | null = null;
  YAML.visit(doc, {
    Pair(_, pair) {
      const value = pair.value as Node | null;
      if (indented !== null || !isSeq(value) || value.flow || !value.range || !(pair.key as Node)?.range) return;
      const keyColumn = (pair.key as Node).range![0] - (text.lastIndexOf('\n', (pair.key as Node).range![0] - 1) + 1);
      const itemColumn = value.range[0] - (text.lastIndexOf('\n', value.range[0] - 1) + 1);
      indented = itemColumn > keyColumn;
      return YAML.visit.BREAK;
    },
  });
  return indented ?? true;
}

// ---------------------------------------------------------------------------

function pointerTokens(pointer: string, where: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new PatchError(`${where}: a path starts with "/", e.g. "/plans/PRO/price".`);
  const tokens = pointer.slice(1).split('/').map(token => token.replace(/~1/g, '/').replace(/~0/g, '~'));
  for (const token of tokens) {
    if (FORBIDDEN_KEYS.has(token)) throw new PatchError(`${where}: "${token}" is not allowed in a path.`);
  }
  return tokens;
}

function read(root: unknown, path: string[], where: string): unknown {
  let current = root;
  for (const token of path) {
    if (Array.isArray(current)) {
      const index = arrayIndex(token, current.length - 1, where);
      current = current[index];
    } else if (isPlainObject(current) && Object.prototype.hasOwnProperty.call(current, token)) {
      current = current[token];
    } else {
      throw new PatchError(`${where}: there is nothing at "/${path.join('/')}".`);
    }
  }
  return current;
}

/** Sets a value, creating missing maps on the way (models often "replace" a new key). */
function put(root: unknown, path: string[], value: unknown, where: string): unknown {
  if (path.length === 0) return value;
  const parentPath = path.slice(0, -1);
  const key = path[path.length - 1];
  let base = root;
  if (!isPlainObject(base) && !Array.isArray(base)) base = {};
  let parent: unknown = base;
  for (let i = 0; i < parentPath.length; i++) {
    const token = parentPath[i];
    if (Array.isArray(parent)) {
      parent = parent[arrayIndex(token, parent.length - 1, where)];
    } else if (isPlainObject(parent)) {
      if (!isPlainObject(parent[token]) && !Array.isArray(parent[token])) parent[token] = {};
      parent = parent[token];
    }
    if (!isPlainObject(parent) && !Array.isArray(parent)) {
      throw new PatchError(`${where}: "/${parentPath.slice(0, i + 1).join('/')}" is not a map or a list.`);
    }
  }
  if (Array.isArray(parent)) {
    const index = key === '-' ? parent.length : arrayIndex(key, parent.length, where);
    parent.splice(index, 0, value);
  } else {
    (parent as Record<string, unknown>)[key] = value;
  }
  return base;
}

function take(root: unknown, path: string[], where: string): { root: unknown; value: unknown } {
  if (path.length === 0) throw new PatchError(`${where}: the whole document cannot be removed.`);
  const parent = read(root, path.slice(0, -1), where);
  const key = path[path.length - 1];
  if (Array.isArray(parent)) {
    const index = arrayIndex(key, parent.length - 1, where);
    const [value] = parent.splice(index, 1);
    return { root, value };
  }
  if (!isPlainObject(parent) || !Object.prototype.hasOwnProperty.call(parent, key)) {
    throw new PatchError(`${where}: there is nothing at "/${path.join('/')}".`);
  }
  const value = parent[key];
  delete parent[key];
  return { root, value };
}

/** A move within the same map renames the key where it is, so the order stays. */
function rename(root: unknown, from: string[], path: string[]): unknown | null {
  if (from.length === 0 || path.length !== from.length || !startsWith(path, from.slice(0, -1))) return null;
  let parent: unknown;
  try {
    parent = read(root, from.slice(0, -1), '');
  } catch {
    return null;
  }
  const oldKey = from[from.length - 1];
  const newKey = path[path.length - 1];
  if (!isPlainObject(parent) || !Object.prototype.hasOwnProperty.call(parent, oldKey)) return null;
  if (oldKey === newKey) return root;
  const entries = Object.entries(parent).filter(([key]) => key !== newKey);
  for (const key of Object.keys(parent)) delete parent[key];
  for (const [key, value] of entries) parent[key === oldKey ? newKey : key] = value;
  return root;
}

function arrayIndex(token: string, max: number, where: string): number {
  if (!/^(0|[1-9]\d*)$/.test(token)) throw new PatchError(`${where}: "${token}" is not a list index.`);
  const index = Number(token);
  if (index > max) throw new PatchError(`${where}: index ${index} is past the end of the list.`);
  return index;
}

function startsWith(path: string[], prefix: string[]): boolean {
  return prefix.every((token, index) => path[index] === token);
}

function clone<T>(value: T): T {
  // Not through JSON, which turns .inf (an unlimited usage limit) into null.
  return structuredClone(value);
}

/** Same data, keys in the same order: the order of plans and features is shown to users. */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, writeInfinity) === JSON.stringify(b, writeInfinity);
}

/** JSON writes .inf as null: an unlimited value is not the same as none. */
function writeInfinity(_key: string, value: unknown): unknown {
  return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
