import { MemoryRouter } from 'react-router-dom';
import { create } from 'react-test-renderer';
import { describe, it, expect, vi } from 'vitest';
import AppHeader from './app-header';
import MobileNav from './mobile-nav';
import UserMenu from './user-menu';
import NotificationBell from '../../../notification/components/notification-bell';
import CommandPalette from '../../../core/components/command-palette';

const user = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: user }) }));
vi.mock('./user-menu', () => ({ default: () => null }));
vi.mock('../../../notification/components/notification-bell', () => ({ default: () => null }));
vi.mock('../../../core/components/command-palette', () => ({ default: () => null }));

describe('Shared header', () => {
  it.each([false, true])(
    'preserves navigation order and shows the right actions for signedIn=%s',
    signedIn => {
      user.isAuthenticated = signedIn;
      const view = create(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AppHeader />
        </MemoryRouter>
      );
      const { root } = view;
      const expected = ['Explore', 'Tools', 'Pricing', 'Team', 'Research', 'Changelog'];
      const nav = root.findByType('nav');
      const destinations = nav.findAll(node => node.type === 'a' || node.type === 'button');
      expect(destinations.map(node => node.children[0])).toEqual(expected);
      expect(
        root.findByType(MobileNav).props.items.map((item: { label: string }) => item.label)
      ).toEqual(expected);
      const links = root.findAllByType('a').map(link => link.props.href);
      expect(links.includes('/authentication')).toBe(!signedIn);
      expect(links.includes('/authentication?view=register')).toBe(!signedIn);
      for (const component of [UserMenu, NotificationBell, CommandPalette]) {
        expect(root.findAllByType(component)).toHaveLength(signedIn ? 1 : 0);
      }
      view.unmount();
    }
  );
});
