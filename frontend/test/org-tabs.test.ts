import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  availableSections,
  availableTabs,
  resolveSection,
  sectionQuery,
  sectionsOf,
  tabOf,
  withSection,
  type SectionAccess,
} from '../src/modules/organization/pages/organization-detail/tabs.ts';

const owner: SectionAccess = { isPublicView: false, canManage: true, showServices: true, servicesPublic: false };
const member: SectionAccess = { ...owner, canManage: false };
const visitor: SectionAccess = { ...member, isPublicView: true };

test('an owner with beta features gets every section in six tabs', () => {
  const sections = availableSections(owner);
  assert.deepEqual(availableTabs(sections), ['overview', 'people', 'pricings', 'services', 'hierarchy', 'settings']);
  assert.deepEqual(sectionsOf('people', sections), ['members', 'invitations', 'permissions']);
  assert.deepEqual(sectionsOf('pricings', sections), ['pricings', 'collections']);
});

test('a member keeps Invitations and gets neither Permissions nor Settings', () => {
  const sections = availableSections(member);
  assert.deepEqual(availableTabs(sections), ['overview', 'people', 'pricings', 'services', 'hierarchy']);
  assert.deepEqual(sectionsOf('people', sections), ['members', 'invitations']);
});

test('a visitor gets Members alone, and Services only when the organization shows them', () => {
  const sections = availableSections(visitor);
  assert.deepEqual(availableTabs(sections), ['overview', 'people', 'pricings', 'hierarchy']);
  assert.deepEqual(sectionsOf('people', sections), ['members']);
  assert.ok(availableSections({ ...visitor, servicesPublic: true }).includes('services'));
  assert.ok(!availableSections({ ...owner, showServices: false }).includes('services'));
});

test('every old tab name reaches its section, in the tab that now holds it', () => {
  const sections = availableSections(owner);
  const cases: [string, string, string][] = [
    ['overview', 'overview', 'overview'],
    ['members', 'members', 'people'],
    ['invitations', 'invitations', 'people'],
    ['permissions', 'permissions', 'people'],
    ['pricings', 'pricings', 'pricings'],
    ['collections', 'collections', 'pricings'],
    ['services', 'services', 'services'],
    ['children', 'hierarchy', 'hierarchy'],
    ['hierarchy', 'hierarchy', 'hierarchy'],
    ['settings', 'settings', 'settings'],
  ];
  for (const [value, section, tab] of cases) {
    const resolved = resolveSection(value, sections);
    assert.equal(resolved, section, value);
    assert.equal(tabOf(resolved), tab, value);
  }
});

test('a tab name opens its first section, and case or spaces do not matter', () => {
  const sections = availableSections(owner);
  assert.equal(resolveSection('people', sections), 'members');
  assert.equal(resolveSection(' Invitations ', sections), 'invitations');
});

test('a section the viewer does not get falls back within its tab, then to the overview', () => {
  assert.equal(resolveSection('permissions', availableSections(member)), 'members');
  assert.equal(resolveSection('invitations', availableSections(visitor)), 'members');
  assert.equal(resolveSection('settings', availableSections(member)), 'overview');
  assert.equal(resolveSection('services', availableSections({ ...owner, showServices: false })), 'overview');
  assert.equal(resolveSection('nothing', availableSections(owner)), 'overview');
  assert.equal(resolveSection(null, availableSections(owner)), 'overview');
  assert.equal(resolveSection('', availableSections(owner)), 'overview');
});

test('the URL names the section and keeps the other parameters; the overview needs none', () => {
  const params = new URLSearchParams('view=member&as=zed');
  assert.equal(withSection(params, 'collections').toString(), 'view=member&as=zed&tab=collections');
  assert.equal(withSection(new URLSearchParams('tab=members&view=visitor'), 'overview').toString(), 'view=visitor');
  // The parameters given are left as they were.
  assert.equal(params.toString(), 'view=member&as=zed');
  assert.equal(sectionQuery('hierarchy'), '?tab=hierarchy');
  assert.equal(sectionQuery('overview'), '');
});
