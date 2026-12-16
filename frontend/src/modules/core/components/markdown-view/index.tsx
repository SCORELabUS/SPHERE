import ReactMarkdown, { type Components } from 'react-markdown';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import { safeMarkdownUrl } from '../../utils/markdown-file';
import remarkSemanticTables from './semantic-tables';

const standardMarkdown = [remarkGfm];
const markdownWithSemanticTables = [remarkGfm, remarkDirective, remarkSemanticTables];

/**
 * Turns every address of the document into one that may be followed, or
 * nothing: http(s), mail and in-page anchors for links, http(s) for images.
 */
function urlTransform(url: string, key: string): string {
  return safeMarkdownUrl(url, key === 'src' ? 'image' : 'link') ?? '';
}

const linkClass = 'cursor-pointer break-words text-tp-link underline underline-offset-2 hover:text-tp-primary-deep';

const components: Components = {
  h1: ({ children }) => <h1 className="mb-3 mt-6 font-display text-2xl text-tp-ink first:mt-0">{children}</h1>,
  h2: ({ children }) => (
    <h2 className="mb-2 mt-6 border-b border-tp-hairline pb-1 font-display text-xl text-tp-ink first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="mb-2 mt-5 text-base font-semibold text-tp-ink first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-1.5 mt-4 text-sm font-semibold text-tp-ink first:mt-0">{children}</h4>,
  h5: ({ children }) => <h5 className="mb-1 mt-3 text-sm font-semibold text-tp-slate first:mt-0">{children}</h5>,
  h6: ({ children }) => (
    <h6 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-tp-steel first:mt-0">{children}</h6>
  ),
  p: ({ children }) => <p className="my-3 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children, className }) => (
    <ul className={`my-3 space-y-1 pl-5 ${className?.includes('contains-task-list') ? 'list-none pl-1' : 'list-disc'}`}>
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className="my-3 list-decimal space-y-1 pl-5">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed marker:text-tp-steel">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-tp-primary/40 bg-tp-surface py-1 pl-3 pr-2 text-tp-slate">{children}</blockquote>
  ),
  hr: () => <hr className="my-5 border-tp-hairline" />,
  a: ({ href, children }) => {
    if (!href) return <span className="break-words">{children}</span>;
    if (href.startsWith('#')) {
      return (
        <a href={href} className={linkClass}>
          {children}
        </a>
      );
    }
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" className={linkClass}>
        {children}
      </a>
    );
  },
  img: ({ src, alt }) =>
    src ? (
      <img
        src={src}
        alt={alt ?? ''}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="my-3 h-auto max-w-full rounded-lg border border-tp-hairline"
      />
    ) : (
      <span className="text-tp-steel">[{alt || 'image'}]</span>
    ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-tp-hairline">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-tp-surface">{children}</thead>,
  tr: ({ children }) => <tr className="border-t border-tp-hairline first:border-t-0">{children}</tr>,
  th: ({ children, style, className }) => (
    <th style={style} className={`whitespace-nowrap px-3 py-2 text-xs font-semibold ${className ?? 'text-tp-slate'}`}>
      {children}
    </th>
  ),
  td: ({ children, style, className }) => (
    <td style={style} className={`px-3 py-2 align-top ${className ?? 'text-tp-ink'}`}>
      {children}
    </td>
  ),
  pre: ({ children }) => (
    <pre className="my-3 overflow-x-auto rounded-lg bg-tp-surface-code p-3 font-mono text-[13px] leading-relaxed text-tp-on-dark [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit">
      {children}
    </pre>
  ),
  code: ({ children, className }) => (
    <code className={`rounded bg-tp-surface px-1 py-0.5 font-mono text-[0.85em] text-tp-ink ${className ?? ''}`}>{children}</code>
  ),
  input: ({ checked }) => (
    <input type="checkbox" checked={!!checked} disabled readOnly className="mr-1.5 align-middle accent-tp-primary" />
  ),
};

interface Props {
  /** The Markdown text, e.g. a file a user uploaded. */
  content: string;
  className?: string;
  semanticTables?: boolean;
}

/**
 * Renders Markdown written by users safely: GitHub-flavoured Markdown (tables,
 * task lists, strikethrough), with raw HTML left out, so nothing in the text
 * runs or styles the page. Links open in a new tab without handing over the
 * page (`rel="noreferrer noopener"`); only http(s), mail and in-page addresses
 * are followed, and images load only from http(s) without a referrer.
 */
export default function MarkdownView({ content, className = '', semanticTables = false }: Props) {
  return (
    <div className={`min-w-0 break-words text-sm text-tp-ink ${className}`}>
      <ReactMarkdown
        remarkPlugins={semanticTables ? markdownWithSemanticTables : standardMarkdown}
        skipHtml
        urlTransform={urlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
