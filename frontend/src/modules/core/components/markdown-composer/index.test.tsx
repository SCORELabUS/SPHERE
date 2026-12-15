import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import MarkdownComposer from '.';
import MarkdownView from '../markdown-view';
import { MARKDOWN_MAX_BYTES } from '../../utils/markdown-file';

vi.mock('../iconify', () => ({ default: () => null }));

const textOf = (view: ReactTestRenderer) => JSON.stringify(view.toJSON());
const button = (view: ReactTestRenderer, label: string) =>
  view.root.find(node => node.type === 'button' && node.children.includes(label));
const type = (view: ReactTestRenderer, value: string) =>
  act(() => view.root.findByType('textarea').props.onChange({ target: { value } }));

function render(props: Partial<Parameters<typeof MarkdownComposer>[0]> = {}) {
  let view!: ReactTestRenderer;
  act(() => {
    view = create(<MarkdownComposer onSubmit={vi.fn()} onCancel={vi.fn()} {...props} />);
  });
  return view;
}

describe('MarkdownComposer', () => {
  it('publishes an imported file without requiring a dummy edit', async () => {
    const onSubmit = vi.fn();
    const view = render({ initialContent: '# Imported', allowUnchanged: true, onSubmit });
    expect(button(view, 'Create').props.disabled).toBe(false);
    await act(async () => button(view, 'Create').props.onClick());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({content:'# Imported'}));
  });

  it('names new text after its first heading and hands it over like an uploaded file', async () => {
    const onSubmit = vi.fn();
    const view = render({ onSubmit, submitLabel: 'Add the term' });

    expect(button(view, 'Add the term').props.disabled).toBe(true);
    type(view, '# Rate límits\n\nAt most **60** a minute.');
    expect(textOf(view)).toContain('rate-limits.md');
    expect(button(view, 'Add the term').props.disabled).toBe(false);

    await act(async () => button(view, 'Add the term').props.onClick());
    const content = '# Rate límits\n\nAt most **60** a minute.';
    // Bytes in UTF-8, as the API counts them: "í" takes two.
    expect(onSubmit).toHaveBeenCalledWith({ fileName: 'rate-limits.md', content, size: content.length + 1 });
  });

  it('previews the text exactly as it will be shown', () => {
    const view = render();
    type(view, '# Quotas\n\n<script>alert(1)</script>');

    act(() => view.root.findByProps({ role: 'tab', 'aria-selected': false }).props.onClick());
    expect(view.root.findAllByType('textarea')).toHaveLength(0);
    expect(view.root.findByType(MarkdownView).props.content).toContain('# Quotas');
    expect(view.root.findAll(node => node.type === 'script')).toHaveLength(0);
  });

  it('keeps the name of a file being edited and waits for a change before saving', async () => {
    const onSubmit = vi.fn();
    const view = render({ onSubmit, initialContent: '# Old', fileName: 'quotas.md', submitLabel: 'Save the text' });

    expect(button(view, 'Save the text').props.disabled).toBe(true);
    type(view, '# New');
    await act(async () => button(view, 'Save the text').props.onClick());
    expect(onSubmit).toHaveBeenCalledWith({ fileName: 'quotas.md', content: '# New', size: 5 });
  });

  it('refuses text over the limit and shows why a save failed, keeping the text', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('INVALID DATA: Too many files'));
    const view = render({ onSubmit });

    type(view, 'a'.repeat(MARKDOWN_MAX_BYTES + 1));
    expect(button(view, 'Create').props.disabled).toBe(true);

    type(view, '# Fine');
    await act(async () => button(view, 'Create').props.onClick());
    expect(view.root.findByProps({ role: 'alert' }).children.join('')).toContain('Too many files');
    expect(view.root.findByType('textarea').props.value).toBe('# Fine');
  });

  it('saves with Ctrl+Enter, and cancels with Escape only while nothing was typed', async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const view = render({ onSubmit, onCancel });
    const key = (key: string, ctrlKey = false) =>
      view.root.findByType('textarea').props.onKeyDown({ key, ctrlKey, metaKey: false, preventDefault: vi.fn() });

    act(() => key('Escape'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    type(view, '# Draft');
    act(() => key('Escape'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await act(async () => key('Enter', true));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(
      view.root
        .findAll(node => node.type === 'button')
        .every(node => String(node.props.className).includes('cursor-pointer'))
    ).toBe(true);
  });
});
