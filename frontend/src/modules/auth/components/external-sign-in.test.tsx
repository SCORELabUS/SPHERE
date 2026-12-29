import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useAuthConfig } from '../contexts/authConfig';
import ExternalSignIn from './external-sign-in';

vi.mock('../contexts/authConfig', () => ({ useAuthConfig: vi.fn() }));

describe('External sign-in on registration and login', () => {
  it.each([[false, false], [true, false], [false, true], [true, true]])(
    'shows only enabled providers and their divider (Google %s, UVUS %s)',
    (google, us) => {
      vi.mocked(useAuthConfig).mockReturnValue({
        provider: 'local', identityAvailable: false, loginUrl: '', registerUrl: '',
        providers: { google, us },
      });
      const html = renderToStaticMarkup(<ExternalSignIn />);
      expect(html.includes('Continue with Google')).toBe(google);
      expect(html.includes('Continue with UVUS')).toBe(us);
      expect(html.includes('>or<')).toBe(google || us);
      if (!google && !us) expect(html).toBe('');
    },
  );
});
