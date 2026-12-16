import { useState, useRef, useEffect, useId } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FiArrowUpRight, FiUploadCloud } from 'react-icons/fi';
import { useEditorValue } from '../../hooks/useEditorValue';
import { downloadYaml } from '../../services/export.service';
import { getClearEditorValue } from '../../services/clear.service';
import { dropdownVariants, transitionFast } from '../../../core/utils/motion-variants';
import { useRouter } from '../../../core/hooks/useRouter';
import { ensureSyntaxVersion31 } from '../../services/pricing2yaml';
import type { EditorMode } from '../../contexts/editorValueContext';
import ConfirmModal from '../../../core/components/confirm-modal';
import { useAuth } from '../../../auth/hooks/useAuth';
import EditorAccountMenu from './editor-account-menu';
import EditorPreferenceSwitch from './editor-preference-switch';
import PublishPricingModal from './publish-pricing-modal';
import ProposeChangesModal, { type ProposalBase, type ProposalTarget } from './propose-changes-modal';

interface Props {
  onShareLink: () => void;
  onImport: () => void;
}

export default function EditorHeader({ onShareLink, onImport }: Props) {
  const router = useRouter();
  const { authUser } = useAuth();
  const { editorValue, setEditorValue, editorMode, setEditorMode, isDirty, setIsDirty, saveDraft, sourcePricing, preferences, setEditorPreference } = useEditorValue();
  const [openMenu, setOpenMenu] = useState<'file' | 'editor' | 'export' | null>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const editorMenuRef = useRef<HTMLDivElement>(null);
  const editorMenuId = useId();
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [originalValue, setOriginalValue] = useState('');
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);
  const [pendingMode, setPendingMode] = useState<EditorMode | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  // The draft proposed as a pull request, to a pricing the user may not publish versions of.
  const [proposal, setProposal] = useState<{ target: ProposalTarget; base: ProposalBase | null; yaml: string } | null>(null);

  useEffect(() => {
    if (originalValue === '' && editorValue) {
      setOriginalValue(editorValue);
    }
  }, [editorValue, originalValue]);

  useEffect(() => {
    if (!openMenu) return;
    const menu = { file: fileMenuRef, editor: editorMenuRef, export: exportMenuRef }[openMenu];
    const handleClickOutside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpenMenu(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpenMenu(null);
      menu.current?.querySelector('button')?.focus();
    };

    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openMenu]);

  const handleDownload = () => {
    try {
      downloadYaml(editorValue);
      setOpenMenu(null);
    } catch {
      // Error downloading yaml
    }
  };

  const handleModeToggle = (mode: EditorMode) => {
    if (mode === editorMode) return;
    if (editorMode === 'visual' && isDirty) {
      setPendingMode(mode);
      setShowUnsavedConfirm(true);
      return;
    }
    if (mode === 'visual') {
      setEditorValue(ensureSyntaxVersion31(editorValue));
    }
    setEditorMode(mode);
  };

  const handleConfirmSave = () => {
    saveDraft();
    if (pendingMode === 'visual') {
      setEditorValue(ensureSyntaxVersion31(editorValue));
    }
    setEditorMode(pendingMode!);
    setShowUnsavedConfirm(false);
    setPendingMode(null);
  };

  const handleConfirmDiscard = () => {
    setIsDirty(false);
    if (pendingMode === 'visual') {
      setEditorValue(ensureSyntaxVersion31(editorValue));
    }
    setEditorMode(pendingMode!);
    setShowUnsavedConfirm(false);
    setPendingMode(null);
  };

  return (
    <>
    <header className="sticky top-0 z-40 grid min-h-14 shrink-0 grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 border-b border-white/10 bg-tp-surface-code px-3 py-2 sm:flex sm:h-14 sm:flex-nowrap sm:px-4 sm:py-0">
      {/* Left: Logo + back. From sm the two sides share the width equally, which centres the toggle while they fit;
          the actions never shrink, so on a narrow header the toggle moves aside instead of going under them. */}
      <div className="flex min-w-0 items-center gap-3 sm:flex-1 sm:basis-0 sm:overflow-hidden">
        <button
          type="button"
          onClick={() => router.push('/')}
          className="cursor-pointer text-xs font-semibold tracking-[0.22em] text-white/60 transition-colors hover:text-white"
        >
          SPHERE
        </button>
        <span className="hidden text-white/20 md:inline">/</span>
        <span className="hidden truncate text-xs text-white/40 md:inline">Pricing2Yaml Editor</span>
        {sourcePricing ? (
          <span className="hidden max-w-[16rem] truncate rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-white/60 xl:inline" title={`Editing ${sourcePricing.name} from version ${sourcePricing.version}`}>
            Editing <span className="font-medium text-white/80">{sourcePricing.name}</span> · from {sourcePricing.version}
          </span>
        ) : null}
        {authUser.isAuthenticated ? (
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-emerald-300 lg:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Workspace connected
          </span>
        ) : null}
      </div>

      {/* Center: Mode toggle */}
      <div className="col-span-3 row-start-2 justify-self-center sm:mx-2 sm:shrink-0">
        <div className="inline-flex items-center rounded-lg border border-white/10 bg-white/5 p-0.5">
          {(['code', 'visual'] as EditorMode[]).map((mode) => {
            const isActive = editorMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => handleModeToggle(mode)}
                className="relative cursor-pointer rounded-md px-3 py-1 text-[11px] font-medium transition-colors"
              >
                {isActive && (
                  <motion.span
                    layoutId="editor-mode-bg"
                    className="absolute inset-0 rounded-md bg-white/15"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
                <span className={`relative z-10 ${isActive ? 'text-white' : 'text-white/40 hover:text-white/60'}`}>
                  {mode === 'code' ? 'Code' : 'Visual'}
                  {mode === 'visual' && isDirty && (
                    <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-400" title="Unsaved changes" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Action buttons */}
      <div className="col-start-3 row-start-1 ml-auto flex items-center gap-0.5 sm:flex-1 sm:basis-0 sm:justify-end sm:gap-1">
        {/* File menu */}
        <div ref={fileMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(current => current === 'file' ? null : 'file')}
            className="cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white sm:px-3"
          >
            File
          </button>
          <AnimatePresence>
            {openMenu === 'file' && (
              <motion.div
                variants={dropdownVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                transition={transitionFast}
                className="absolute left-0 top-full z-50 mt-1 w-[180px] rounded-lg border border-white/10 bg-tp-surface-code py-1 shadow-elevation-4"
              >
                <button
                  type="button"
                  onClick={() => { setEditorValue(originalValue); setOpenMenu(null); }}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
                  </svg>
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => { onImport(); setOpenMenu(null); }}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                  </svg>
                  Import YAML
                </button>
                <button
                  type="button"
                  onClick={() => { setEditorValue(getClearEditorValue()); setOpenMenu(null); }}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12h-15" />
                  </svg>
                  Clear
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div ref={editorMenuRef} className="relative"
          onBlur={event => {
            if (openMenu === 'editor' && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
              setOpenMenu(null);
            }
          }}
        >
          <button
            type="button"
            aria-expanded={openMenu === 'editor'}
            aria-controls={openMenu === 'editor' ? editorMenuId : undefined}
            onClick={() => setOpenMenu(current => current === 'editor' ? null : 'editor')}
            className="cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-3"
          >
            Editor
          </button>
          <AnimatePresence>
            {openMenu === 'editor' && (
              <motion.div
                id={editorMenuId}
                role="group"
                aria-label="Editor settings"
                variants={dropdownVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                transition={transitionFast}
                className="fixed inset-x-3 top-[5.25rem] z-50 rounded-lg border border-white/15 bg-tp-surface-code p-1 shadow-elevation-4 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1 sm:w-68"
              >
                <EditorPreferenceSwitch
                  label="YAML linter"
                  description="Show diagnostics while editing YAML."
                  checked={preferences.lintEnabled}
                  onChange={enabled => setEditorPreference('lintEnabled', enabled)}
                />
                <EditorPreferenceSwitch
                  label="Enforceability warnings"
                  description="Check expressions and linked usage limits for enforcement."
                  checked={preferences.enforceabilityEnabled}
                  disabled={!preferences.lintEnabled}
                  onChange={enabled => setEditorPreference('enforceabilityEnabled', enabled)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Export menu */}
        <div ref={exportMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(current => current === 'export' ? null : 'export')}
            className="cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white sm:px-3"
          >
            Export
          </button>
          <AnimatePresence>
            {openMenu === 'export' && (
              <motion.div
                variants={dropdownVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                transition={transitionFast}
                className="absolute right-0 top-full z-50 mt-1 w-[180px] rounded-lg border border-white/10 bg-tp-surface-code py-1 shadow-elevation-4"
              >
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                  </svg>
                  Download YAML
                </button>
                <button
                  type="button"
                  onClick={() => { onShareLink(); setOpenMenu(null); }}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
                  </svg>
                  Share Link
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Documentation */}
        <button
          type="button"
          onClick={() => window.open('https://sphere-docs.vercel.app/docs/2.0.1/api/pricing-description-languages/Pricing2Yaml/the-pricing2yaml-syntax', '_blank')}
          className="hidden cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white lg:block"
        >
          Docs
        </button>

        <span className="mx-1 h-5 w-px bg-white/10" />

        {authUser.isLoading ? (
          <span className="h-8 w-24 animate-pulse rounded-lg bg-white/10" />
        ) : authUser.isAuthenticated ? (
          <>
            <button
              type="button"
              onClick={() => setPublishModalOpen(true)}
              className="group inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg bg-tp-primary px-3 py-2 text-xs font-semibold text-tp-on-primary shadow-sm transition-all hover:bg-tp-primary-hover hover:shadow-md"
            >
              <FiUploadCloud className="h-4 w-4" />
              <span className="hidden md:inline">Publish to SPHERE</span>
              <span className="md:hidden">Publish</span>
              <FiArrowUpRight className="hidden h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 xl:block" />
            </button>
            <EditorAccountMenu />
          </>
        ) : (
          <button
            type="button"
            onClick={() => router.push('/authentication')}
            className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-white/75 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
          >
            Sign in
            <FiArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </header>

      <AnimatePresence>
        {publishModalOpen ? (
          <PublishPricingModal
            yaml={editorValue}
            onClose={() => setPublishModalOpen(false)}
            onPropose={({ target, base }) => {
              setPublishModalOpen(false);
              setProposal({ target, base, yaml: editorValue });
            }}
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {proposal ? <ProposeChangesModal {...proposal} onClose={() => setProposal(null)} /> : null}
      </AnimatePresence>

      <AnimatePresence>
        {showUnsavedConfirm && (
          <ConfirmModal
            message="You have unsaved changes in the visual editor. If you switch to code view without saving, your changes will be lost."
            onConfirm={handleConfirmSave}
            onCancel={handleConfirmDiscard}
            confirmLabel="Save changes"
            cancelLabel="Discard changes"
          />
        )}
      </AnimatePresence>
    </>
  );
}
