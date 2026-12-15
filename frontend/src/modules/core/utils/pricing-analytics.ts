/**
 * Whether a pricing version has analytics to show. A version can lack them, or
 * have them empty ({}), when computing them failed: it is still a usable pricing.
 */
export function hasAnalytics<T extends object>(analytics: T | null | undefined): analytics is T {
  return (
    !!analytics &&
    Object.values(analytics).some(value => typeof value === 'number' && Number.isFinite(value))
  );
}

export function formatAnalyticsPrice(value: number | undefined, currency?: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(undefined, currency && /^[A-Za-z]{3}$/.test(currency)
    ? { style: 'currency', currency }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}
