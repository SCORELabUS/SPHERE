import { OrgRole } from '../../api/organizationsApi';
import type { OrgSection, OrgTab } from './tabs';
import { IconType } from 'react-icons';
import { FaFileInvoiceDollar } from 'react-icons/fa';

export const ROLE_LABELS: Record<OrgRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
};

export const ROLE_COLORS: Record<OrgRole, string> = {
  OWNER: 'bg-tp-primary/10 text-tp-primary',
  ADMIN: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  MEMBER: 'bg-tp-surface text-tp-steel',
};

/** `beta` marks the tabs that only exist with beta features on. */
export const TAB_META: Record<OrgTab, { label: string; icon: string; iconComponent?: IconType; beta?: boolean }> = {
  overview: { label: 'Overview', icon: 'mdi:view-dashboard-outline' },
  people: { label: 'People', icon: 'mdi:account-group-outline' },
  pricings: { label: 'Pricings', icon: 'mdi:tag-outline', iconComponent: FaFileInvoiceDollar },
  services: { label: 'Services', icon: 'mdi:widgets-outline', beta: true },
  hierarchy: { label: 'Hierarchy', icon: 'mdi:graph-outline' },
  settings: { label: 'Settings', icon: 'mdi:cog-outline' },
};

/** How the section tabs of People and Pricings name their sections. */
export const SECTION_LABELS: Record<OrgSection, string> = {
  overview: 'Overview',
  members: 'Members',
  invitations: 'Invitations',
  permissions: 'Permissions',
  pricings: 'Pricings',
  'consumption-terms':'Consumption Terms',
  collections: 'Collections',
  services: 'Services',
  hierarchy: 'Hierarchy',
  settings: 'Settings',
};
