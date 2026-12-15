import { create } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import MarkdownView from '.';

const render = (content: string) => create(<MarkdownView content={content} />);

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
});
