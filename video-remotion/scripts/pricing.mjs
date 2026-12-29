import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import assert from 'node:assert/strict';

// Flatten only the parts of the actual tutorial pricing needed on camera.
const source = parse(readFileSync('src/TomatoMeter.yml', 'utf8'));
const keys = ['dailySummary', 'darkMode', 'advancedAnalytics', 'customPomodoroDuration'];
const plans = Object.entries(source.plans).map(([name, plan]) => ({
  name: name[0].toUpperCase() + name.slice(1),
  price: plan.price,
  limit: plan.usageLimits?.maxPomodoroTimers?.value ?? source.usageLimits.maxPomodoroTimers.defaultValue,
  ...Object.fromEntries(
    keys.map((key) => [key, plan.features?.[key]?.value ?? source.features[key].defaultValue]),
  ),
}));
assert.deepEqual(
  plans.map((p) => p.limit),
  [3, 10, 15],
);
assert.deepEqual(
  plans.map((p) => p.dailySummary),
  [false, true, true],
);
assert.deepEqual(
  plans.map((p) => p.darkMode),
  [false, true, true],
);
assert.deepEqual(
  plans.map((p) => p.advancedAnalytics),
  [false, false, true],
);
assert.deepEqual(
  plans.map((p) => p.customPomodoroDuration),
  [false, false, true],
);
const tutorial = {
  version: source.version,
  plans,
  nextVersion: '1.1.0',
  updatedBasic: { ...plans[0], limit: 5, dailySummary: true },
};
writeFileSync('src/pricing.json', JSON.stringify(tutorial, null, 2) + '\n');
