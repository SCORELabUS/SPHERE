// Markdown files uploaded to SPHERE (consumption terms of services, pricing
// datasheets...). The API checks the same limits (api/src/main/utils/markdown-document.ts):
// a .md or .markdown name and at most 256 KB of UTF-8 text.

/** The largest file taken, in bytes of UTF-8 text. */
export const MARKDOWN_MAX_BYTES = 256 * 1024;
export const MARKDOWN_EXTENSIONS = ['.md', '.markdown'];
/** For the `accept` of a file input: the extensions, and the types browsers give them. */
export const MARKDOWN_ACCEPT = '.md,.markdown,text/markdown,text/x-markdown';
const FILE_NAME_LENGTH = 120;

/** A Markdown file read and checked, ready to upload as `{ fileName, content }`. */
export interface MarkdownFile {
  fileName: string;
  content: string;
  /** Bytes of the text in UTF-8, as the API counts them. */
  size: number;
}

/** "12.4 KB": a size for people. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(size / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/**
 * Why a picked file cannot be a Markdown file, before reading it: its name,
 * its size, or a type that is not text (browsers often give .md files none).
 */
export function markdownFileError(file: { name: string; size: number; type?: string }): string | null {
  const name = file.name.trim();
  if (!MARKDOWN_EXTENSIONS.some(extension => name.toLowerCase().endsWith(extension))) {
    return 'Pick a Markdown file (.md or .markdown).';
  }
  if (!name || name.length > FILE_NAME_LENGTH || /[\\/]/.test(name)) {
    return `The file name must have at most ${FILE_NAME_LENGTH} characters.`;
  }
  if (file.type && !file.type.startsWith('text/') && file.type !== 'application/octet-stream') {
    return 'The file is not a text file.';
  }
  if (file.size > MARKDOWN_MAX_BYTES) {
    return `The file takes ${formatBytes(file.size)}; a Markdown file can take at most ${formatBytes(MARKDOWN_MAX_BYTES)}.`;
  }
  return null;
}

/** Checks the text of a Markdown file as the API will (empty, binary, too large). */
export function readMarkdownText(fileName: string, text: string): MarkdownFile | { error: string } {
  const content = text.replace(/^\uFEFF/, '');
  if (!content.trim()) return { error: 'The file is empty.' };
  if (content.includes('\u0000')) return { error: 'The file is not a text file.' };
  const size = new TextEncoder().encode(content).length;
  if (size > MARKDOWN_MAX_BYTES) {
    return { error: `The file takes ${formatBytes(size)}; a Markdown file can take at most ${formatBytes(MARKDOWN_MAX_BYTES)}.` };
  }
  return { fileName: fileName.trim(), content, size };
}

/** Reads a picked file as Markdown, or throws an Error saying why it cannot be one. */
export async function readMarkdownFile(file: File): Promise<MarkdownFile> {
  const problem = markdownFileError(file);
  if (problem) throw new Error(problem);
  const result = readMarkdownText(file.name, await file.text());
  if ('error' in result) throw new Error(result.error);
  return result;
}

/** A title for a Markdown file: its first heading, or its name without the extension. */
export function markdownTitle(content: string, fileName: string, maxLength = 200): string {
  const heading = /^\s{0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(content)?.[1]?.trim();
  const fromName = fileName
    .replace(/\.(md|markdown)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return (heading || fromName || 'Untitled').slice(0, maxLength);
}

/**
 * A file name for Markdown written in SPHERE rather than uploaded: its first
 * heading in lowercase words joined by hyphens ("Rate limits" →
 * `rate-limits.md`), or `fallback` when it has none.
 */
export function markdownFileName(content: string, fallback = 'untitled'): string {
  const heading = /^\s{0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(content)?.[1] ?? '';
  const slug = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, FILE_NAME_LENGTH - '.md'.length)
      .replace(/-+$/, '');
  return `${slug(heading) || slug(fallback) || 'untitled'}.md`;
}

/**
 * The address a Markdown link or image may point to, or null when it may not
 * be followed: absolute http(s) addresses, plus mail addresses and in-page
 * anchors for links. Anything else (javascript:, data:, paths inside SPHERE...)
 * is shown as plain text.
 */
export function safeMarkdownUrl(url: string, kind: 'link' | 'image'): string | null {
  const value = url.trim();
  if (!value) return null;
  if (kind === 'link' && /^#[^\s#]*$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.hostname ? value : null;
    if (kind === 'link' && parsed.protocol === 'mailto:') return value;
    return null;
  } catch {
    return null;
  }
}
