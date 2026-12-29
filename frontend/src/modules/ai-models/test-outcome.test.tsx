import { describe, expect, it } from 'vitest';
import { connectionOutcome, trialOutcome } from './utils/test-outcome';

const ORBIT = { name: 'ORBIT' };

describe('what a test says', () => {
  it('tells what a provider offers, and that one without a list may still work', () => {
    expect(connectionOutcome({ ok: true, latencyMs: 85, models: [{ id: 'a' }] })).toEqual({
      tone: 'success',
      text: 'It answered in 85 ms, with 1 model to choose from.',
    });
    expect(connectionOutcome({ ok: false, reason: 'unauthorized', message: 'No.' })).toEqual({ tone: 'error', text: 'No.' });
    expect(connectionOutcome({ ok: false, reason: 'no_model_list', message: 'No list.' }).tone).toBe('warning');
  });

  it('tells whether a model does what the feature needs', () => {
    expect(trialOutcome({ ok: true, latencyMs: 1240, tools: true, json: true }, ORBIT, 'default')).toEqual({
      tone: 'success',
      text: 'It answered in 1.2 s. It does what ORBIT needs.',
    });
    // Not known is not a problem.
    expect(trialOutcome({ ok: true, latencyMs: 1, tools: null, json: null, reasoning: 'used' }, ORBIT, 'high').tone).toBe('success');
    expect(trialOutcome({ ok: true, latencyMs: 1, tools: false, json: true }, ORBIT, 'default').text).toContain('did not call the tool');
    expect(trialOutcome({ ok: true, latencyMs: 1, json: false }, { name: 'A-MINT' }, 'default').text).toContain('A-MINT may not understand');
    expect(trialOutcome({ ok: false, reason: 'no_credit', message: 'No credit.' }, ORBIT, 'default')).toEqual({ tone: 'error', text: 'No credit.' });
  });

  it('tells when the reasoning picked is not what it will use', () => {
    const refused = trialOutcome({ ok: true, latencyMs: 1, tools: true, json: true, reasoning: 'refused' }, ORBIT, 'max');
    expect(refused).toMatchObject({ tone: 'warning', text: expect.stringContaining('does not take the reasoning “Maximum”') });
    expect(trialOutcome({ ok: true, latencyMs: 1, tools: true, reasoning: 'without_tools' }, ORBIT, 'high').text).toContain(
      'only calls tools with its reasoning off'
    );
  });
});
