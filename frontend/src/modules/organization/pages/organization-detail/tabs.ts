/**
 * The organization page's tabs and the sections they group: People holds
 * Members, Invitations and Permissions, and Pricings holds Pricings and
 * Collections. The URL names the section (`?tab=invitations`), with the names
 * the tabs had before they were grouped, so a reload, Back or an old link lands
 * on the same section.
 */
export type OrgTab = 'overview' | 'people' | 'pricings' | 'services' | 'hierarchy' | 'settings';

export type OrgSection =
  | 'overview'
  | 'members'
  | 'invitations'
  | 'permissions'
  | 'pricings'
  | 'consumption-terms'
  | 'collections'
  | 'services'
  | 'hierarchy'
  | 'settings';

export const TAB_PARAM = 'tab';

/** Each tab's sections, in the order its section tabs show them. */
export const TAB_SECTIONS: Record<OrgTab, readonly OrgSection[]> = {
  overview: ['overview'],
  people: ['members', 'invitations', 'permissions'],
  pricings: ['pricings', 'consumption-terms', 'collections'],
  services: ['services'],
  hierarchy: ['hierarchy'],
  settings: ['settings'],
};

export const TAB_ORDER: readonly OrgTab[] = ['overview', 'people', 'pricings', 'services', 'hierarchy', 'settings'];

const SECTIONS = new Set<string>(Object.values(TAB_SECTIONS).flat());
/** Names a section had before, still taken from the URL. */
const SECTION_ALIASES: Record<string, OrgSection> = { children: 'hierarchy' };

export function tabOf(section: OrgSection): OrgTab {
  return TAB_ORDER.find(tab => TAB_SECTIONS[tab].includes(section)) ?? 'overview';
}

export interface SectionAccess {
  /** The page shows what people outside the organization see. */
  isPublicView: boolean;
  /** The viewer is an OWNER or ADMIN looking at their own view. */
  canManage: boolean;
  /** The `organization-services` beta feature is on. */
  showServices: boolean;
  showTerms?: boolean;
  /** The organization shows its services to people outside it. */
  servicesPublic: boolean;
}

/**
 * The sections the viewer gets. Invitations is for everyone in the organization
 * (empty for members); Permissions and Settings only for an owner or admin
 * looking at their own view.
 */
export function availableSections(access: SectionAccess): OrgSection[] {
  const sections: OrgSection[] = ['overview', 'members'];
  if (!access.isPublicView) sections.push('invitations');
  if (access.canManage) sections.push('permissions');
  sections.push('pricings');
  if(access.showTerms)sections.push('consumption-terms');
  sections.push('collections');
  if (access.showServices && (!access.isPublicView || access.servicesPublic)) sections.push('services');
  sections.push('hierarchy');
  if (access.canManage) sections.push('settings');
  return sections;
}

/** The tab's sections the viewer gets, in order. */
export function sectionsOf(tab: OrgTab, available: readonly OrgSection[]): OrgSection[] {
  return TAB_SECTIONS[tab].filter(section => available.includes(section));
}

/** The tabs with at least one section the viewer gets, in order. */
export function availableTabs(available: readonly OrgSection[]): OrgTab[] {
  return TAB_ORDER.filter(tab => sectionsOf(tab, available).length > 0);
}

/**
 * The section `?tab=` asks for, among those the viewer gets. It may name a
 * section, an old name of one or a whole tab (its first section). A section the
 * viewer does not get falls back to the first one of its tab they do (a member
 * asking for Permissions sees Members), and anything else to the overview.
 */
export function resolveSection(value: string | null, available: readonly OrgSection[]): OrgSection {
  const name = value?.trim().toLowerCase() ?? '';
  const section = SECTION_ALIASES[name] ?? name;
  if (SECTIONS.has(section)) {
    if (available.includes(section as OrgSection)) return section as OrgSection;
    return sectionsOf(tabOf(section as OrgSection), available)[0] ?? 'overview';
  }
  if ((TAB_ORDER as readonly string[]).includes(name)) {
    return sectionsOf(name as OrgTab, available)[0] ?? 'overview';
  }
  return 'overview';
}

/** The same search parameters showing `section`; the overview needs none. The others are kept. */
export function withSection(params: URLSearchParams, section: OrgSection): URLSearchParams {
  const next = new URLSearchParams(params);
  if (section === 'overview') next.delete(TAB_PARAM);
  else next.set(TAB_PARAM, section);
  return next;
}

/** The query that opens `section` on a page of its own (another organization's). */
export function sectionQuery(section: OrgSection): string {
  const query = withSection(new URLSearchParams(), section).toString();
  return query ? `?${query}` : '';
}
