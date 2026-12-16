import type { ReactNode } from 'react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useBetaFeature } from '../../../beta/hooks/useBetaFeatures';
import { EditorOrbitContext } from '../../contexts/editorOrbitContext';
import { useEditorOrbitState } from '../../hooks/useEditorOrbit';

/**
 * ORBIT's state in the editor (beta feature `orbit-editor`; Suggest a pricing is
 * `orbit-pricing-suggestions`), shared by the header
 * button, the panel and the review of a proposal. It needs a SPHERE session: the
 * endpoint takes no API keys.
 */
export default function EditorOrbitProvider({ children }: { children: ReactNode }) {
  const { authUser } = useAuth();
  const beta = useBetaFeature('orbit-editor');
  const suggestions = useBetaFeature('orbit-pricing-suggestions');
  const value = useEditorOrbitState(authUser.isAuthenticated === true && beta, suggestions);
  return <EditorOrbitContext.Provider value={value}>{children}</EditorOrbitContext.Provider>;
}
