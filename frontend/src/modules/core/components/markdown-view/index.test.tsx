import { create } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import MarkdownView from '.';

const render = (content: string, semanticTables = false) =>
  create(<MarkdownView content={content} semanticTables={semanticTables} />);

const table = (rows: string[]) => ['| Operación | Resultado |', '| --- | --- |', ...rows].join('\n');

describe('MarkdownView', () => {
  it('leaves raw HTML out, so nothing in the text runs', () => {
    const view = render(
      'Before <script>alert(1)</script> after\n\n<img src=x onerror="alert(1)">\n\n<iframe src="https://evil.example.com"></iframe>\n\n<b onclick="alert(1)">bold</b>'
    );
    const json = JSON.stringify(view.toJSON());

    expect(view.root.findAll(node => ['script', 'iframe', 'b'].includes(node.type as string))).toHaveLength(0);
    expect(json).not.toContain('onerror');
    expect(json).not.toContain('onclick');
    expect(json).toContain('Before');
  });

  it('opens web links in a new tab without handing over the page', () => {
    const view = render('[Docs](https://example.com/docs) and [mail](mailto:team@example.com)');
    const [docs, mail] = view.root.findAllByType('a');

    expect(docs.props).toMatchObject({ href: 'https://example.com/docs', target: '_blank', rel: 'noreferrer noopener' });
    expect(docs.props.className).toContain('cursor-pointer');
    expect(mail.props.href).toBe('mailto:team@example.com');
  });

  it('shows links and images it may not follow as plain text', () => {
    const view = render(
      '[click](javascript:alert(1)) [inside](/api/v1/users/me) ![chart](data:image/png;base64,AAAA) ![pixel](javascript:x)'
    );

    expect(view.root.findAllByType('a')).toHaveLength(0);
    expect(view.root.findAllByType('img')).toHaveLength(0);
    expect(JSON.stringify(view.toJSON())).toContain('click');
  });

  it('loads web images lazily and without a referrer', () => {
    const view = render('![Capacity curve](https://example.com/curve.png)');
    const image = view.root.findByType('img');

    expect(image.props).toMatchObject({
      src: 'https://example.com/curve.png',
      alt: 'Capacity curve',
      loading: 'lazy',
      referrerPolicy: 'no-referrer',
    });
  });

  it('renders GitHub-flavoured tables inside a scrollable box', () => {
    const view = render('| Users | p95 |\n| --- | --- |\n| 100 | 120 ms |');

    expect(view.root.findAllByType('table')).toHaveLength(1);
    expect(view.root.findAllByType('td').map(cell => cell.children.join(''))).toEqual(['100', '120 ms']);
  });

  it.each([
    ['annotations', [
      '| [pricing] Registrar servicio | [success] No se agota |',
      '| [subscription] Crear contrato | [warning] 8 s |',
      '| [evaluation] Evaluar funcionalidades | [danger] 1 s |',
    ]],
    ['directives', [
      '| :badge[Pricing]{type=pricing} Registrar servicio | :cell[No se agota]{type=success} |',
      '| :badge[Subscription]{type=subscription} Crear contrato | :cell[8 s]{type=warning} |',
      '| :badge[Evaluation]{type=evaluation} Evaluar funcionalidades | :cell[1 s]{type=danger} |',
    ]],
  ])('renders badges and full-cell states from %s', (_syntax, rows) => {
    const view = render(table(rows), true);
    const cells = view.root.findAllByType('td');
    const badges = view.root.findAllByType('span');

    expect(badges.map(badge => badge.children.join(''))).toEqual([
      'Pricing', 'OK', 'Subscription', 'Warning', 'Evaluation', 'Critical',
    ]);
    expect([cells[1], cells[3], cells[5]].map(cell => cell.props.className)).toEqual([
      expect.stringContaining('bg-emerald-50'),
      expect.stringContaining('bg-amber-50'),
      expect.stringContaining('bg-red-50'),
    ]);
    expect(cells[0].children[1]).toMatch(/Registrar servicio/);
    expect(cells[1].children[1]).toBe('No se agota');
  });

  it('keeps standard Markdown and ignores attributes supplied by the author', () => {
    const content = table([
      '| [pricing](https://example.com) | `[success]` |',
      '| \\[pricing] | :unknown[Text]{type=warning} |',
      '| :badge[**Pricing**]{type=pricing style="color:red" class=external} | :cell[[Specs](https://example.com)]{type=success} |',
    ]);
    const view = render(content, true);
    const cells = view.root.findAllByType('td');

    expect(cells[0].findByType('a').props.href).toBe('https://example.com');
    expect(cells[1].findByType('code').children).toEqual(['[success]']);
    expect(cells[2].children).toEqual(['[pricing]']);
    expect(cells[3].findByType('span').children).toEqual([':unknown[Text]{type=warning}']);
    expect(cells[4].findByType('strong').children).toEqual(['Pricing']);
    expect(cells[5].findByType('a').props.href).toBe('https://example.com');
    expect(JSON.stringify(view.toJSON())).not.toMatch(/color:red|external/);
    expect(render(table(['| [pricing] | [success] |'])).root.findAllByType('span')).toHaveLength(0);
  });
});
