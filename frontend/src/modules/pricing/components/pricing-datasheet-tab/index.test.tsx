import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PricingDatasheetTab from '.';
import PricingCardTabs from '../pricing-card-tabs';
import MarkdownUpload from '../../../core/components/markdown-upload';
import MarkdownComposer from '../../../core/components/markdown-composer';

const mocks = vi.hoisted(() => ({
  getDatasheet: vi.fn(),
  saveDatasheet: vi.fn(),
  removeDatasheet: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../api/datasheetApi', () => ({ usePricingDatasheetApi: () => mocks }));
vi.mock('../../../core/components/iconify', () => ({ default: () => null }));
vi.mock('../../../core/utils/custom-confirm', () => ({ default: mocks.confirm }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: { children?: unknown }) => props.children }),
}));

const FILE = { fileName: 'capacity.md', content: '# Capacity\n\nUp to 100 users.', size: 28 };

const textOf = (view: ReactTestRenderer) => JSON.stringify(view.toJSON());

async function renderTab() {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<PricingDatasheetTab organizationId="org" slug="api" collectionSlug="fis" />);
  });
  return view;
}

describe('PricingDatasheetTab', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });
  afterEach(() => vi.restoreAllMocks());

  it('offers the upload to who may edit, and shows the file rendered as soon as it is picked', async () => {
    mocks.getDatasheet.mockResolvedValue({ pricingId: 'p', datasheet: null, canEdit: true });
    let finishSave!: (value: unknown) => void;
    mocks.saveDatasheet.mockReturnValue(new Promise(resolve => (finishSave = resolve)));
    const view = await renderTab();

    expect(mocks.getDatasheet).toHaveBeenCalledWith('org', 'api', 'fis');
    const upload = view.root.findByType(MarkdownUpload);
    let pending!: Promise<void>;
    act(() => {
      pending = upload.props.onFile(FILE) as Promise<void>;
    });

    // Rendered while the upload is still on its way.
    expect(view.root.findAllByType('h1').map(heading => heading.children.join(''))).toEqual(['Capacity']);
    expect(textOf(view)).toContain('Saving...');
    expect(mocks.saveDatasheet).toHaveBeenCalledWith('org', 'api', FILE, 'fis');

    await act(async () => {
      finishSave({
        pricingId: 'p',
        canEdit: true,
        datasheet: { ...FILE, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z' },
      });
      await pending;
    });
    expect(textOf(view)).not.toContain('Saving...');
    expect(textOf(view)).toContain('Replace');
  });

  it('puts the previous datasheet back when the upload fails', async () => {
    const previous = { fileName: 'old.md', content: '# Old', size: 5, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z' };
    mocks.getDatasheet.mockResolvedValue({ pricingId: 'p', datasheet: previous, canEdit: true });
    mocks.saveDatasheet.mockRejectedValue(new Error('Only pricings whose YAML says custom.type: api-product have a datasheet'));
    const view = await renderTab();

    const replace = view.root.findAllByType(MarkdownUpload).find(item => item.props.label === 'Replace')!;
    await act(async () => {
      await expect(replace.props.onFile(FILE)).rejects.toThrow('api-product');
    });

    expect(view.root.findAllByType('h1').map(heading => heading.children.join(''))).toEqual(['Old']);
  });

  it('only shows the datasheet to who may not edit the pricing', async () => {
    mocks.getDatasheet.mockResolvedValue({
      pricingId: 'p',
      canEdit: false,
      datasheet: { ...FILE, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z' },
    });
    const view = await renderTab();

    expect(view.root.findAllByType(MarkdownUpload)).toHaveLength(0);
    expect(textOf(view)).not.toContain('Remove');
    expect(textOf(view)).toContain('Download');
  });

  it('removes the datasheet once confirmed', async () => {
    mocks.getDatasheet.mockResolvedValue({
      pricingId: 'p',
      canEdit: true,
      datasheet: { ...FILE, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z' },
    });
    mocks.confirm.mockResolvedValue(undefined);
    mocks.removeDatasheet.mockResolvedValue(undefined);
    const view = await renderTab();

    const remove = view.root.findAllByType('button').find(button => button.children.includes('Remove'))!;
    await act(async () => {
      await remove.props.onClick();
    });

    expect(mocks.removeDatasheet).toHaveBeenCalledWith('org', 'api', 'fis');
    expect(view.root.findAllByType(MarkdownUpload)).toHaveLength(1);
  });

  it('lets an editor write the datasheet in place, in a zone wide enough to read', async () => {
    mocks.getDatasheet.mockResolvedValue({ pricingId: 'p', datasheet: null, canEdit: true });
    const written = { fileName: 'capacity.md', content: '# Capacity', size: 10 };
    mocks.saveDatasheet.mockResolvedValue({
      pricingId: 'p',
      canEdit: true,
      datasheet: { ...written, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z' },
    });
    const view = await renderTab();

    // The theme's --spacing-xl (24px) turns max-w-xl into a 24px column.
    const zone = view.root.findByType(MarkdownUpload).parent!;
    expect(zone.props.className).not.toMatch(/max-w-(xs|sm|md|lg|xl)\b/);

    const write = view.root.findAllByType('button').find(button => button.children.includes('Or write it here'))!;
    act(() => write.props.onClick());
    const composer = view.root.findByType(MarkdownComposer);
    expect(composer.props).toMatchObject({ initialContent: '', submitLabel: 'Publish the datasheet' });

    await act(async () => {
      await composer.props.onSubmit(written);
    });
    expect(mocks.saveDatasheet).toHaveBeenCalledWith('org', 'api', written, 'fis');
    expect(view.root.findAllByType(MarkdownComposer)).toHaveLength(0);
    expect(view.root.findAllByType('h1').map(heading => heading.children.join(''))).toEqual(['Capacity']);
  });

  it('edits the text of the datasheet, keeping its file name, and keeps it open when the save fails', async () => {
    mocks.getDatasheet.mockResolvedValue({
      pricingId: 'p',
      canEdit: true,
      datasheet: { ...FILE, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z' },
    });
    mocks.saveDatasheet.mockRejectedValue(new Error('A Markdown file takes at most 256 KB'));
    const view = await renderTab();

    const edit = view.root.findAllByType('button').find(button => button.children.includes('Edit'))!;
    act(() => edit.props.onClick());
    const composer = view.root.findByType(MarkdownComposer);
    expect(composer.props).toMatchObject({ initialContent: FILE.content, fileName: 'capacity.md' });
    // Download, Replace and Remove wait while the text is edited.
    expect(textOf(view)).not.toContain('Download');

    const edited = { fileName: 'capacity.md', content: '# Capacity\n\nUp to 200 users.', size: 28 };
    await act(async () => {
      await expect(composer.props.onSubmit(edited)).rejects.toThrow('256 KB');
    });
    expect(view.root.findAllByType(MarkdownComposer)).toHaveLength(1);
  });
});

describe('PricingCardTabs', () => {
  const labels = (showDatasheet: boolean) => {
    const view = create(
      <PricingCardTabs tab="overview" setTab={() => {}} showSettingsTab={false} showDatasheet={showDatasheet} />
    );
    return view.root
      .findAllByType('button')
      .map(button => button.children.filter(child => typeof child === 'string').join(''));
  };

  it('keeps the agreement tabs in the same order on mobile and desktop', () => {
    const view = create(
      <PricingCardTabs tab="overview" setTab={vi.fn()} showSettingsTab showPricingTools={false} showPullRequests openPullRequests={0} />
    );
    const tabs = ['Overview', 'Versions', 'Pull requests', 'Settings'];
    expect(view.root.findAllByType('button').map(button => button.children[0])).toEqual([...tabs, ...tabs]);
  });

  it('shows the Datasheet tab only when asked, next to Overview', () => {
    expect(labels(false)).not.toContain('Datasheet');
    const shown = labels(true);
    expect(shown.filter(label => label === 'Datasheet')).toHaveLength(2);
    expect(shown.slice(0, 2)).toEqual(['Overview', 'Datasheet']);
  });
});
