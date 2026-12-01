import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceNode } from '../../../../api/serviceTreeApi';
import { termForDocument } from './consumptionTerms';
import ServiceConsumptionTerms from './ServiceConsumptionTerms';
import ConsumptionTermEditor from './ConsumptionTermEditor';
import MarkdownComposer from '../../../../../core/components/markdown-composer';
import { diffTrees, sameTree } from './tree';
import { parseTreeJson, treeToJson } from './treeJson';

vi.mock('../../../../../core/components/iconify', () => ({ default: () => null }));

const DOC = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const OTHER = 'b1b2c3d4e5f6a1b2c3d4e5f6';

const term = termForDocument(
  { id: DOC, fileName: 'fair-use.md', size: 42, createdAt: '', updatedAt: '' },
  'Intro\n\n# Fair use\n\nAt most 100 requests per minute.'
);

const node: ServiceNode = {
  id: 'api',
  parentId: null,
  name: 'API',
  description: '',
  kind: 'AUTONOMOUS',
  dependency: null,
  pricingIds: [],
  attributes: {},
  interfaces: [],
  consumptionTerms: [{ ...term, audience: 'students' }],
  links: [],
};

const resolvePricing = (reference: string) => ({ pricingId: reference });

describe('Consumption terms in the JSON shape', () => {
  it('titles a new term after the first heading of its file', () => {
    expect(term).toEqual({
      type: 'MARKDOWN',
      title: 'Fair use',
      description: '',
      documentId: DOC,
      fileName: 'fair-use.md',
      size: 42,
    });
  });

  it('writes terms with a lowercase type and reads them back unchanged', () => {
    const text = treeToJson([node], id => id);
    const written = JSON.parse(text).services[0].consumptionTerms;

    expect(written).toEqual([
      { type: 'markdown', title: 'Fair use', documentId: DOC, fileName: 'fair-use.md', size: 42, audience: 'students' },
    ]);
    const read = parseTreeJson(text, resolvePricing);
    expect('nodes' in read && sameTree(read.nodes, [node])).toBe(true);
  });

  it('says what is wrong with a term written by hand', () => {
    const json = (consumptionTerms: unknown) =>
      JSON.stringify({ services: [{ id: 'api', name: 'API', consumptionTerms }] });

    const errors = (consumptionTerms: unknown) => {
      const result = parseTreeJson(json(consumptionTerms), resolvePricing);
      return 'errors' in result ? result.errors.join(' | ') : '';
    };
    expect(errors('nope')).toContain('must be a list');
    expect(errors([{ documentId: DOC }])).toContain('needs a "title"');
    expect(errors([{ title: 'T' }])).toContain('"documentId"');
    expect(errors([{ title: 'T', documentId: DOC, type: 'link' }])).toContain('"markdown"');
    expect(errors([{ title: 'T', documentId: DOC }])).toBe('');
  });

  it('marks a service changed when one of its terms changes', () => {
    const changed = { ...node, consumptionTerms: [{ ...node.consumptionTerms[0], documentId: OTHER }] };

    expect([...diffTrees([node], [changed]).changed]).toEqual(['api']);
  });
});

describe('ServiceConsumptionTerms', () => {
  it('lists the terms and renders the Markdown of the one picked', async () => {
    const loadDocument = vi.fn(async (id: string) => (id === DOC ? '# Fair use\n\n**100** a minute' : '# Other'));
    const onSelect = vi.fn();
    const terms = [term, { ...term, title: 'Quotas', documentId: OTHER }];
    let view!: ReturnType<typeof create>;

    await act(async () => {
      view = create(
        <ServiceConsumptionTerms terms={terms} selected={1} onSelect={onSelect} loadDocument={loadDocument} />
      );
    });

    expect(loadDocument).toHaveBeenCalledWith(OTHER);
    const cards = view.root.findAll(item => item.type === 'button' && item.props['aria-pressed'] !== undefined);
    expect(cards.map(card => card.props['aria-pressed'])).toEqual([false, true]);
    expect(cards.every(card => String(card.props.className).includes('cursor-pointer'))).toBe(true);
    expect(view.root.findAllByType('h1').map(heading => heading.children.join(''))).toEqual(['Other']);

    act(() => cards[0].props.onClick());
    expect(onSelect).toHaveBeenCalledWith(0);
  });
});

describe('ConsumptionTermEditor', () => {
  const NEW_DOC = 'c1b2c3d4e5f6a1b2c3d4e5f6';
  const uploaded = (file: { fileName: string; content: string }) =>
    termForDocument({ id: NEW_DOC, fileName: file.fileName, size: 9, createdAt: '', updatedAt: '' }, file.content);
  const buttonNamed = (view: ReturnType<typeof create>, label: string) =>
    view.root.find(item => item.type === 'button' && item.children.includes(label));

  function renderEditor(terms = node.consumptionTerms) {
    const onChange = vi.fn();
    const onUpload = vi.fn(async (file: { fileName: string; content: string }) => uploaded(file));
    const loadDocument = vi.fn(async () => '# Fair use\n\nAt most 100 requests per minute.');
    let view!: ReturnType<typeof create>;
    act(() => {
      view = create(
        <ConsumptionTermEditor
          node={{ ...node, consumptionTerms: terms }}
          onChange={onChange}
          onUpload={onUpload}
          loadDocument={loadDocument}
        />
      );
    });
    return { view, onChange, onUpload, loadDocument };
  }

  it('writes a new term in place and adds it like an uploaded file', async () => {
    const { view, onChange, onUpload } = renderEditor([]);

    act(() => buttonNamed(view, 'Or write it here').props.onClick());
    const composer = view.root.findByType(MarkdownComposer);
    expect(composer.props.submitLabel).toBe('Add the term');

    await act(async () => {
      await composer.props.onSubmit({ fileName: 'quotas.md', content: '# Quotas', size: 8 });
    });
    expect(onUpload).toHaveBeenCalledWith({ fileName: 'quotas.md', content: '# Quotas', size: 8 });
    expect(onChange).toHaveBeenCalledWith(
      [expect.objectContaining({ title: 'Quotas', documentId: NEW_DOC, fileName: 'quotas.md' })],
      'consumptionTerms'
    );
    expect(view.root.findAllByType(MarkdownComposer)).toHaveLength(0);
  });

  it('edits the text of a term as a new file, keeping its title and name', async () => {
    const { view, onChange, onUpload, loadDocument } = renderEditor();

    await act(async () => buttonNamed(view, 'Edit the text').props.onClick());
    expect(loadDocument).toHaveBeenCalledWith(DOC);
    const composer = view.root.findByType(MarkdownComposer);
    expect(composer.props).toMatchObject({
      initialContent: '# Fair use\n\nAt most 100 requests per minute.',
      fileName: 'fair-use.md',
    });

    await act(async () => {
      await composer.props.onSubmit({ fileName: 'fair-use.md', content: '# Fair use\n\n50 a minute.', size: 23 });
    });
    expect(onUpload).toHaveBeenCalledTimes(1);
    const [terms, field] = onChange.mock.calls[0];
    expect(field).toBe('term:0:file');
    expect(terms[0]).toMatchObject({ title: 'Fair use', documentId: NEW_DOC, audience: 'students' });
    expect(view.root.findAllByType(MarkdownComposer)).toHaveLength(0);
  });
});
