import { MemoryRouter } from 'react-router-dom';
import { act, create } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import GithubExample from './github-example';
import { matchGithub, initialFilters, type Filters } from '../github-pricing';
import { mainNavigation } from '../../../layouts/navigation';
import ProductTour from './platform-surface-section';

describe('Landing page examples', () => {
  it('matches the SPECTRA 2025 configuration space and per-plan restrictions', () => {
    const any: Filters = { ...initialFilters, minutes: 2000, support: false, copilot: 'Any' };
    expect(matchGithub(any)).toMatchObject({ count: 1896, perSeat: 0 });
    expect(matchGithub({ ...any, support: true })).toMatchObject({ count: 1824, perSeat: 4 });
    expect(matchGithub({ ...any, minutes: 3000 })).toMatchObject({ count: 1824, perSeat: 4 });
    expect(matchGithub({ ...any, minutes: 50000 })).toMatchObject({ count: 1728, perSeat: 21 });
    expect(matchGithub({ ...any, sso: true })).toMatchObject({ count: 1728, perSeat: 21 });
    expect(matchGithub({ ...any, security: true })).toMatchObject({ count: 864, perSeat: 70 });
    expect(matchGithub({ ...any, copilot: 'Business' })).toMatchObject({ count: 408, perSeat: 23 });
    expect(matchGithub({ ...any, copilot: 'Enterprise' })).toMatchObject({
      count: 192,
      perSeat: 60,
      needsQuote: true,
    });
  });

  it('updates prices as seats and features change and resets the scenario', () => {
    const { root } = create(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <GithubExample />
      </MemoryRouter>
    );
    const price = () =>
      root.findByProps({ role: 'status' }).findAllByType('strong')[1].children.join('');
    expect(price()).toBe('$70');
    act(() => root.findByProps({ 'aria-label': 'Add one seat' }).props.onClick());
    expect(price()).toBe('$84');
    act(() => root.findAllByType('input')[2].props.onChange({ currentTarget: { checked: true } }));
    expect(price()).toBe('$480');
    act(() => root.findAllByType('button')[0].props.onClick());
    expect(price()).toBe('$70');
  });

  it('keeps the public navigation in account order without exposing account or beta actions', () => {
    const guest = mainNavigation(false, true);
    const signedIn = mainNavigation(true, false);
    expect(guest.map(item => item.label)).toEqual(signedIn.map(item => item.label));
    const urls = (items: typeof guest) =>
      items.flatMap(item =>
        'children' in item ? item.children.map(child => child.to) : [item.to]
      );
    expect(urls(guest)).toEqual(urls(signedIn).filter(to => to !== '/orbit'));
    expect(urls(guest)).not.toContain('/consumption-terms');
    expect(urls(mainNavigation(true, true))).toContain('/consumption-terms');
  });

  it('keeps the expanded description, preview and full-size image in sync', () => {
    const { root } = create(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ProductTour />
      </MemoryRouter>
    );
    const choices = root.findByProps({ role: 'group' }).findAllByType('button');
    for (const [i, name] of ['pricing', 'versions', 'analytics'].entries()) {
      act(() => choices[i].props.onClick());
      expect(choices.filter(choice => choice.props['aria-expanded'])).toEqual([choices[i]]);
      expect(root.findByProps({ id: choices[i].props['aria-controls'] }).props.hidden).toBe(false);
      for (const image of root.findAllByType('img')) {
        expect(image.props.src).toBe('/assets/landing/readme-' + name + '.webp');
      }
    }
  });
});
