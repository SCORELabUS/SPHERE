import { merge } from 'node-diff3';
import { parseMarkdownUpload } from '../../utils/markdown-document';

export interface ArtifactFormat {
  validate(content: unknown): string;
  merge(current: string, base: string, proposal: string): { content: string; conflict: boolean };
}

export const markdown: ArtifactFormat = {
  validate(content) {
    return parseMarkdownUpload({ fileName: 'agreement.md', content }).content;
  },
  merge(current, base, proposal) {
    if (current === base || current === proposal) return { content: proposal, conflict: false };
    if (proposal === base) return { content: current, conflict: false };
    const lines = [current, base, proposal].map(s => s.split('\n'));
    // Bound the worst-case LCS work on highly repetitive documents.
    if (lines.some(l => l.length > 2000))
      return {
        content: ['<<<<<<< current', current, '=======', proposal, '>>>>>>> proposed'].join('\n'),
        conflict: true,
      };
    const result = merge(lines[0], lines[1], lines[2]);
    return { content: result.result.join('\n'), conflict: result.conflict };
  },
};
export const formats = { 'consumption-term': markdown };
