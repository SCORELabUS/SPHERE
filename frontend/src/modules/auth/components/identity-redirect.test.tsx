import { useState, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthConfigProvider } from '../contexts/authConfig';
import { AuthContext } from '../contexts/authContext';
import type { AuthUserContext } from '../hooks/useAuth';
import { IdentityCallback } from './identity-redirect';

function AuthState({ children }: { children: ReactNode }) {
  const [authUser, setAuthUser] = useState<AuthUserContext>({
    isAuthenticated: false, user: null, token: null, tokenExpiration: null, isLoading: true,
  });
  return <AuthContext.Provider value={{ authUser, setAuthUser }}>{children}</AuthContext.Provider>;
}

function Destination() {
  const { pathname, search } = useLocation();
  return <p>{pathname + search}</p>;
}

function storage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
}

describe('SCORETech Identity callback', () => {
  const session = vi.fn();
  const profile = vi.fn();
  let view: ReactTestRenderer;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_SECRET_KEY', 'test-key');
    vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('localStorage', storage());
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      location: { pathname: '/sso/identity/callback' },
      setInterval,
      clearInterval,
    }));
    vi.stubGlobal('document', new EventTarget());
    session.mockReset().mockImplementation(async () => Response.json({
      token: 'identity-token', tokenExpiration: '2027-01-01T00:00:00Z',
    }));
    profile.mockReset().mockImplementation(async () => Response.json({ id: 'user-1', username: 'test-user' }));
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      if (url.endsWith('/auth/config')) return Response.json({ provider: 'scoretech' });
      if (url.endsWith('/auth/identity/session')) return session(options);
      if (url.endsWith('/users/me')) return profile(options);
      if (url.endsWith('/users/me/settings')) return Response.json({});
      throw new Error('Unexpected request: ' + url);
    });
  });

  afterEach(() => {
    act(() => view?.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function openCallback() {
    await act(async () => {
      view = create(
        <MemoryRouter initialEntries={['/sso/identity/callback?returnTo=%2Fme%2Fsettings']}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AuthConfigProvider>
            <AuthState>
              <Routes>
                <Route path="/sso/identity/callback" element={<IdentityCallback />} />
                <Route path="*" element={<Destination />} />
              </Routes>
            </AuthState>
          </AuthConfigProvider>
        </MemoryRouter>
      );
    });
  }

  it('recovers from a gateway error during the first session request without reloading', async () => {
    session.mockImplementationOnce(async () => new Response('<h1>Unavailable</h1>', { status: 503 }));
    await openCallback();
    expect(view.root.findByType('p').children).toEqual(['Signing you in…']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(session).toHaveBeenCalledTimes(2);
    expect(profile).toHaveBeenCalledTimes(1);
    expect(view.root.findByType('p').children).toEqual(['/me/settings']);
  });

  it('retries a temporary profile failure with the token it already received', async () => {
    profile.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    await openCallback();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(session).toHaveBeenCalledTimes(1);
    expect(profile).toHaveBeenCalledTimes(2);
    expect(profile.mock.calls[1][0].headers.Authorization).toBe('Bearer identity-token');
    expect(view.root.findByType('p').children).toEqual(['/me/settings']);
  });

  it('rejects an invalid Identity session immediately', async () => {
    session.mockImplementationOnce(async () => Response.json({ error: 'Session ended' }, { status: 401 }));
    await openCallback();

    expect(session).toHaveBeenCalledTimes(1);
    expect(profile).not.toHaveBeenCalled();
    expect(view.root.findByType('p').children).toEqual(['/authentication?identity_error=signin_failed']);
  });

  it('stops retrying when Identity remains unavailable', async () => {
    session.mockImplementation(async () => new Response('Unavailable', { status: 503 }));
    await openCallback();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1250);
    });
    expect(session).toHaveBeenCalledTimes(3);
    expect(view.root.findByType('p').children).toEqual(['/authentication?identity_error=signin_failed']);
  });
});
