import { act, create } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { expect, it } from 'vitest';
import ResearchArchive from './index';
import publications from './data/research-data';

it('filters the shared archive by type and author, ignoring accents', () => {
  const view = create(
    <HelmetProvider>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ResearchArchive />
      </MemoryRouter>
    </HelmetProvider>
  );
  const results = () => view.root.findAllByType('article');
  expect(results()).toHaveLength(publications.length);
  const search = view.root.findByType('input');
  act(() => search.props.onChange({ target: { value: 'resinas' } }));
  expect(results()).toHaveLength(1);
  expect(results()[0].findByType('h3').findByType('a').props.href).toBe(
    'https://doi.org/10.1007/978-3-032-28110-4_3'
  );
  act(() => search.props.onChange({ target: { value: 'ruiz-cortes' } }));
  act(() =>
    view.root
      .findAllByType('button')
      .find(b => b.children[0] === 'Journals')!
      .props.onClick()
  );
  expect(results()).toHaveLength(publications.filter(item => item.variant === 'journal').length);
  view.unmount();
});

it('limits results to the linked author until the filter is removed', () => {
  const view = create(
    <HelmetProvider>
      <MemoryRouter
        initialEntries={['/research?author=pablo-trinidad']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <ResearchArchive />
      </MemoryRouter>
    </HelmetProvider>
  );
  const results = () => view.root.findAllByType('article');
  expect(results()).toHaveLength(3);
  for (const article of results()) {
    expect(article.findByType('p').children[0]).toContain('Pablo Trinidad');
  }
  act(() =>
    view.root
      .findByProps({ 'aria-label': 'Remove author filter for Pablo Trinidad' })
      .props.onClick()
  );
  expect(results()).toHaveLength(publications.length);
  view.unmount();
});
