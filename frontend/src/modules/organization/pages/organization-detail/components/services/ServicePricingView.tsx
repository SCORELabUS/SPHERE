import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Pricing } from 'pricing4ts';
import Iconify from '../../../../../core/components/iconify';
import RouterLink from '../../../../../core/components/router-link';
import { parsePricingForRender, withVariables } from '../../../../../core/utils/pricing-render';
import { PricingRenderer } from '../../../../../pricing-editor/components/pricing-renderer';
import PricingCardOverview from '../../../../../pricing/components/pricing-card-overview';
import type { TreeAnalytics } from '../../../../../pricing/types/card';
import type { LinkedPricing } from './ServiceTreeNode';
import { planSummary, type ServicePricingSource } from './pricings';

/** Reads what a linked pricing is rendered from (cached by whoever passes it). */
export type PricingLoader = (pricingId: string) => Promise<ServicePricingSource>;

type Loaded =
  | { key: string; error: string }
  | {
      key: string;
      source: ServicePricingSource;
      /** The YAML rendered, with the variables of the simulator once applied. */
      yamlText: string;
      pricing: Pricing | null;
      errors: string[];
    };

const messageOf = (err: unknown) => (err as Error)?.message || 'Could not load the pricing';

const iconButton =
  'flex cursor-pointer items-center gap-1.5 rounded-lg border border-tp-hairline px-2.5 py-1.5 text-xs font-medium text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink disabled:cursor-not-allowed disabled:opacity-40';

/**
 * A pricing linked to a service, rendered as the Overview of its page renders
 * it (`PricingRenderer`, with the variables simulator) from the newest version
 * the viewer may read. Expand shows the whole Overview, details included, over
 * the window, where it has the room the details panel lacks.
 */
export default function ServicePricingView({
  pricingId,
  pricing,
  loadPricing,
}: {
  pricingId: string;
  pricing: LinkedPricing;
  loadPricing: PricingLoader;
}) {
  const [attempt, setAttempt] = useState(0);
  const key = `${pricingId}:${attempt}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [expanded, setExpanded] = useState(false);
  const expandButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    loadPricing(pricingId)
      .then(async source => {
        try {
          const parsed = await parsePricingForRender(source.yaml);
          if (active) setLoaded({ key, source, yamlText: source.yaml, pricing: parsed, errors: [] });
        } catch (err) {
          if (active) setLoaded({ key, source, yamlText: source.yaml, pricing: null, errors: [messageOf(err)] });
        }
      })
      .catch(err => active && setLoaded({ key, error: messageOf(err) }));
    return () => {
      active = false;
    };
  }, [pricingId, loadPricing, key]);

  const current = loaded?.key === key ? loaded : null;
  const ready = current && 'source' in current ? current : null;

  /** The variables simulator: the YAML with its `variables` replaced, rendered again. */
  const applyVariables = useCallback(
    async (variables: Record<string, unknown>) => {
      if (!ready) return;
      const yamlText = withVariables(ready.yamlText, variables);
      try {
        const parsed = await parsePricingForRender(yamlText);
        setLoaded(state => (state === ready ? { ...ready, yamlText, pricing: parsed, errors: [] } : state));
      } catch (err) {
        setLoaded(state => (state === ready ? { ...ready, errors: [messageOf(err)] } : state));
      }
    },
    [ready]
  );

  const closeExpanded = useCallback(() => {
    setExpanded(false);
    requestAnimationFrame(() => expandButton.current?.focus());
  }, []);

  const version = ready?.source.version ?? pricing.version;
  const isPrivate = ready ? ready.source.private : pricing.private;
  const summary = planSummary(pricing.plans, pricing.addOns);

  const title = (
    <div className="min-w-0 flex-1">
      <h4 className="flex min-w-0 items-center gap-2 font-display text-lg text-tp-ink">
        <span className="min-w-0 break-words">{pricing.name}</span>
        {isPrivate && (
          <Iconify
            icon="mdi:lock-outline"
            width={15}
            className="shrink-0 text-tp-steel"
            aria-label="Private version"
          />
        )}
      </h4>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-tp-steel">
        {version && <span className="font-mono">{version}</span>}
        {summary && <span>{summary}</span>}
      </p>
    </div>
  );

  const openPage = (
    <RouterLink
      href={pricing.href}
      className={iconButton}
      aria-label={`Open the page of ${pricing.name}`}
    >
      <Iconify icon="mdi:open-in-new" width={14} />
      <span className="hidden sm:inline">Open page</span>
    </RouterLink>
  );

  let body;
  if (!current) {
    body = (
      <p className="flex items-center gap-2 px-4 py-6 text-sm text-tp-steel">
        <Iconify icon="mdi:loading" width={16} className="animate-spin" /> Loading the pricing...
      </p>
    );
  } else if (!ready) {
    body = (
      <div className="flex flex-wrap items-center gap-2 px-4 py-6 text-sm text-tp-severity-error">
        {'error' in current && current.error}
        <button
          type="button"
          onClick={() => setAttempt(n => n + 1)}
          className="cursor-pointer text-xs font-medium text-tp-primary hover:underline"
        >
          Try again
        </button>
      </div>
    );
  } else if (!ready.pricing) {
    body = (
      <div className="grid gap-1 px-4 py-6 text-sm text-tp-steel">
        Could not load pricing preview
        {ready.errors.map(error => (
          <span key={error} className="text-xs text-tp-severity-error">
            {error}
          </span>
        ))}
      </div>
    );
  } else {
    body = (
      // Laid out by the panel's width, not the window's: a narrow panel gets the
      // plan cards instead of a table wider than itself.
      <div className="min-w-0">
        <PricingRenderer
          pricing={ready.pricing}
          errors={ready.errors}
          onApplyVariables={applyVariables}
          fit="container"
        />
      </div>
    );
  }

  return (
    <article
      aria-label={pricing.name}
      className="min-w-0 rounded-xl border border-tp-hairline bg-tp-canvas"
    >
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-tp-hairline px-4 py-3">
        {title}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            ref={expandButton}
            type="button"
            onClick={() => setExpanded(true)}
            disabled={!ready?.pricing}
            aria-label={`Expand ${pricing.name}`}
            title="See the whole Overview, with its details"
            className={iconButton}
          >
            <Iconify icon="mdi:arrow-expand" width={14} />
            <span className="hidden sm:inline">Expand</span>
          </button>
          {openPage}
        </div>
      </header>
      {ready?.errors.length && ready.pricing ? (
        <p className="border-b border-tp-hairline px-4 py-2 text-xs text-tp-severity-error">
          {ready.errors.join(' ')}
        </p>
      ) : null}
      {body}

      {expanded && ready && (
        <ExpandedPricing label={`${pricing.name} pricing`} onClose={closeExpanded}>
          <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-tp-hairline px-4 py-3 sm:px-5">
            {title}
            <div className="flex shrink-0 items-center gap-1.5">
              {openPage}
              <button
                type="button"
                // The first thing focused, so Escape and Enter close at once.
                autoFocus
                onClick={closeExpanded}
                aria-label="Close"
                title="Close (Esc)"
                className={iconButton}
              >
                <Iconify icon="mdi:close" width={14} />
                <span className="hidden sm:inline">Close</span>
              </button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-5">
            <PricingCardOverview
              pricing={ready.pricing}
              errors={ready.errors}
              handleApplyVariables={applyVariables}
              aSafe={(ready.source.analytics as unknown as TreeAnalytics | null) ?? null}
              yamlText={ready.yamlText}
              hasVersion
            />
          </div>
        </ExpandedPricing>
      )}
    </article>
  );
}

/**
 * A layer over the whole window. The page behind does not scroll meanwhile, and
 * Escape (unless something inside took it) or a click outside closes it.
 */
function ExpandedPricing({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const { body } = document;
    const overflow = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      body.style.overflow = overflow;
    };
  }, []);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      // The backdrop closes the layer when clicked; the panel keeps the usual cursor.
      className="fixed inset-0 z-[60] flex cursor-pointer bg-tp-ink/60 p-2 sm:p-4"
    >
      <div className="flex h-full w-full min-w-0 cursor-auto flex-col overflow-hidden rounded-2xl border border-tp-hairline bg-tp-canvas shadow-elevation-4">
        {children}
      </div>
    </div>,
    document.body
  );
}
