import { release, type Release } from '../../main/services/artifacts/model';
import { assignments, definitions, selectedBadges } from '../../main/services/artifacts/badges';
import { describe, expect, it } from 'vitest';
import { markdown } from '../../main/services/artifacts/formats';
import { canMaintain, canSeeProposal } from '../../main/services/artifacts/rules';

describe('Versioned agreements', () => {
  it('orders historical releases by date and keeps receipt time server-owned', () => {
    const term = { kind: 'consumption-term' as const, versions: [] as Release[] };
    const publish = (version: string, createdAt?: string) =>
      release(
        term,
        { action: 'publish', version, createdAt, addedAt: 'fake', content: '# Text' },
        'owner'
      );
    const latest = publish('2');
    const old = publish('1', '2020-02-29T10:15:00.000Z');
    expect(term.versions).toEqual([latest, old]);
    expect(old.addedAt).toBeInstanceOf(Date);
    expect(old.createdAt.toISOString()).toBe('2020-02-29T10:15:00.000Z');
    for (const date of ['2021-02-29T10:15:00Z', '9999-12-31T09:45:00Z', 'invalid', ''])
      expect(() => publish('3', date)).toThrow(/release date/);
    expect(() => publish('2')).toThrow(/already exists/);
    expect(term.versions).toHaveLength(2);
  });
  it('shares edits by ID and never reassigns a deleted label', () => {
    const original = definitions([{ name: 'Individual', color: '#abc123' }], []);
    const ids = assignments({ badges: ['individual'] }, original);
    const edited = definitions([{ id: ids[0], name: 'Personal', color: '#111111' }], original);
    expect(selectedBadges(ids, edited)).toEqual(edited);
    expect(
      selectedBadges(ids, definitions([{ name: 'Individual', color: '#abc123' }], []))
    ).toEqual([]);
    expect(() => assignments({ badgeIds: ids }, [])).toThrow();
    expect(() => assignments({ badgeColors: ['#ffffff'] }, original)).toThrow();
    expect(() =>
      definitions([...original, { name: ' individual ', color: '#abc123' }], original)
    ).toThrow();
    expect(() => definitions([{ name: 'Test', color: 'red' }], [])).toThrow();
  });
  it('merges independent edits without losing whitespace', () => {
    const base = 'a\nb\nc\n';
    expect(markdown.merge('first\nb\nc\n', base, 'a\nb\nlast\n')).toEqual({
      conflict: false,
      content: 'first\nb\nlast\n',
    });
  });
  it('reports a conflict for competing edits', () => {
    const result = markdown.merge('Current', 'Old', 'Proposed');
    expect(result.conflict).toBe(true);
    expect(result.content).toContain('Current');
    expect(result.content).toContain('Proposed');
  });
  it('protects private merge targets and proposal visibility', async () => {
    expect(await canMaintain(true, false, () => true)).toBe(false);
    expect(canSeeProposal('a', 'b', true, false)).toBe(false);
    expect(canSeeProposal('a', 'a', false, false)).toBe(false);
    expect(canSeeProposal('a', 'b', true, true)).toBe(true);
  });
});
