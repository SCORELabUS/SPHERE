let pending: Promise<{ token: string; tokenExpiration: string }> | undefined;
export function identitySession() {
  if (!pending)
    pending = fetch(import.meta.env.VITE_API_URL + '/auth/identity/session', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async response => {
        if (!response.ok) {
          const value = await response.json().catch(() => ({}));
          throw Object.assign(new Error(value?.error || 'Unable to renew your session.'), {
            status: response.status,
          });
        }
        return (await response.json()) as { token: string; tokenExpiration: string };
      })
      .finally(() => {
        pending = undefined;
      });
  return pending;
}

/** A fresh browser session may already exist even if its first request fails. */
export async function retryIdentitySignIn<T>(request: () => Promise<T>): Promise<T> {
  for (const delay of [250, 1000]) {
    try {
      return await request();
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      const temporary = status === undefined
        ? error instanceof TypeError
        : status === 408 || status === 429 || (status >= 500 && status < 600);
      if (!temporary) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return request();
}
export const jwtExpiration = (token: string) => {
  try {
    const value = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp;
    return typeof value === 'number' ? new Date(value * 1000) : null;
  } catch {
    return null;
  }
};

export function isIdentityToken(token: string) {
  try {
    return (
      typeof JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
        .identitySessionId === 'string'
    );
  } catch {
    return false;
  }
}
