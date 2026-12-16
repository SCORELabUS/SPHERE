import type { Emphasis, Root, RootContent, TableCell } from 'mdast';

const badges = new Map([
  ['pricing', { label: 'Pricing', color: 'bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-100' }],
  ['subscription', { label: 'Subscription', color: 'bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100' }],
  ['evaluation', { label: 'Evaluation', color: 'bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-100' }],
]);

const states = new Map([
  ['success', { label: 'OK', color: 'bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100' }],
  ['warning', { label: 'Warning', color: 'bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100' }],
  ['danger', { label: 'Critical', color: 'bg-red-50 text-red-950 dark:bg-red-950 dark:text-red-100' }],
]);

function badge(children: Emphasis['children'], color: string): Emphasis {
  return {
    type: 'emphasis',
    children,
    data: {
      hName: 'span',
      hProperties: { className: `mr-1 inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${color}` },
    },
  };
}

function setStatus(cell: TableCell, status: { label: string; color: string }) {
  cell.data = { hProperties: { className: status.color } };
  cell.children.unshift(badge([{ type: 'text', value: status.label }], 'border border-current'));
}

function annotateCell(cell: TableCell, source: string) {
  const [first] = cell.children;
  if (first?.type === 'textDirective' && first.name === 'cell' && cell.children.length === 1) {
    const status = states.get(first.attributes?.type ?? '');
    if (status && first.children.length) {
      cell.children = first.children;
      setStatus(cell, status);
    }
    return;
  }

  if (first?.type !== 'text') return;
  const marker = /^\[([a-z]+)\](?=\s|$)/.exec(first.value);
  const start = first.position?.start.offset;
  if (!marker || start === undefined || !source.startsWith(marker[0], start)) return;

  const label = badges.get(marker[1]);
  const status = states.get(marker[1]);
  if (!label && !status) return;

  first.value = first.value.slice(marker[0].length).trimStart();
  if (!first.value) cell.children.shift();
  if (label) cell.children.unshift(badge([{ type: 'text', value: label.label }], label.color));
  if (status) setStatus(cell, status);
}

// Restricted to table cells. Unknown directives are displayed as literal text.
export default function remarkSemanticTables() {
  return (tree: Root, file: { toString(): string }) => {
    const source = String(file);

    function visit(node: Root | RootContent, inCell = false) {
      if (node.type === 'tableCell') annotateCell(node, source);

      if (node.type === 'textDirective' || node.type === 'leafDirective' || node.type === 'containerDirective') {
        const label = inCell && node.type === 'textDirective' && node.name === 'badge'
          ? badges.get(node.attributes?.type ?? '')
          : undefined;
        if (label && node.type === 'textDirective' && node.children.length) {
          node.data = badge(node.children, label.color).data;
        } else {
          node.data = {
            hName: node.type === 'textDirective' ? 'span' : 'p',
            hChildren: [{ type: 'text', value: source.slice(node.position?.start.offset, node.position?.end.offset) }],
          };
          return;
        }
      }

      if ('children' in node) {
        node.children.forEach(child => visit(child, inCell || node.type === 'tableCell'));
      }
    }

    visit(tree);
  };
}
