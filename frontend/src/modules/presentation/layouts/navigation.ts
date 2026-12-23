type Destination = { label: string; to: string };
export type NavigationItem = Destination | { label: string; children: Destination[] };

export function mainNavigation(signedIn: boolean, terms: boolean): NavigationItem[] {
  return [
    {
      label: 'Explore',
      children: [
        { label: 'Organizations', to: '/organizations' },
        { label: 'Pricings', to: '/pricings' },
        ...(signedIn && terms ? [{ label: 'Consumption Terms', to: '/consumption-terms' }] : []),
        { label: 'Collections', to: '/collections' },
      ],
    },
    {
      label: 'Tools',
      children: [
        { label: 'Pricing2Yaml Editor', to: '/editor' },
        { label: 'HARVEY', to: '/harvey' },
        ...(signedIn ? [{ label: 'ORBIT', to: '/orbit' }] : []),
      ],
    },
    { label: 'Pricing', to: '/pricing' },
    { label: 'Team', to: '/team' },
    { label: 'Research', to: '/research' },
    { label: 'Changelog', to: '/changelog' },
  ];
}
