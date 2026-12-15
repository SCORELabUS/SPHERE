import { useMemo } from 'react';
import { type NavigateOptions, To, useNavigate } from 'react-router-dom';


export function useRouter() {
  const navigate = useNavigate();

  const router = useMemo(
    () => ({
      back: () => navigate(-1),
      forward: () => navigate(1),
      reload: () => window.location.reload(),
      push: (href: To, options?: NavigateOptions) => navigate(href, options),
      replace: (href: To) => navigate(href, { replace: true }),
    }),
    [navigate]
  );

  return router;
}