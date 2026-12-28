import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollectionImportsProvider } from './contexts/collectionImportsProvider';
import CollectionImportIndicator from './components/collection-import-indicator';
import CollectionImportStatus from './components/collection-import-status';
import { useCollectionImports } from './hooks/useCollectionImports';
import type { CollectionImportsContextValue } from './contexts/collectionImportsContext';
import type { CollectionImport } from './types';
import { IMPORT_POLL_MS } from './utils/collection-import';

const mocks = vi.hoisted(() => ({
  authUser: { isAuthenticated: true, token: 'token', user: { username: 'uploader' } } as Record<string, unknown>,
  getCollection: vi.fn(),
}));

vi.mock('../auth/hooks/useAuth', () => ({
  useAuth: () => ({ authUser: mocks.authUser, fetchWithInterceptor: (url: string, init: RequestInit) => fetch(url, init) }),
}));
vi.mock('../profile/api/pricingCollectionsApi', () => ({
  usePricingCollectionsApi: () => ({ getCollectionByOrganizationAndSlug: mocks.getCollection }),
}));

type Node = ReactTestInstance;
const textOf = (node: Node | string): string =>
  typeof node === 'string' ? node : node.children.map(child => textOf(child as Node | string)).join('');

const job = (overrides: Partial<CollectionImport> = {}): CollectionImport => ({
  id: 'job-1',
  status: 'processing',
  organizationId: 'org',
  collection: { id: 'col-1', name: 'Dataset', slug: 'dataset' },
  total: 167,
  processed: 31,
  added: 25,
  pricingsWithErrors: [],
  error: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  startedAt: '2026-12-20T10:00:01.000Z',
  finishedAt: null,
  ...overrides,
});

const ERRORS = [
  { name: 'box/2021.yml', error: 'Found dead features: slackIntegration' },
  { name: 'fleet/1.0.0.yml', error: 'Another pricing of this collection is already called Fleet with version 1.0.0.' },
];

describe('collection uploads', () => {
  let view: ReactTestRenderer | undefined;
  let request: ReturnType<typeof vi.fn>;
  let reads: CollectionImport[];

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.authUser = { isAuthenticated: true, token: 'token', user: { username: 'uploader' } };
    mocks.getCollection.mockReset();
    reads = [];
    request = vi.fn(async (url: string) => {
      if (url.includes('/collection-imports?active=true')) return Response.json({ imports: [job()] });
      if (url.includes('/collection-imports?collectionId=')) return Response.json({ imports: reads });
      if (url.endsWith('/collection-imports/job-1')) return Response.json(reads.shift() ?? job());
      return Response.json({ error: 'Not found' }, { status: 404 });
    });
    vi.stubGlobal('fetch', request);
  });

  afterEach(() => {
    act(() => view?.unmount());
    view = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const flush = async (ms = 0) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      view = create(<MemoryRouter>{element}</MemoryRouter>);
    });
    await flush();
    return view!.root;
  };

  describe('the indicator', () => {
    it('finds the uploads in progress when the user signs in, and follows them until they end', async () => {
      const root = await render(
        <CollectionImportsProvider>
          <CollectionImportIndicator />
        </CollectionImportsProvider>
      );
      expect(request).toHaveBeenCalledWith(expect.stringContaining('/collection-imports?active=true'), expect.anything());
      const section = root.find(node => node.props['aria-label'] === 'Collection uploads');
      expect(textOf(section)).toContain('Dataset');
      expect(textOf(section)).toContain('Adding pricings · 31 of 167 pricings');
      const bar = section.find(node => node.props.role === 'progressbar');
      expect([bar.props['aria-valuenow'], bar.props['aria-valuemax']]).toEqual([31, 167]);
      expect(section.props.className).toContain('left-4');

      reads.push(job({ processed: 90, added: 80 }));
      await flush(IMPORT_POLL_MS);
      expect(textOf(root)).toContain('90 of 167 pricings');

      reads.push(job({ status: 'done', processed: 167, added: 165, pricingsWithErrors: ERRORS, finishedAt: '2026-12-20T10:02:00.000Z' }));
      await flush(IMPORT_POLL_MS);
      expect(textOf(root)).toContain('Uploaded with errors');
      expect(textOf(root)).toContain('165 of 167 pricings were added. 2 files could not be added.');
      const link = root.find(node => node.props.to === '/collections/org/dataset');
      expect(textOf(link)).toBe('View report');

      // Once it ended, nothing is asked any more.
      const calls = request.mock.calls.length;
      await flush(IMPORT_POLL_MS * 3);
      expect(request.mock.calls.length).toBe(calls);

      const dismiss = root.find(node => node.type === 'button' && /Dismiss the upload of Dataset/.test(node.props['aria-label'] ?? ''));
      expect(dismiss.props.className).toContain('cursor-pointer');
      act(() => dismiss.props.onClick());
      expect(root.findAll(node => node.props['aria-label'] === 'Collection uploads')).toHaveLength(0);
    });

    it('asks nothing and shows nothing for a visitor', async () => {
      mocks.authUser = { isAuthenticated: false, token: null, user: null };
      const root = await render(
        <CollectionImportsProvider>
          <CollectionImportIndicator />
        </CollectionImportsProvider>
      );
      await flush(IMPORT_POLL_MS * 2);
      expect(request).not.toHaveBeenCalled();
      expect(root.findAll(node => node.props['aria-label'] === 'Collection uploads')).toHaveLength(0);
    });
  });

  it('follow() reports every read of an upload made here and resolves when it ends', async () => {
    let imports!: CollectionImportsContextValue;
    function Capture() {
      imports = useCollectionImports();
      return null;
    }
    request.mockImplementation(async (url: string) => {
      if (url.includes('active=true')) return Response.json({ imports: [] });
      return Response.json(reads.shift() ?? job());
    });
    await render(
      <CollectionImportsProvider>
        <Capture />
      </CollectionImportsProvider>
    );
    const updates: number[] = [];
    const following = imports.follow(job({ processed: 0 }), current => updates.push(current.processed));
    let ended: CollectionImport | undefined;
    void following.done.then(value => (ended = value));

    reads.push(job({ processed: 50 }), job({ status: 'failed', processed: 60, error: 'The collection was deleted.' }));
    await flush(IMPORT_POLL_MS);
    await flush(IMPORT_POLL_MS);
    expect(updates).toEqual([0, 50, 60]);
    expect(ended?.status).toBe('failed');
    expect(imports.forCollection('col-1')?.status).toBe('failed');
  });

  describe("on the collection's page", () => {
    const collection = { id: 'col-1', slug: 'dataset', name: 'Dataset' };

    it('shows how far the pricings went, asks the collection while nobody follows its upload, and tells the page at the end', async () => {
      const onFinished = vi.fn();
      mocks.getCollection
        .mockResolvedValueOnce({ importing: { importId: 'job-9', processed: 120, total: 167 } })
        .mockResolvedValueOnce({});
      const root = await render(
        <CollectionImportStatus
          organizationId="org"
          collection={{ ...collection, importing: { importId: 'job-9', processed: 100, total: 167 } }}
          canDelete={false}
          onDelete={vi.fn()}
          onFinished={onFinished}
        />
      );
      expect(textOf(root)).toContain('Adding the pricings of the ZIP');
      expect(textOf(root)).toContain('100 of 167 pricings processed');

      await flush(IMPORT_POLL_MS);
      expect(mocks.getCollection).toHaveBeenCalledWith('org', 'dataset');
      expect(textOf(root)).toContain('120 of 167 pricings processed');
      expect(onFinished).not.toHaveBeenCalled();

      await flush(IMPORT_POLL_MS);
      expect(onFinished).toHaveBeenCalledTimes(1);
      expect(textOf(root)).not.toContain('Adding the pricings of the ZIP');
    });

    it("reports the uploader's files left out, offering to delete the collection or dismiss the report", async () => {
      reads = [job({ status: 'failed', processed: 2, added: 1, error: 'You can no longer edit this collection.', pricingsWithErrors: ERRORS })];
      const onDelete = vi.fn();
      const root = await render(
        <CollectionImportStatus organizationId="org" collection={collection} canDelete onDelete={onDelete} onFinished={vi.fn()} />
      );
      expect(request).toHaveBeenCalledWith(expect.stringContaining('/collection-imports?collectionId=col-1'), expect.anything());
      const report = root.find(node => node.props['aria-label'] === 'Collection upload report');
      expect(textOf(report)).toContain('The upload of this collection stopped');
      expect(textOf(report)).toContain('You can no longer edit this collection.');
      expect(report.findAllByType('li').map(textOf)).toEqual(ERRORS.map(item => `${item.name}: ${item.error}`));

      const [deleteButton, dismissButton] = report.findAllByType('button');
      expect(textOf(deleteButton)).toBe('Delete collection');
      for (const button of [deleteButton, dismissButton]) expect(button.props.className).toContain('cursor-pointer');
      act(() => deleteButton.props.onClick());
      expect(onDelete).toHaveBeenCalledTimes(1);
      act(() => dismissButton.props.onClick());
      expect(root.findAll(node => node.props['aria-label'] === 'Collection upload report')).toHaveLength(0);
    });

    it('shows nothing once an upload added every pricing, nor offers deletion to who may not delete', async () => {
      reads = [job({ status: 'done', processed: 167, added: 167 })];
      const done = await render(
        <CollectionImportStatus organizationId="org" collection={collection} canDelete onDelete={vi.fn()} onFinished={vi.fn()} />
      );
      expect(done.findAll(node => node.type === 'section')).toHaveLength(0);
      act(() => view?.unmount());

      reads = [job({ status: 'done', processed: 167, added: 166, pricingsWithErrors: ERRORS.slice(0, 1) })];
      const withErrors = await render(
        <CollectionImportStatus organizationId="org" collection={collection} canDelete={false} onDelete={vi.fn()} onFinished={vi.fn()} />
      );
      expect(textOf(withErrors)).toContain('1 file of the ZIP could not be added');
      expect(withErrors.findAllByType('button').map(textOf)).toEqual(['Dismiss']);
    });
  });
});
