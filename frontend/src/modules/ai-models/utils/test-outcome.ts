import type { ConnectionCheck, ModelTrial } from '../api/aiModelsApi';
import { reasoningName, type AiFeature, type Reasoning } from './ai-models';

export interface TestOutcome {
  tone: 'success' | 'warning' | 'error';
  text: string;
}

const time = (milliseconds: number) => (milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`);

/** What a test of a provider says. One that lists no models may still answer in a feature. */
export function connectionOutcome(check: ConnectionCheck): TestOutcome {
  if (!check.ok) return { tone: check.reason === 'no_model_list' ? 'warning' : 'error', text: check.message };
  const count = check.models.length;
  return { tone: 'success', text: `It answered in ${time(check.latencyMs)}, with ${count} model${count === 1 ? '' : 's'} to choose from.` };
}

/** What a test of a model says for the feature that would use it: what would not work comes first. */
export function trialOutcome(trial: ModelTrial, feature: Pick<AiFeature, 'name'>, reasoning: Reasoning): TestOutcome {
  if (!trial.ok) return { tone: 'error', text: trial.message };
  const problems = [
    trial.tools === false && `It did not call the tool SPHERE tried, so ${feature.name} may not work with it.`,
    trial.json === false && `It did not answer in JSON when asked to, so ${feature.name} may not understand its answers.`,
    trial.reasoning === 'refused' &&
      `It does not take the reasoning “${reasoningName(reasoning)}”: it will answer with its own default.`,
    trial.reasoning === 'without_tools' &&
      `It only calls tools with its reasoning off: ${feature.name} uses “${reasoningName(reasoning)}” for the rest.`,
  ].filter(Boolean);
  const answered = `It answered in ${time(trial.latencyMs)}.`;
  return problems.length
    ? { tone: 'warning', text: [answered, ...problems].join(' ') }
    : { tone: 'success', text: `${answered} It does what ${feature.name} needs.` };
}
