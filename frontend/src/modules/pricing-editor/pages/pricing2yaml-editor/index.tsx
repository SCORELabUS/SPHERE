import type { Monaco } from '@monaco-editor/react';
import { useLocation } from 'react-router-dom';
import { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Pricing, retrievePricingFromYaml } from 'pricing4ts';

import { PricingRenderer } from '../../components/pricing-renderer';
import VisualPricingEditor from '../../components/visual-editor';
import { Helmet } from 'react-helmet-async';
import Alerts from '../../../core/components/alerts';
import { useMode } from '../../../core/hooks/useTheme';
import GithubDarkTheme from '../../../core/theme/editor-themes/GitHub-Dark.json';
import TextmateTheme from '../../../core/theme/editor-themes/Textmate.json';
import type monaco from 'monaco-editor';
import { useEditorValue } from '../../hooks/useEditorValue';
import { parseEncodedYamlToStringYaml } from '../../services/export.service';
import { takePricingFragment, type PricingFragment } from '../../services/pricing-fragment';
import { EDITOR_WAIT_MS, LOADING_INDICATOR_DELAY_MS, editorSourceFromNavigation, type PublishedEditorSource } from '../../services/pricing-loading';
import { useCacheApi } from '../../components/pricing-renderer/api/cacheApi';
import { TEMPLATE_PETCLINIC_PRICING } from './templates/petclinic';
import { PRICING2YAML_SNIPPETS } from './templates/snippets';
import EditorSkeleton from '../../../core/components/skeletons/editor-skeleton';
import { ensureSyntaxVersion31, parseDraftFromYaml, type PricingDraft } from '../../services/pricing2yaml';
import ProblemsPanel from '../../components/problems-panel';
import ErrorBoundary from '../../../core/components/error-boundary';
import { VisualEditorUnavailable } from '../../components/visual-editor/components/VisualEditorUnavailable';
import TemplatesMenu from '../../components/templates-menu';
import { usePricingsApi } from '../../../pricing/api/pricingsApi';
import { useAuth } from '../../../auth/hooks/useAuth';
import { pricingYamlRequestInit } from '../../../core/utils/pricing-yaml';
import { usePricing2YamlLinter } from '../../hooks/usePricing2YamlLinter';
import { usePricing2YamlSnippets } from '../../hooks/usePricing2YamlSnippets';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';
import { alertsClearOfOrbit, OrbitButtonSpace } from '../../components/orbit-assistant';
import { templatesShortcutLabel } from '../../services/pricing2yaml/snippets';
import type { LintDiagnostic, LintSeverity } from '../../services/pricing2yaml/linter';

const Editor = lazy(() => import('../../components/monaco-yaml'));

const syntaxVersionOf = (yaml: string) => yaml.match(/^syntaxVersion:[ \t]*['"]?([^'"\n\r]+)['"]?\s*$/m)?.[1]?.trim();

async function parsePreview(text: string, signal: AbortSignal): Promise<Pricing> {
  if (syntaxVersionOf(text) === '3.1') return retrievePricingFromYaml(text);
  const response = await fetch('/api/v1/pricings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pricing: text }),
    signal,
  });
  if (!response.ok) throw new Error('Failed to parse pricing. Please check the YAML syntax.');
  const parsed: Pricing = await response.json();
  if (!['3.0', '3.1'].includes(parsed.syntaxVersion)) {
    throw new Error('Only Pricing YAML syntax version 3.X is supported in this editor.');
  }
  return parsed;
}

async function fetchYaml(url: string, init: RequestInit): Promise<string> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`The pricing file could not be loaded (HTTP ${response.status}).`);
  return response.text();
}

/** Namespace under which the linter owns its markers, so it never clears anyone else's. */
const LINTER_MARKER_OWNER = 'pricing2yaml-linter';

/** Shortcut advertised next to the templates menu. */
const TEMPLATES_SHORTCUT = templatesShortcutLabel();

/**
 * Plain scalars are strings to the YAML tokenizer, and Monaco keeps quick
 * suggestions off inside strings by default — which is precisely where a
 * top-level `feature` or `plan` is typed. Turning them on is what makes the
 * templates suggest themselves as the user types.
 */
const EDITOR_QUICK_SUGGESTIONS = { other: true, comments: false, strings: true } as const;

function toMarkerSeverity(monacoInstance: Monaco, severity: LintSeverity): number {
  switch (severity) {
    case 'error':
      return monacoInstance.MarkerSeverity.Error;
    case 'warning':
      return monacoInstance.MarkerSeverity.Warning;
    default:
      return monacoInstance.MarkerSeverity.Info;
  }
}

export default function EditorPage() {
  const [pricing, setPricing] = useState<Pricing>();
  const [errors, setErrors] = useState<string[]>([]);
  /** Why the pricing the editor was opened with could not be shown, when it could not. */
  const [loadError, setLoadError] = useState<string | null>(null);
  // The `#pricing=` fragment is removed from the URL as soon as it is read, so it
  // is read once per mount: React's strict mode runs the loading effect twice,
  // and its second run would no longer find it.
  const pricingFragmentRef = useRef<PricingFragment | null>(null);
  const [loadingYaml, setLoadingYaml] = useState(true);
  const [waitingForMonaco, setWaitingForMonaco] = useState(true);
  const previewReady = useRef(false);
  const location = useLocation();
  const openingVisual = loadingYaml && new URLSearchParams(location.search).get('mode') === 'visual';

  const { mode } = useMode();
  const { editorValue, setEditorValue, preferences, editorMode, setEditorMode, isDirty, setIsDirty, setPendingVisualDraft, saveDraft, setSourcePricing } = useEditorValue();
  const {getFromCache} = useCacheApi();
  const { getPricingBySlug } = usePricingsApi();
  const { authUser } = useAuth();
  const orbit = useEditorOrbit();

  const [monacoInstance, setMonacoInstance] = useState<Monaco | null>(null);
  const [codeEditor, setCodeEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(null);
  const lint = usePricing2YamlLinter(editorValue, {
    ...preferences,
    lintEnabled: preferences.lintEnabled && editorMode === 'code' && !openingVisual,
  });
  const [isTemplatesMenuOpen, setIsTemplatesMenuOpen] = useState(false);
  const insertSnippet = usePricing2YamlSnippets(
    codeEditor,
    monacoInstance,
    PRICING2YAML_SNIPPETS,
    useCallback(() => setIsTemplatesMenuOpen(true), [])
  );

  const visualDraft = useMemo(() => {
    if (editorMode !== 'visual' || loadingYaml || !editorValue) return null;
    try {
      return { draft: parseDraftFromYaml(ensureSyntaxVersion31(editorValue)) };
    } catch (err) {
      return { error: (err as Error).message.split('\n')[0].trim() };
    }
  }, [editorMode, loadingYaml, editorValue]);

  function handleEditorChange(value: string | undefined) {
    if (value === undefined) return;
    setLoadError(null);
    setEditorValue(value);
  }

  function handleEditorDidMount(editorInstance: Monaco) {
    editorInstance.editor.defineTheme(
      'github-dark',
      GithubDarkTheme as monaco.editor.IStandaloneThemeData
    );
    editorInstance.editor.defineTheme(
      'textmate',
      TextmateTheme as monaco.editor.IStandaloneThemeData
    );
  }

  function handleEditorMounted(
    editorInstance: monaco.editor.IStandaloneCodeEditor,
    monacoNamespace: Monaco
  ) {
    setCodeEditor(editorInstance);
    setMonacoInstance(monacoNamespace);
  }

  /** Moves the caret to a diagnostic so the user can fix it straight away. */
  function goToDiagnostic(diagnostic: LintDiagnostic) {
    if (!codeEditor) {
      return;
    }

    codeEditor.revealLineInCenter(diagnostic.startLineNumber);
    codeEditor.setPosition({
      lineNumber: diagnostic.startLineNumber,
      column: diagnostic.startColumn,
    });
    codeEditor.focus();
  }

  // Resolve the document first. Preview and linting can finish after the editor opens.
  useEffect(() => {
    if (pricingFragmentRef.current === null) {
      pricingFragmentRef.current = takePricingFragment(globalThis.location, globalThis.history);
    }

    const request = new AbortController();
    const query = new URLSearchParams(location.search);
    setLoadingYaml(true);
    setLoadError(null);
    setErrors([]);
    setSourcePricing(null);
    setPendingVisualDraft(null);
    setIsDirty(false);
    setPricing(undefined);
    previewReady.current = false;

    const showPricing = (yaml: string) => {
      setEditorValue(yaml);
      setLoadingYaml(false);
    };

    async function openPricing(fragment: PricingFragment) {
      if (fragment.status === 'invalid') throw new Error(fragment.error);
      if (fragment.status === 'ok') return showPricing(fragment.yaml);

      const pricingParam = query.get('pricing');
      const pricingUrl = query.get('pricingUrl');
      const sourceParam = query.get('source');
      if (sourceParam) {
        const [organizationId, slug] = sourceParam.split('/');
        const collectionSlug = query.get('collection');
        const requestedVersion = query.get('version');
        const openVersion = async ({ yaml: sourceUrl, ...source }: PublishedEditorSource) => {
          const yamlUrl = sourceUrl.startsWith('http') ? sourceUrl : `${import.meta.env.VITE_API_URL}${sourceUrl}`;
          const yaml = await fetchYaml(yamlUrl, { ...pricingYamlRequestInit(yamlUrl, authUser?.token), signal: request.signal });
          if (request.signal.aborted) return;
          setSourcePricing({ ...source, baseYaml: yaml });
          const visual = query.get('mode') === 'visual';
          setEditorMode(visual ? 'visual' : 'code');
          showPricing(visual ? ensureSyntaxVersion31(yaml) : yaml);
        };

        // The pricing page already has the selected version's metadata. Fetch
        // its YAML from the API, which still checks the current user's access.
        const knownVersion = editorSourceFromNavigation(location.state, query);
        if (knownVersion) {
          try {
            await openVersion(knownVersion);
            return;
          } catch {
            if (request.signal.aborted) return;
            // Refresh metadata if the pricing changed after opening its page.
          }
        }
        const data = await getPricingBySlug(slug, organizationId, collectionSlug, request.signal);
        const versions: { id: string; version: string; yaml: string }[] = data.versions ?? [];
        const version = versions.find(candidate => candidate.version === requestedVersion) ?? versions[0];
        if (!version) throw new Error('The pricing to edit has no versions.');
        return openVersion({
          organizationId,
          slug,
          collectionSlug: collectionSlug && collectionSlug !== 'undefined' ? collectionSlug : null,
          name: data.name ?? slug,
          version: version.version,
          yaml: version.yaml,
          pricingId: data.pricingId,
          versionId: version.id,
        });
      }

      const yaml = pricingUrl
        ? await fetchYaml(pricingUrl, { signal: request.signal })
        : !pricingParam
          ? TEMPLATE_PETCLINIC_PRICING
          : parseEncodedYamlToStringYaml(pricingParam.length > 36 ? pricingParam : await getFromCache(pricingParam));
      if (!request.signal.aborted) showPricing(yaml);
    }

    const initialFragment = pricingFragmentRef.current;
    // React's development effect replay can cancel the first request before it starts.
    void Promise.resolve().then(() => {
      if (!request.signal.aborted) return openPricing(initialFragment);
    }).catch(err => {
      if (request.signal.aborted) return;
      const message = err?.message || 'The pricing could not be loaded.';
      setLoadError(message);
      setErrors([message]);
      setLoadingYaml(false);
    });

    const handleHashChange = () => {
      const next = takePricingFragment(globalThis.location, globalThis.history);
      if (next.status === 'absent') return;
      if (next.status === 'invalid') {
        setErrors([next.error]);
        return;
      }
      request.abort();
      pricingFragmentRef.current = next;
      setSourcePricing(null);
      setPendingVisualDraft(null);
      setIsDirty(false);
      setLoadError(null);
      showPricing(next.yaml);
    };
    globalThis.addEventListener('hashchange', handleHashChange);

    return () => {
      request.abort();
      globalThis.removeEventListener('hashchange', handleHashChange);
    };
    // The location is the input to a load. Auth and context callbacks are captured for that load.
  }, [location.search, location.state]);

  useEffect(() => {
    if (loadingYaml || !editorValue) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const parsed = await parsePreview(editorValue, request.signal);
        if (request.signal.aborted) return;
        setPricing(parsed);
        setErrors([]);
      } catch (err) {
        if (!request.signal.aborted) setErrors([(err as Error).message]);
      } finally {
        if (!request.signal.aborted) previewReady.current = true;
      }
    }, previewReady.current ? 250 : 0);
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [editorValue, loadingYaml]);

  useEffect(() => {
    if (editorMode !== 'code' || loadingYaml || codeEditor) {
      setWaitingForMonaco(false);
      return;
    }
    setWaitingForMonaco(true);
    const timer = setTimeout(() => setWaitingForMonaco(false), EDITOR_WAIT_MS);
    return () => clearTimeout(timer);
  }, [editorMode, loadingYaml, codeEditor]);

  // Publishes the linter output as editor markers, which is what draws the
  // squiggles and the hover tooltips over the offending YAML.
  useEffect(() => {
    const model = codeEditor?.getModel();

    if (!monacoInstance || !model) {
      return;
    }

    monacoInstance.editor.setModelMarkers(
      model,
      LINTER_MARKER_OWNER,
      lint.diagnostics.map(diagnostic => ({
        severity: toMarkerSeverity(monacoInstance, diagnostic.severity),
        message: diagnostic.message,
        code: diagnostic.code,
        source: 'Pricing2Yaml',
        startLineNumber: diagnostic.startLineNumber,
        startColumn: diagnostic.startColumn,
        endLineNumber: diagnostic.endLineNumber,
        endColumn: diagnostic.endColumn,
      }))
    );

    return () => {
      if (!model.isDisposed()) {
        monacoInstance.editor.setModelMarkers(model, LINTER_MARKER_OWNER, []);
      }
    };
  }, [monacoInstance, codeEditor, lint]);

  const handleVisualDraftChange = useCallback((draft: PricingDraft) => {
    setPendingVisualDraft(draft);
    setIsDirty(true);
  }, [setPendingVisualDraft, setIsDirty]);

  return (
    <>
      <Helmet>
        <title>SPHERE - Pricing2Yaml Editor</title>
      </Helmet>

      <AnimatePresence mode="wait">
        {editorMode === 'visual' || openingVisual ? (
          <motion.div
            key="visual"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="h-full w-full"
          >
            {loadError || visualDraft?.error ? (
              <VisualEditorUnavailable
                message={loadError ?? visualDraft?.error ?? ''}
                onBackToCode={() => setEditorMode('code')}
              />
            ) : visualDraft?.draft ? (
              <ErrorBoundary
                resetKey={editorValue}
                fallback={error => (
                  <VisualEditorUnavailable
                    message={error.message}
                    onBackToCode={() => setEditorMode('code')}
                  />
                )}
              >
                <VisualPricingEditor
                  loadedDraft={visualDraft.draft}
                  isDirty={isDirty}
                  onDraftChange={handleVisualDraftChange}
                  onSave={saveDraft}
                />
              </ErrorBoundary>
            ) : (
              <EditorSkeleton />
            )}
          </motion.div>
        ) : (
          <motion.div
            key="code"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            // One column and two rows of half the height below lg, two columns from lg. A track never grows past its
            // share, so a wide preview cannot push the editor out of view or over ORBIT's panel.
            className="grid h-full w-full grid-cols-1 grid-rows-2 gap-4 bg-slate-300 lg:grid-cols-2 lg:grid-rows-1"
          >
            <div className="relative flex h-full min-h-0 min-w-0 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-tp-surface-code px-3 py-1.5">
                <TemplatesMenu
                  snippets={PRICING2YAML_SNIPPETS}
                  onSelect={insertSnippet}
                  isOpen={isTemplatesMenuOpen}
                  onOpenChange={setIsTemplatesMenuOpen}
                  disabled={!codeEditor}
                />
                <p className="hidden text-[10px] text-white/30 lg:block">
                  Type <span className="font-mono text-white/45">feature</span>,{' '}
                  <span className="font-mono text-white/45">plan</span>… in the editor, or press{' '}
                  <kbd className="rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[9px] text-white/45">
                    {TEMPLATES_SHORTCUT}
                  </kbd>
                </p>
              </div>
              <div className="min-h-0 flex-1">
                <ErrorBoundary resetKey={location.key} fallback={() => <div role="alert" className="p-4">The code editor could not load. Reload the page to try again.</div>}>
                <Suspense fallback={<EditorSkeleton />}>
                <Editor
                  height="100%"
                  defaultLanguage="yaml"
                  onChange={handleEditorChange}
                  value={editorValue}
                  theme={mode === 'light' ? 'textmate' : 'github-dark'}
                  beforeMount={handleEditorDidMount}
                  onMount={handleEditorMounted}
                  options={{
                    minimap: {
                      enabled: false,
                    },
                    fontSize: 16,
                    quickSuggestions: EDITOR_QUICK_SUGGESTIONS,
                  }}
                />
                </Suspense>
                </ErrorBoundary>
              </div>
              {(preferences.lintEnabled || errors.length > 0) && <ProblemsPanel
                diagnostics={lint.diagnostics}
                errors={lint.errors}
                warnings={lint.warnings}
                parseErrors={errors}
                onSelect={goToDiagnostic}
              />}
            </div>
            <div className="box-border flex h-full min-h-0 min-w-0 flex-col overflow-y-auto overflow-x-hidden bg-slate-200 py-2">
              <div className="w-full">
                {pricing ? <PricingRenderer pricing={pricing} errors={errors} onApplyVariables={(variables) => {
                  const newYaml = (function replaceVariablesInYaml(yaml: string, vars: Record<string, unknown>) {
                    const serializeVal = (v: unknown) => {
                      if (typeof v === 'string') return JSON.stringify(v);
                      if (typeof v === 'boolean') return v ? 'true' : 'false';
                      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
                      return JSON.stringify(v);
                    };

                    const varsLines = ['variables:'];
                    for (const k of Object.keys(vars)) {
                      varsLines.push(`  ${k}: ${serializeVal(vars[k])}`);
                    }
                    const varsBlock = varsLines.join('\n');

                    const variablesRegex = /^variables:\n(?:[ \t]+.+\n?)*/gm;

                    if (variablesRegex.test(yaml)) {
                      return yaml.replace(variablesRegex, varsBlock + '\n');
                    } else {
                      const insertAfterRegex = /^(createdAt:.*|currency:.*)$/mi;
                      const m = insertAfterRegex.exec(yaml);
                      if (m) {
                        const idx = (m.index ?? 0) + (m[0]?.length ?? 0);
                        return yaml.slice(0, idx) + '\n' + varsBlock + yaml.slice(idx);
                      }
                      return yaml + '\n' + varsBlock + '\n';
                    }
                  })(editorValue, variables);

                  setEditorValue(newYaml);
                }} /> : loadError ? (
                  <div role="alert" className="m-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
                    <p className="font-semibold">There is no pricing to show</p>
                    <p className="mt-1">{loadError}</p>
                  </div>
                ) : <EditorSkeleton />}
              </div>
              <OrbitButtonSpace />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {loadingYaml || (editorMode === 'code' && waitingForMonaco && !loadError) ? (
        // Fades in after LOADING_INDICATOR_DELAY_MS, so a quick load does not
        // flicker. Opacity and rotation run on the compositor, so the overlay
        // keeps appearing and spinning while the main thread is busy.
        <div
          role="status"
          aria-live="polite"
          data-testid="pricing-loading"
          className="absolute inset-0 z-40 flex items-center justify-center bg-tp-ink/40"
          style={{ animation: `fade-in 200ms ease-out ${LOADING_INDICATOR_DELAY_MS}ms both` }}
        >
          <div className="flex items-center gap-3 rounded-lg border border-tp-hairline bg-tp-canvas px-4 py-3 text-sm font-medium text-tp-ink shadow-elevation-4">
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-tp-primary border-t-transparent"
            />
            Loading pricing…
          </div>
        </div>
      ) : null}

      {/* Kept clear of ORBIT's panel, whose message box it would cover, and of its button. */}
      <Alerts messages={errors} className={alertsClearOfOrbit(orbit)} />
    </>
  );
}
