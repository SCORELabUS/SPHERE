import { describe, expect, it } from 'vitest';
import type { OrbitOperation, OrbitPlan } from '../types/orbit';
import { buildPlanTree } from './plan-tree';

const plan = (...operations: OrbitOperation[]) =>
  ({
    steps: operations.map((operation, index) => ({ id: String(index), operation, status: 'PENDING', description: '' })),
  }) as unknown as OrbitPlan;

describe('the AI models of a plan', () => {
  const beta = { providerId: 'b', provider: 'Beta', model: 'beta-thinking', reasoning: 'high' as const };

  it('shows them under the user’s account, with what each feature used before', () => {
    const [account, ...rest] = buildPlanTree(
      plan(
        { type: 'set_ai_model', feature: { id: 'sphere/a-mint', label: 'A-MINT' }, from: null, to: beta },
        { type: 'set_ai_model', feature: { id: 'sphere/orbit', label: 'ORBIT' }, from: { ...beta, reasoning: 'default' }, to: null }
      )
    );
    expect(rest).toEqual([]);
    expect(account.label).toBe('Your account');
    expect(account.changes.map(change => change.text)).toEqual([
      'A-MINT uses Beta · beta-thinking, reasoning: high (was SPHERE’s model)',
      'ORBIT uses SPHERE’s model (was Beta · beta-thinking)',
    ]);
  });
});
