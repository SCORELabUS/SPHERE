// Public TALOS / SPECTRA v1.4.0 snapshots. Keep the case study stable on self-hosted instances.
export const githubSource = 'https://sphere.score.us.es/p/6b1ff8a05696e2331fdbfa6e?version=2025';
export const history = [
  { year: 2019, count: 11 },
  { year: 2020, count: 14 },
  { year: 2021, count: 216 },
  { year: 2022, count: 216 },
  { year: 2023, count: 1272 },
  { year: 2024, count: 1272 },
  { year: 2025, count: 1896 },
];
export const total = history[history.length - 1].count;

export const copilot = { Any: 0, Free: 0, Pro: 10, Business: 19, Enterprise: 39 };
export const requirements = {
  support: 'Standard support',
  sso: 'Single sign-on',
  security: 'Advanced Security',
};
export type Filters = Record<keyof typeof requirements, boolean> & {
  minutes: number;
  copilot: keyof typeof copilot;
};

export const initialFilters: Filters = {
  support: true,
  sso: false,
  security: false,
  minutes: 2000,
  copilot: 'Pro',
};

// March 2025. Count add-on combinations, not quantities of metered usage.
// Each plan has 6 Codespaces CPU options (including none), optional storage and a Git LFS pack.
const baseVariants = 6 * 2 * 2;
const plans = [
  { name: 'Free', price: 0, minutes: 2000, copilot: ['Free', 'Pro'] },
  { name: 'Team', price: 4, minutes: 3000, copilot: ['Free', 'Pro', 'Business'] },
  {
    name: 'Enterprise',
    price: 21,
    minutes: 50000,
    copilot: ['Free', 'Pro', 'Business', 'Enterprise'],
  },
];

export function matchGithub(filters: Filters) {
  const eligible = plans.filter(
    plan =>
      plan.minutes >= filters.minutes &&
      (!filters.support || plan.name !== 'Free') &&
      (!(filters.sso || filters.security) || plan.name === 'Enterprise') &&
      (filters.copilot === 'Any' || plan.copilot.includes(filters.copilot))
  );

  const count = eligible.reduce((sum, plan) => {
    const enterprise = plan.name === 'Enterprise';
    // An unrestricted Copilot choice includes no Copilot. Enterprise requires Enterprise Cloud.
    const options = filters.copilot === 'Any' ? ['None', ...plan.copilot] : [filters.copilot];
    const variants = options.reduce((n, option) => {
      if (!enterprise) return n + baseVariants;
      const cloud = option === 'Enterprise' ? 1 : 2;
      const security = filters.security ? 1 : 2;
      return n + baseVariants * cloud * security * 2 * 2; // Premium Support and Enterprise Server
    }, 0);
    return sum + variants;
  }, 0);

  // All selectable requirements are supported on Enterprise. Plans are in ascending price order.
  const plan = eligible[0];
  const assistant = copilot[filters.copilot];
  const security = filters.security ? 49 : 0;
  return {
    count,
    plan,
    assistant,
    security,
    perSeat: plan.price + assistant + security,
    needsQuote: filters.copilot === 'Enterprise',
  };
}
