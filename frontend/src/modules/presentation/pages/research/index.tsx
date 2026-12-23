import { type ReactNode, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';

import {
  LuArrowUpRight,
  LuNewspaper,
  LuPackage,
  LuPresentation,
  LuCirclePlay,
  LuSearch,
  LuTrophy,
} from 'react-icons/lu';
import { Link, useSearchParams } from 'react-router-dom';
import publications, { authorIds, authorName, type AuthorId } from './data/research-data';

function PublicationIcon({ variant }: { variant: keyof typeof icons }) {
  const Icon = icons[variant];
  return <Icon color="white" size={18} />;
}
const icons = {
  journal: LuNewspaper,
  artifact: LuPackage,
  proceedings: LuPresentation,
  demo: LuCirclePlay,
};
const filters = {
  all: 'All work',
  journal: 'Journals',
  proceedings: 'Proceedings',
  demo: 'Demos & artifacts',
  awards: 'Award winners',
};
const years = [...new Set(publications.map(p => p.date.slice(0, 4)))].sort().reverse();
const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function ResearchPhoto({
  name,
  profile,
  tall = false,
  anchor,
  children,
}: {
  name: string;
  profile: AuthorId;
  tall?: boolean;
  anchor: string;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVisible(false);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [visible]);

  return (
    <div
      className={`relative overflow-hidden rounded-xl ${tall ? 'row-span-2' : ''}`}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') setVisible(true);
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') setVisible(false);
      }}
      onFocus={event => {
        if (event.currentTarget.matches(':focus-visible')) setVisible(true);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
      }}
    >
      <button
        type="button"
        aria-label={name}
        aria-expanded={visible}
        className="absolute inset-0 cursor-pointer rounded-xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-tp-primary-deep"
        onClick={() => setVisible(value => !value)}
      >
        <span
          className={`absolute inset-0 motion-safe:transition-transform motion-safe:duration-500 ${visible ? 'scale-105' : ''}`}
        >
          {children}
        </span>
      </button>
      <Link
        to={`/team#${profile}`}
        aria-hidden={!visible}
        tabIndex={visible ? 0 : -1}
        className={`hover:underline focus-visible:underline absolute w-max max-w-[94%] -translate-x-1/2 origin-top rounded-lg bg-black/85 px-2 py-1 text-center text-[11px] font-medium leading-tight text-white shadow-md before:absolute before:bottom-full before:left-1/2 before:-translate-x-1/2 before:border-x-[5px] before:border-b-[5px] before:border-x-transparent before:border-b-black/85 motion-safe:transition-all motion-safe:duration-200 lg:text-xs ${anchor} ${visible ? 'scale-100 opacity-100' : 'pointer-events-none translate-y-1 scale-90 opacity-0'}`}
      >
        {name}
      </Link>
    </div>
  );
}

export default function ResearchArchive() {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [params, setParams] = useSearchParams();
  const author = authorIds.find(id => id === params.get('author'));
  const clearAuthor = () => {
    const next = new URLSearchParams(params);
    next.delete('author');
    setParams(next);
  };
  const matches = publications.filter(
    p =>
      (!author || p.authors.includes(author)) &&
      (filter === 'all' ||
        filter === p.variant ||
        (filter === 'demo' && p.variant === 'artifact') ||
        (filter === 'awards' && p.awards?.length)) &&
      normalize([p.title, p.subtitle, ...p.text, p.date].join(' ')).includes(
        normalize(query.trim())
      )
  );
  return (
    <div className="mx-auto max-w-7xl px-4 pb-20 md:px-6">
      <Helmet>
        <title>Research archive · SPHERE</title>
      </Helmet>
      <section className="grid overflow-hidden rounded-3xl bg-tp-cream-light md:grid-cols-[1.2fr_1fr]">
        <div className="self-center p-7 lg:p-14">
          <p className="font-mono text-xs uppercase tracking-widest text-tp-primary-deep">
            SPHERE · Research
          </p>
          <h1 className="my-6 text-5xl font-medium leading-none tracking-[-.06em] lg:text-7xl">
            Research <em className="font-display font-normal text-tp-primary-deep">archive.</em>
          </h1>
          <p className="max-w-[48ch] text-pretty leading-relaxed text-tp-slate">
            Explore how we model SaaS pricing, analyze subscription choices and put pricing rules
            into practice.
          </p>
        </div>
        <div className="grid h-[clamp(220px,56vw,360px)] grid-cols-2 grid-rows-3 gap-2 p-3 md:h-auto md:min-h-80 lg:min-h-[380px]">
          <ResearchPhoto
            profile="alejandro-garcia"
            name="Alejandro García-Fernández"
            anchor="left-[47%] top-[49%]"
            tall
          >
            <img
              className="absolute inset-0 size-full origin-[40%_32%] scale-150 object-cover object-[40%_32%]"
              src="/assets/landing/research/alejandro-garcia.webp"
              alt="Alejandro García-Fernández giving a talk on stage"
            />
          </ResearchPhoto>
          <ResearchPhoto
            profile="jose-antonio-parejo"
            name="José Antonio Parejo"
            anchor="bottom-1 left-[52%]"
          >
            <img
              className="absolute inset-0 size-full object-cover object-[52%_57%]"
              src="/assets/landing/research/jose-antonio-parejo.webp"
              alt="José Antonio Parejo giving a talk with a handheld microphone"
            />
          </ResearchPhoto>
          <ResearchPhoto
            profile="francisco-javier-cavero"
            name="Francisco Javier Cavero López"
            anchor="left-1/2 top-[63%]"
            tall
          >
            <img
              className="absolute inset-0 size-full origin-[50%_68%] scale-[1.7] object-cover object-[50%_68%]"
              src="/assets/landing/research/francisco-cavero.webp"
              alt="Francisco Javier Cavero López speaking in front of a chalkboard"
            />
          </ResearchPhoto>
          <ResearchPhoto
            profile="antonio-ruiz"
            name="Antonio Ruiz Cortés"
            anchor="bottom-1 left-[49%]"
          >
            <img
              className="absolute inset-0 size-full origin-[49%_12%] scale-[1.2] object-cover object-[49%_12%]"
              src="/assets/landing/research/antonio-ruiz.webp"
              alt="Antonio Ruiz Cortés holding his award at the BBVA ceremony"
            />
          </ResearchPhoto>
        </div>
      </section>
      <div className="mt-9 flex flex-wrap items-center justify-between gap-5 border-b border-tp-hairline pb-6">
        <div role="group" aria-label="Filter publications" className="flex flex-wrap gap-2">
          {Object.entries(filters).map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className="cursor-pointer rounded-full border border-tp-hairline px-4 py-2.5 text-sm font-medium transition-colors hover:border-tp-primary aria-pressed:bg-tp-ink aria-pressed:text-white"
            >
              {label}
            </button>
          ))}
        </div>
        <label className="flex w-full items-center gap-2 rounded-xl border border-tp-hairline bg-white px-4 py-3 focus-within:border-tp-primary md:w-80">
          <LuSearch aria-hidden />
          <input
            type="search"
            aria-label="Search publications"
            placeholder="Title, author, venue or year"
            className="min-w-0 flex-1 text-sm outline-none"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
      </div>
      {author && (
        <button
          type="button"
          aria-label={`Remove author filter for ${authorName(author)}`}
          onClick={clearAuthor}
          className="mt-5 inline-flex cursor-pointer items-center gap-3 rounded-full bg-tp-cream px-4 py-2 text-sm font-medium text-tp-primary-deep hover:underline"
        >
          {authorName(author)} <span aria-hidden="true">×</span>
        </button>
      )}
      <p role="status" className="mt-5 text-sm text-tp-slate">
        {matches.length} of {publications.length} works
      </p>
      {!matches.length && (
        <button
          className="my-8 cursor-pointer text-tp-primary-deep underline"
          onClick={() => {
            setFilter('all');
            setQuery('');
            if (author) clearAuthor();
          }}
        >
          Clear search and filters
        </button>
      )}
      {years.map(year => {
        const entries = matches.filter(item => item.date.startsWith(year));
        return (
          entries.length > 0 && (
            <section
              key={year}
              className="grid items-start gap-3 border-b border-tp-hairline py-9 md:grid-cols-[18%_1fr]"
            >
              <h2 className="font-display text-5xl italic tracking-tight text-tp-primary-deep md:sticky md:top-24 md:text-6xl">
                {year}
              </h2>
              <div className="divide-y divide-tp-hairline">
                {entries.map(item => (
                  <article key={item.href} className="relative py-7 first:pt-1">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-tp-slate">
                      <span
                        className={`grid size-9 place-items-center rounded-full ${item.variant === 'journal' ? 'bg-black' : 'bg-tp-primary-deep'}`}
                        aria-hidden
                      >
                        <PublicationIcon variant={item.variant} />
                      </span>
                      <span className="font-mono uppercase tracking-wider">{item.variant}</span>
                      <span>{item.text.join(' · ')}</span>
                    </div>
                    <h3 className="mt-4">
                      <a
                        href={item.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-start justify-between gap-4 text-xl font-medium leading-tight tracking-tight transition-colors hover:text-tp-primary-deep md:text-2xl"
                      >
                        {item.title}
                        <LuArrowUpRight className="shrink-0" aria-hidden />
                      </a>
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-tp-slate">{item.subtitle}</p>
                    {item.resource && (
                      <a
                        className="mr-4 mt-3 inline-flex items-center gap-1 text-sm font-medium text-tp-primary-deep hover:underline"
                        href={item.resource.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {item.resource.label}
                        <LuArrowUpRight aria-hidden />
                      </a>
                    )}
                    {item.awards?.map(award => (
                      <span
                        key={award}
                        className="mr-3 mt-3 inline-flex items-center gap-2 rounded-md bg-tp-cream px-3 py-1 text-xs font-medium"
                      >
                        <LuTrophy aria-hidden />
                        {award}
                      </span>
                    ))}
                  </article>
                ))}
              </div>
            </section>
          )
        );
      })}
    </div>
  );
}
