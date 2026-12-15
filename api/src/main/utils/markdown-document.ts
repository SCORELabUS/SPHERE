import { MarkdownUpload } from '../types/models/MarkdownDocument';

/**
 * Limits of an uploaded Markdown file. The text is stored in its own MongoDB
 * document (`markdownDocuments`), far below the 16 MB a document may take,
 * and never inline in the service tree, which is one document per organization.
 * The web app checks the same limits before uploading (`core/utils/markdown-file.ts`).
 */
export const MARKDOWN_LIMITS = {
  /** 256 KB of UTF-8 text: a long datasheet with tables is a few dozen KB. */
  bytes: 256 * 1024,
  fileNameLength: 120,
};

export const MARKDOWN_EXTENSIONS = ['.md', '.markdown'];

/** Characters a file name cannot carry: path separators and control characters. */
const UNSAFE_NAME = /[\\/\u0000-\u001f\u007f]/;

/**
 * Checks an uploaded Markdown file, sent as JSON `{ fileName, content }`: a
 * name ending in .md or .markdown, and text (no NUL characters, which only
 * binary files carry) of at most `MARKDOWN_LIMITS.bytes`. A leading byte order
 * mark is dropped. The text is stored as given and rendered without raw HTML
 * by the web app, so nothing in it runs.
 */
export function parseMarkdownUpload(body: unknown): MarkdownUpload {
  const input = body as { fileName?: unknown; content?: unknown } | null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('INVALID DATA: Send the Markdown file as { fileName, content }');
  }
  const fileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  if (!fileName || fileName.length > MARKDOWN_LIMITS.fileNameLength || UNSAFE_NAME.test(fileName)) {
    throw new Error(
      `INVALID DATA: fileName must be a file name of 1 to ${MARKDOWN_LIMITS.fileNameLength} characters, without slashes`
    );
  }
  if (!MARKDOWN_EXTENSIONS.some(extension => fileName.toLowerCase().endsWith(extension))) {
    throw new Error('INVALID DATA: Only Markdown files (.md or .markdown) can be uploaded');
  }
  if (typeof input.content !== 'string') {
    throw new Error('INVALID DATA: content must be the text of the Markdown file');
  }
  const content = input.content.replace(/^\uFEFF/, '');
  if (!content.trim()) throw new Error('INVALID DATA: The Markdown file is empty');
  if (content.includes('\u0000')) throw new Error('INVALID DATA: The file is not a text file');
  const size = Buffer.byteLength(content, 'utf8');
  if (size > MARKDOWN_LIMITS.bytes) {
    throw new Error(`INVALID DATA: A Markdown file takes at most ${MARKDOWN_LIMITS.bytes / 1024} KB`);
  }
  return { fileName, content, size };
}
