import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceNode } from '../../../../api/serviceTreeApi';

import ServiceConsumptionTerms from './ServiceConsumptionTerms';
import ConsumptionTermEditor from './ConsumptionTermEditor';

import { diffTrees, sameTree } from './tree';
import { parseTreeJson, treeToJson } from './treeJson';

vi.mock('../../../../../core/components/iconify', () => ({ default: () => null }));

const DOC = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const OTHER = 'b1b2c3d4e5f6a1b2c3d4e5f6';

const term = {
  type: 'MARKDOWN',
  documentId: DOC,
  title: 'Fair use',
  description: '',
  fileName: 'fair-use.md',
  size: 42,
};
const artifact = { ...term, type: 'ARTIFACT', documentId: OTHER, fileName: '1.0', size: 0 };
vi.mock('../../../../../artifacts/api', () => ({
  useTerms: () => ({ data: [{ id: OTHER, name: 'Fair use', description: '', version: '1.0' }] }),
}));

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
  it('writes only references and keeps existing legacy files read-only', () => {
    const source = [{ ...node, consumptionTerms: [...node.consumptionTerms, artifact] }];
    const text = treeToJson(source, id => id);
    expect(JSON.parse(text).services[0].consumptionTerms).toEqual([
      { type: 'markdown', documentId: DOC },
      { type: 'artifact', documentId: OTHER },
    ]);
    const read = parseTreeJson(text, resolvePricing, source);
    expect('nodes' in read && sameTree(read.nodes, source)).toBe(true);
    expect(parseTreeJson(text, resolvePricing)).toHaveProperty('errors');
  });
  it('accepts an artifact ID and rejects embedded text and duplicate links', () => {
    const parse = (terms: unknown[]) =>
      parseTreeJson(
        JSON.stringify({ services: [{ id: 'api', name: 'API', consumptionTerms: terms }] }),
        resolvePricing
      );
    const ref = { type: 'artifact', documentId: OTHER };
    expect(parse([ref])).toHaveProperty('nodes');
    for (const invalid of [
      [ref, ref],
      [{ ...ref, content: '# Inline' }],
      [{ ...ref, type: 'markdown' }],
      [{ documentId: 'bad' }],
    ])
      expect(parse(invalid)).toHaveProperty('errors');
  });

  it('marks a service changed when one of its terms changes', () => {
    const changed = {
      ...node,
      consumptionTerms: [{ ...node.consumptionTerms[0], documentId: OTHER }],
    };

    expect([...diffTrees([node], [changed]).changed]).toEqual(['api']);
  });
});

describe('ServiceConsumptionTerms', () => {
  it('lists the terms and renders the semantic tables of the one picked', async () => {
    const loadDocument = vi.fn(async (id: string) =>
      id === DOC
        ? '# Fair use\n\n**100** a minute'
        : '# Other\n\n| Quota | Status |\n| --- | --- |\n| [pricing] 100/min | :cell[Near limit]{type=warning} |'
    );
    const onSelect = vi.fn();
    const terms = [term, { ...term, title: 'Quotas', documentId: OTHER }];
    let view!: ReturnType<typeof create>;

    await act(async () => {
      view = create(
        <ServiceConsumptionTerms
          terms={terms}
          selected={1}
          onSelect={onSelect}
          loadDocument={loadDocument}
        />
      );
    });

    expect(loadDocument).toHaveBeenCalledWith(OTHER);
    const cards = view.root.findAll(
      item => item.type === 'button' && item.props['aria-pressed'] !== undefined
    );
    expect(cards.map(card => card.props['aria-pressed'])).toEqual([false, true]);
    expect(cards.every(card => String(card.props.className).includes('cursor-pointer'))).toBe(true);
    expect(view.root.findAllByType('h1').map(heading => heading.children.join(''))).toEqual([
      'Other',
    ]);
    const [quota, status] = view.root.findAllByType('td');
    expect(quota.findByType('span').children).toEqual(['Pricing']);
    expect(status.props.className).toContain('bg-amber-50');
    expect(status.findByType('span').children).toEqual(['Warning']);

    act(() => cards[0].props.onClick());
    expect(onSelect).toHaveBeenCalledWith(0);
  });
});

describe('ConsumptionTermEditor', () => {
  it('only searches, links and unlinks existing artifacts', () => {
    const change = vi.fn();
    const render = (terms: ServiceNode['consumptionTerms']) =>
      create(
        <ConsumptionTermEditor
          org="org"
          node={{ ...node, consumptionTerms: terms }}
          onChange={change}
        />
      );
    const view = render([]);
    expect(view.root.findAllByType('textarea')).toHaveLength(0);
    expect(view.root.findAllByType('input').map(i => i.props['aria-label'])).toEqual([
      "Search the organization's consumption terms",
    ]);
    act(() => view.root.findByProps({ 'aria-pressed': false }).props.onClick());
    expect(change).toHaveBeenCalledWith([artifact], 'consumptionTerms');
    const linked = render([artifact]);
    act(() => linked.root.findByProps({ 'aria-label': 'Unlink Fair use' }).props.onClick());
    expect(change).toHaveBeenLastCalledWith([], 'consumptionTerms');
  });
});
