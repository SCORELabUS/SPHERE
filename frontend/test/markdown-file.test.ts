import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatBytes,
  MARKDOWN_MAX_BYTES,
  markdownFileError,
  markdownFileName,
  markdownTitle,
  readMarkdownText,
  safeMarkdownUrl,
} from '../src/modules/core/utils/markdown-file.ts';
import { isApiProduct } from '../src/modules/pricing/utils/api-product.ts';

test('takes only Markdown names, text types and files up to the limit', () => {
  assert.equal(markdownFileError({ name: 'capacity.md', size: 10, type: '' }), null);
  assert.equal(markdownFileError({ name: 'CAPACITY.MARKDOWN', size: 10, type: 'text/markdown' }), null);
  assert.equal(markdownFileError({ name: 'notes.md', size: 10, type: 'application/octet-stream' }), null);
  assert.match(markdownFileError({ name: 'capacity.txt', size: 10, type: 'text/plain' })!, /Markdown/);
  assert.match(markdownFileError({ name: 'chart.md', size: 10, type: 'image/png' })!, /not a text file/);
  assert.match(markdownFileError({ name: 'big.md', size: MARKDOWN_MAX_BYTES + 1, type: '' })!, /at most 256 KB/);
  assert.match(markdownFileError({ name: `${'x'.repeat(130)}.md`, size: 1, type: '' })!, /at most 120/);
});

test('checks the text as the API does: not empty, not binary, measured in UTF-8 bytes', () => {
  assert.deepEqual(readMarkdownText(' a.md ', '\uFEFF# Hello'), { fileName: 'a.md', content: '# Hello', size: 7 });
  assert.deepEqual(readMarkdownText('a.md', '   \n'), { error: 'The file is empty.' });
  assert.deepEqual(readMarkdownText('a.md', 'a\u0000b'), { error: 'The file is not a text file.' });
  // 'é' takes two bytes: just over the limit in bytes while under it in characters.
  const text = 'é'.repeat(MARKDOWN_MAX_BYTES / 2 + 1);
  assert.ok('error' in readMarkdownText('a.md', text));
  assert.equal((readMarkdownText('a.md', 'é') as { size: number }).size, 2);
});

test('titles a file after its first heading, or its name', () => {
  assert.equal(markdownTitle('Intro\n\n## Rate limits ##\n# Other', 'x.md'), 'Rate limits');
  assert.equal(markdownTitle('No heading here', 'fair_use-policy.markdown'), 'fair use policy');
  assert.equal(markdownTitle('#hashtag is not a heading', 'quota.md'), 'quota');
  assert.equal(markdownTitle('# ' + 'a'.repeat(300), 'x.md').length, 200);
});

test('names written Markdown after its first heading, or a fallback', () => {
  assert.equal(markdownFileName('Intro\n\n## Rate límits (v2) ##\n\nText'), 'rate-limits-v2.md');
  assert.equal(markdownFileName('No heading here', 'Consumption term'), 'consumption-term.md');
  assert.equal(markdownFileName('# ???', '!!!'), 'untitled.md');
  const long = markdownFileName(`# ${'word '.repeat(60)}`);
  assert.ok(long.length <= 120 && long.endsWith('.md') && !long.includes('-.md'), long);
  assert.equal(markdownFileError({ name: long, size: 1, type: '' }), null);
});

test('follows only web, mail and in-page addresses', () => {
  assert.equal(safeMarkdownUrl('https://example.com/a?b#c', 'link'), 'https://example.com/a?b#c');
  assert.equal(safeMarkdownUrl('mailto:team@example.com', 'link'), 'mailto:team@example.com');
  assert.equal(safeMarkdownUrl('#capacity', 'link'), '#capacity');
  assert.equal(safeMarkdownUrl('javascript:alert(1)', 'link'), null);
  assert.equal(safeMarkdownUrl('JaVaScRiPt:alert(1)', 'link'), null);
  assert.equal(safeMarkdownUrl('data:text/html,<script>alert(1)</script>', 'link'), null);
  assert.equal(safeMarkdownUrl('/api/v1/users/me', 'link'), null);
  assert.equal(safeMarkdownUrl('//evil.example.com', 'link'), null);
  assert.equal(safeMarkdownUrl('https://example.com/chart.png', 'image'), 'https://example.com/chart.png');
  assert.equal(safeMarkdownUrl('data:image/png;base64,AAAA', 'image'), null);
  assert.equal(safeMarkdownUrl('mailto:team@example.com', 'image'), null);
  assert.equal(safeMarkdownUrl('#anchor', 'image'), null);
});

test('writes sizes for people', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3 MB');
});

test('recognizes API products only by custom.type written exactly "api-product"', () => {
  assert.equal(isApiProduct({ custom: { type: 'api-product', course: 'FIS' } }), true);
  assert.equal(isApiProduct({ custom: { type: 'API-PRODUCT' } }), false);
  assert.equal(isApiProduct({ custom: { type: 'api product' } }), false);
  assert.equal(isApiProduct({ custom: {} }), false);
  assert.equal(isApiProduct({}), false);
  assert.equal(isApiProduct(null), false);
});
