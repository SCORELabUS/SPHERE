import { useCallback, useEffect, useRef, useState } from 'react';
import { FiAlertTriangle, FiLoader, FiPlus } from 'react-icons/fi';
import BetaBadge from '../../beta/components/beta-badge';
import { useBetaFeature } from '../../beta/hooks/useBetaFeatures';
import { useAiModels } from '../../ai-models/hooks/useAiModels';
import { useProviderCatalogs } from '../../ai-models/hooks/useProviderCatalogs';
import type { AiSettings } from '../../ai-models/utils/ai-models';
import { useUserModelSupport } from '../../harvey/hooks/useUserModelSupport';
import AiFeatureRow from './AiFeatureRow';
import AiProviderCard from './AiProviderCard';
import AiProviderForm from './AiProviderForm';
import VoiceInputSection from './VoiceInputSection';

interface Props {
  onDirtyChange?: (dirty: boolean) => void;
  /** Opens at the voice input block, where the links about the speech model go. */
  atVoiceInput?: boolean;
}

const nothing = () => undefined;
const PROVIDER_FORM = 'provider-form';

/**
 * Settings → AI models (beta feature `ai-models`): the providers the user connects with
 * their keys and, for each of SPHERE's features that run on a model, whether it uses
 * SPHERE's or one of theirs. The features come from the API: a new one needs nothing here.
 * Voice input closes the page: its model runs in the browser, so it is there even when the
 * providers cannot be loaded.
 */
export default function AiModelsSection({ onDirtyChange = nothing, atVoiceInput = false }: Props) {
  const { settings, loadError, apply } = useAiModels();
  const voiceInput = useBetaFeature('orbit-voice-input');
  const catalogs = useProviderCatalogs();
  const support = useUserModelSupport(settings?.features.map(feature => feature.id) ?? []);
  /** The provider being edited, `new` for one being added. */
  const [form, setForm] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const providersRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<HTMLDivElement>(null);

  // Once what goes above it is on the page, or it would be pushed out of sight.
  const settled = Boolean(settings || loadError);
  useEffect(() => {
    if (atVoiceInput && settled) voiceRef.current?.scrollIntoView?.({ block: 'start' });
  }, [atVoiceInput, settled]);

  // With a long list, or from a feature below, the form opens out of sight.
  useEffect(() => {
    if (form !== null) formRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [form]);

  // The form and every feature can hold changes; the section has some while any of them does.
  const dirtyParts = useRef(new Set<string>());
  const markDirty = useCallback(
    (part: string, dirty: boolean) => {
      if (dirty) dirtyParts.current.add(part);
      else dirtyParts.current.delete(part);
      onDirtyChange(dirtyParts.current.size > 0);
    },
    [onDirtyChange]
  );
  const formDirty = useCallback((dirty: boolean) => markDirty(PROVIDER_FORM, dirty), [markDirty]);

  const saved = useCallback(
    (next: AiSettings) => {
      apply(next);
      setForm(null);
      // The page shrinks without the form: the list stays in sight.
      providersRef.current?.scrollIntoView?.({ block: 'nearest' });
    },
    [apply]
  );
  const closeForm = useCallback(() => setForm(null), []);
  const addProvider = useCallback(() => setForm('new'), []);

  const editing = settings?.providers.find(provider => provider.id === form) ?? null;
  const full = settings !== null && settings.providers.length >= settings.maxProviders;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-medium text-tp-ink">
          AI models <BetaBadge />
        </h2>
        <p className="mt-0.5 text-sm text-tp-steel">
          The AI models behind SPHERE’s features: SPHERE’s own, or one from the providers you connect
        </p>
      </div>

      {loadError && !settings && (
        <p role="alert" className="text-sm text-tp-severity-error">
          {loadError}
        </p>
      )}
      {!settings && !loadError && (
        <div className="flex items-center gap-2 text-sm text-tp-steel">
          <FiLoader className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      {settings && !settings.available && (
        <div className="flex items-start gap-3 rounded-[12px] border border-tp-severity-warning-border bg-tp-severity-warning-bg px-6 py-4">
          <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-tp-severity-warning" />
          <p className="text-sm text-tp-ink">
            This SPHERE server is not set up to store API keys, so no provider can be added and the saved ones cannot be used.
          </p>
        </div>
      )}

      {settings && (
        <>
          <section aria-labelledby="ai-providers-title" className="space-y-4">
            <div>
              <h3 id="ai-providers-title" className="text-sm font-medium text-tp-ink">
                Your providers
              </h3>
              <p className="mt-0.5 text-xs text-tp-steel">
                Each is a connection with its own key. One is enough for as many of its models as you use
              </p>
            </div>

            {settings.providers.length > 0 && (
              <div
                ref={providersRef}
                className="divide-y divide-tp-hairline overflow-hidden rounded-[12px] border border-tp-hairline bg-tp-canvas"
              >
                {settings.providers.map(provider => (
                  <AiProviderCard
                    key={provider.id}
                    provider={provider}
                    settings={settings}
                    catalogs={catalogs}
                    onEdit={settings.available ? () => setForm(provider.id) : undefined}
                    onChanged={apply}
                    onRemoved={next => {
                      apply(next);
                      setForm(current => (current === provider.id ? null : current));
                    }}
                  />
                ))}
              </div>
            )}

            {form !== null && (form === 'new' || editing) ? (
              <div ref={formRef}>
                <AiProviderForm
                  key={form}
                  editing={editing}
                  providers={settings.providers}
                  onSaved={saved}
                  onCancel={closeForm}
                  onDirtyChange={formDirty}
                />
              </div>
            ) : settings.available ? (
              <button
                type="button"
                onClick={addProvider}
                disabled={full}
                className="flex cursor-pointer items-center gap-2 rounded-md bg-tp-primary px-4 py-2.5 text-sm font-medium text-tp-on-primary transition-colors hover:bg-tp-primary-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FiPlus className="h-4 w-4" />{' '}
                {full ? `You have ${settings.maxProviders} providers, the most you can save` : 'Add a provider'}
              </button>
            ) : null}
          </section>

          <section aria-labelledby="ai-features-title" className="space-y-4">
            <div>
              <h3 id="ai-features-title" className="text-sm font-medium text-tp-ink">
                What each feature uses
              </h3>
              <p className="mt-0.5 text-xs text-tp-steel">
                With SPHERE’s model there is nothing to set up and its usage limits apply. Turn it off to use one of yours
              </p>
            </div>
            <div className="divide-y divide-tp-hairline rounded-[12px] border border-tp-hairline bg-tp-canvas">
              {settings.features.map(feature => (
                <AiFeatureRow
                  key={feature.id}
                  feature={feature}
                  settings={settings}
                  catalogs={catalogs}
                  support={support[feature.id] ?? null}
                  onAddProvider={addProvider}
                  onDirtyChange={markDirty}
                />
              ))}
            </div>
          </section>

          <ul className="space-y-2 rounded-[12px] border border-tp-hairline bg-tp-canvas px-6 py-4 text-xs text-tp-steel">
            <li>API keys are stored encrypted, never shown again, and only SPHERE’s server uses them, to call their provider.</li>
            <li>What a feature needs to answer (your messages, and the pricings and SPHERE data they are about) goes to the provider it uses.</li>
            <li>
              With your own model, your provider’s limits and charges apply. If it fails you are told and asked which one to use:
              SPHERE never switches by itself.
            </li>
          </ul>
        </>
      )}

      {voiceInput && (
        // Below the page's sticky header when it is scrolled to.
        <div ref={voiceRef} className="scroll-mt-24">
          <VoiceInputSection />
        </div>
      )}
    </div>
  );
}
