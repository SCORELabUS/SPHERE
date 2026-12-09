import OrbitLogo from '../../../orbit/components/orbit-logo';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';

/** Opens and closes ORBIT beside the editor; only shown to who may use it there. */
export default function EditorOrbitButton() {
  const orbit = useEditorOrbit();
  if (!orbit.enabled) return null;

  return (
    <button
      type="button"
      onClick={() => orbit.setOpen(!orbit.open)}
      aria-pressed={orbit.open}
      aria-label="ORBIT"
      title={orbit.open ? 'Close ORBIT' : 'Ask ORBIT about this pricing'}
      className={`relative inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors hover:bg-white/10 hover:text-white 2xl:px-3 ${
        orbit.open ? 'bg-white/10 text-white' : 'text-white/60'
      }`}
    >
      <OrbitLogo busy={orbit.sending} className="h-4 w-4" />
      <span className="hidden 2xl:inline">ORBIT</span>
      {orbit.pending && !orbit.reviewOpen ? (
        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-tp-primary" aria-label="A proposal waits for your review" />
      ) : null}
    </button>
  );
}
