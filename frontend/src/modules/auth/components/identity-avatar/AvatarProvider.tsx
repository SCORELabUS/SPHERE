import { useEffect, useState, type ReactNode } from 'react';
import { AvatarContext, type Design } from './AvatarContext';

type Profile = { account: string; avatar: Design | null };

// One request per signed-in browser view, regardless of how many menus are mounted.
export function AvatarProvider({ account, endpoint, children }: {
  account?: string; endpoint: string; children: ReactNode;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    setProfile(null);
    if (!account) return;
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch(endpoint, {
          credentials: 'include', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (response.status >= 500) return;
        const data: Profile | null = response.status === 200 ? await response.json() : null;
        if (!controller.signal.aborted) setProfile(data?.account === account ? data : null);
      } catch {
        // A transient failure must not break sign-in or overwrite the local profile.
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 60000);
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [account, endpoint]);
  return <AvatarContext.Provider value={profile && profile.account === account ? profile.avatar : null}>
    {children}
  </AvatarContext.Provider>;
}
