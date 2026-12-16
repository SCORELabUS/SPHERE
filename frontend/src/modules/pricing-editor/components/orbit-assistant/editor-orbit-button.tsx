import OrbitBubble from '../../../orbit/components/orbit-bubble';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';

/**
 * Opens ORBIT beside the editor: the round button the rest of SPHERE has in its
 * corner. It steps aside while the panel is open (the panel closes itself), so it
 * never covers the panel or its message box. Only shown to who may use ORBIT here.
 */
export default function EditorOrbitButton() {
  const orbit = useEditorOrbit();
  if (!orbit.enabled || orbit.open) return null;

  // A proposal waits for Accept or Reject in the diff, which stays over the editor while the panel is closed.
  const waiting = orbit.pending !== null;
  return (
    <div className="fixed bottom-6 right-6 z-30">
      <OrbitBubble
        open={false}
        busy={orbit.sending}
        dot={waiting}
        onClick={() => orbit.setOpen(true)}
        aria-expanded={false}
        aria-label={waiting ? 'Open ORBIT: a proposal waits for your review' : 'Open ORBIT'}
        title="Ask ORBIT about this pricing"
      />
    </div>
  );
}

/**
 * Blank space at the end of what scrolls under the button (the pricing preview,
 * the visual editor), so its last lines can be scrolled clear of it.
 */
export function OrbitButtonSpace() {
  const orbit = useEditorOrbit();
  if (!orbit.enabled) return null;
  return <div aria-hidden="true" data-orbit-button-space className="h-24 shrink-0" />;
}
