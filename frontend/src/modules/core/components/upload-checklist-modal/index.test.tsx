import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import UploadChecklistModal from '.';
import { useUploadChecklist, type UploadChecklist } from '../../hooks/useUploadChecklist';
import type { ChecklistState } from '../../utils/upload-checklist-run';
import { COLLECTION_ZIP_CHECKS, pricingUploadChecks, runCollectionZipUpload, runPricingUpload, type CollectionZipAnswer } from '../../utils/upload-checklist-run';

type Node = ReactTestRenderer['root'];
const textOf = (node: Node | string): string =>
  typeof node === 'string' ? node : node.children.map(child => textOf(child as Node | string)).join('');

const PRICING = `saasName: Petclinic
syntaxVersion: "3.1"
version: "2024"
createdAt: "2024-01-15"
currency: USD
features:
  visits:
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
    expression: pricingContext.features.visits
plans:
  BASIC:
    price: 0
    unit: user/month
    features: null
`;

function stateOf(overrides: Partial<ChecklistState>): ChecklistState {
  return {
    runId: 1,
    title: 'Uploading your pricing',
    subject: 'petclinic.yml',
    phase: 'running',
    checks: [
      { id: 'syntax', label: 'YAML syntax', group: 'file', status: 'passed' },
      { id: 'plans', label: 'Plans', group: 'file', status: 'running' },
      { id: 'upload', label: 'Upload to SPHERE', group: 'sphere', status: 'pending' },
    ],
    ...overrides,
  };
}

function render(state: ChecklistState, handlers: Partial<UploadChecklist> = {}) {
  const checklist: UploadChecklist = { state, begin: vi.fn(), answer: vi.fn(), close: vi.fn(), ...handlers };
  let view: ReactTestRenderer;
  act(() => {
    view = create(<UploadChecklistModal checklist={checklist} />);
  });
  return { root: view!.root, checklist };
}

const buttons = (root: Node) => root.findAllByType('button');
const rowStatus = (root: Node) =>
  Object.fromEntries(root.findAll(node => node.type === 'li' && node.props['data-check']).map(li => [li.props['data-check'], li.props['data-status']]));

describe('UploadChecklistModal', () => {
  it('shows the checks by where they run while they fill in, and cannot be closed meanwhile', () => {
    const { root } = render(stateOf({}));
    const dialog = root.find(node => node.props.role === 'dialog');
    expect(dialog.props['aria-busy']).toBe(true);
    expect(root.findAllByType('h3').map(textOf)).toEqual(['Checked in your browser', 'Checked by SPHERE']);
    expect(rowStatus(root)).toEqual({ syntax: 'passed', plans: 'running', upload: 'pending' });
    expect(buttons(root)).toHaveLength(0);
    expect(textOf(root.find(node => node.props.role === 'status'))).toBe('Checking petclinic.yml…');
    const progress = root.find(node => node.props.role === 'progressbar');
    expect([progress.props['aria-valuenow'], progress.props['aria-valuemax']]).toEqual([1, 3]);
  });

  it('explains a failure in place, keeping the YAML snippet in monospace, and offers Close', () => {
    const snippet = 'bad indentation of a mapping entry (3:5)\n\n 2 | plans:\n 3 |   BASIC\n-----^';
    const { root, checklist } = render(
      stateOf({
        phase: 'failed',
        summary: 'Nothing was published.',
        checks: [
          { id: 'syntax', label: 'YAML syntax', group: 'file', status: 'failed', message: snippet },
          { id: 'upload', label: 'Upload to SPHERE', group: 'sphere', status: 'skipped' },
        ],
      })
    );
    const message = root.find(node => node.type === 'p' && textOf(node) === snippet);
    expect(message.props.className).toContain('font-mono');
    expect(textOf(root.find(node => node.props.role === 'status'))).toBe('Nothing was published.');
    expect(buttons(root).map(textOf)).toEqual(['', 'Close']);
    for (const button of buttons(root)) {
      expect(button.props.className).toContain('cursor-pointer');
      act(() => button.props.onClick({ stopPropagation() {} }));
    }
    expect(checklist.close).toHaveBeenCalledTimes(2);
  });

  it('asks its question with both answers, and lists the items behind a warning', () => {
    const { root, checklist } = render(
      stateOf({
        phase: 'attention',
        question: { checkId: 'pricings', text: 'Keep the collection?', confirmLabel: 'Keep collection', cancelLabel: 'Delete collection', cancelIsDestructive: true },
        checks: [
          {
            id: 'pricings',
            label: 'Pricings of the ZIP added',
            group: 'sphere',
            status: 'warning',
            message: '1 pricing of the ZIP could not be added.',
            items: [{ name: 'invalid/invalid.yml', message: 'bad indentation' }],
          },
        ],
      })
    );
    expect(textOf(root.find(node => node.type === 'ul'))).toBe('invalid/invalid.yml: bad indentation');
    const [cancelX, deleteButton, keepButton] = buttons(root);
    expect(cancelX.props['aria-label']).toBe('Cancel');
    expect(deleteButton.props.className).toContain('text-tp-severity-error');
    act(() => deleteButton.props.onClick());
    act(() => keepButton.props.onClick());
    expect(checklist.answer).toHaveBeenNthCalledWith(1, false);
    expect(checklist.answer).toHaveBeenNthCalledWith(2, true);
    for (const button of buttons(root)) expect(button.props.className).toContain('cursor-pointer');
  });

  it('labels inferred expressions as rules instead of issues', () => {
    const { root } = render(stateOf({
      checks: [{
        id: 'enforceability', label: 'Enforceability', group: 'file', status: 'passed',
        items: [{ name: 'timer', message: "pricingContext['features']['timer']" }],
      }],
    }));
    expect(textOf(root.findByType('summary'))).toBe('Inferred by SPACE 1.10+1 rule');
    expect(textOf(root.findByType('details'))).toContain("pricingContext['features']['timer']");
  });

  it.each([
    ['enforceability', 'warning', 12, 'Missing a limit comparison.', '12 issues'],
    ['pricings', 'warning', 1, 'A long reason. '.repeat(25), '1 file'],
    ['data', 'failed', 12, 'Use a canonical quantity field.', '12 issues'],
  ] as const)('puts a long report for %s in a collapsed disclosure', (id, status, count, message, title) => {
    const { root } = render(stateOf({
      phase: status === 'warning' ? 'attention' : 'failed',
      question: status === 'warning'
        ? { checkId: id, text: 'Continue?', cancelLabel: 'Go back', confirmLabel: 'Publish anyway' }
        : undefined,
      checks: [{
        id, status, label: 'Check', group: 'sphere', message: 'Review the pricing.',
        items: Array.from({ length: count }, (_, index) => ({ name: `pricing-${index}`, message })),
      }],
    }));
    const details = root.findByType('details');
    expect(details.props.open).toBeUndefined();
    expect(textOf(details.findByType('summary'))).toBe(`Details${title}`);
    expect(details.findByType('ul').findAllByType('li')).toHaveLength(count);
    expect(root.findAllByType('p').map(textOf)).toContain('Review the pricing.');
    if (status === 'warning') expect(buttons(root).map(textOf)).toContain('Publish anyway');
  });

  it('while SPHERE goes on in the background, shows its progress and lets the user leave', () => {
    const { root, checklist } = render(
      stateOf({
        background: { label: 'Keep browsing', note: 'SPHERE is adding the pricings.' },
        checks: [
          { id: 'collection', label: 'Collection created', group: 'sphere', status: 'passed' },
          { id: 'pricings', label: 'Pricings of the ZIP added', group: 'sphere', status: 'running', progress: { done: 31, total: 167 } },
        ],
      })
    );
    const row = root.find(node => node.type === 'li' && node.props['data-check'] === 'pricings');
    expect(textOf(row)).toContain('31 of 167');
    const bar = row.find(node => node.props.role === 'progressbar');
    expect([bar.props['aria-valuenow'], bar.props['aria-valuemax']]).toEqual([31, 167]);
    expect(textOf(root.find(node => node.props.role === 'status'))).toBe('SPHERE is adding the pricings.');
    const [closeX, keepBrowsing] = buttons(root);
    expect(closeX.props['aria-label']).toBe('Keep browsing');
    expect(textOf(keepBrowsing)).toBe('Keep browsing');
    for (const button of buttons(root)) {
      expect(button.props.className).toContain('cursor-pointer');
      act(() => button.props.onClick({ stopPropagation() {} }));
    }
    expect(checklist.close).toHaveBeenCalledTimes(2);
  });

  it("offers the flow's next step once every check passed", () => {
    const { root } = render(
      stateOf({
        phase: 'passed',
        summary: 'Petclinic 2024 is published.',
        done: { label: 'Open pricing' },
        checks: [{ id: 'saved', label: 'Saved in SPHERE', group: 'sphere', status: 'passed' }],
      })
    );
    expect(buttons(root).map(textOf)).toEqual(['', 'Open pricing']);
    expect(textOf(root.find(node => node.props.role === 'status'))).toBe('Petclinic 2024 is published.');
  });
});

describe('useUploadChecklist', () => {
  function Harness({ onReady }: { onReady: (checklist: UploadChecklist) => void }) {
    const checklist = useUploadChecklist(0);
    onReady(checklist);
    return <UploadChecklistModal checklist={checklist} />;
  }

  it('fills in a real run, stays open while it runs, and continues the flow when closed', async () => {
    let checklist!: UploadChecklist;
    let view: ReactTestRenderer;
    act(() => {
      view = create(<Harness onReady={value => (checklist = value)} />);
    });
    const onDone = vi.fn();
    let release!: () => void;
    let outcome!: Promise<unknown>;
    await act(async () => {
      const run = checklist.begin({ title: 'Uploading', subject: 'petclinic.yml', checks: pricingUploadChecks({ readsFile: false }) });
      outcome = runPricingUpload(run, {
        text: PRICING,
        upload: () => new Promise<void>(resolve => (release = resolve)),
        success: () => ({ summary: 'Published.', done: { label: 'Continue', onDone } }),
      });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(checklist.state?.phase).toBe('running');
    expect(checklist.state?.checks.find(check => check.id === 'upload')?.status).toBe('running');
    act(() => checklist.close());
    expect(checklist.state).not.toBeNull();

    await act(async () => {
      release();
      await outcome;
    });
    expect(checklist.state?.phase).toBe('passed');
    expect(rowStatus(view!.root)).toMatchObject({ syntax: 'passed', addOns: 'passed', saved: 'passed' });
    act(() => checklist.close());
    expect(checklist.state).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
  it('leaves a background upload when closed, telling the flow and going where it says', async () => {
    let checklist!: UploadChecklist;
    act(() => {
      create(<Harness onReady={value => (checklist = value)} />);
    });
    const onLeave = vi.fn();
    const cancel = vi.fn();
    let outcome!: Promise<unknown>;
    await act(async () => {
      const run = checklist.begin({ title: 'Creating a collection', subject: 'pricings.zip', checks: COLLECTION_ZIP_CHECKS });
      outcome = runCollectionZipUpload(run, {
        file: { name: 'pricings.zip', size: 1000 },
        upload: async () => ({}),
        follow: () => ({ done: new Promise<CollectionZipAnswer>(() => undefined), cancel }),
        background: { label: 'Keep browsing', note: 'SPHERE is adding the pricings.', onLeave },
        discard: async () => {},
        done: { label: 'Go to my collections' },
      });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(checklist.state?.phase).toBe('running');
    expect(checklist.state?.background?.label).toBe('Keep browsing');

    await act(async () => {
      checklist.close();
      await outcome;
    });
    expect(checklist.state).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    await expect(outcome).resolves.toMatchObject({ ok: true, inBackground: true });
  });
});
