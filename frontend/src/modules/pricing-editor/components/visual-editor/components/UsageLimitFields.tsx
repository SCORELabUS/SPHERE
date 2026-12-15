import { useId, useState } from 'react';
import { FaChevronDown } from 'react-icons/fa6';
import type { DraftUsageLimit } from '../../../services/pricing2yaml';
import { PERIOD_UNITS } from '../../../services/pricing2yaml/linter/rules/constants';
import { INPUT_CLS, USAGE_LIMIT_TYPES } from '../utils/constants';
import { Field } from './SidePanel';
import './usage-limit-fields.css';

const LIMIT_TYPES = [
  { value: 'RENEWABLE', label: 'Renewable' },
  { value: 'NON_RENEWABLE', label: 'Non-renewable' },
] as const;
const PERIOD_LABELS = { SEC: 'Seconds', MIN: 'Minutes', HOUR: 'Hours', DAY: 'Days', MONTH: 'Months', YEAR: 'Years' };

type LimitType = (typeof USAGE_LIMIT_TYPES)[number];

export type UsageLimitSchedule =
  | { type: 'RENEWABLE'; period: NonNullable<DraftUsageLimit['period']>; trackable?: undefined }
  | { type: 'NON_RENEWABLE'; trackable: boolean; period?: undefined };

export function useUsageLimitSchedule(limit?: Pick<DraftUsageLimit, 'type' | 'period' | 'trackable'> | null) {
  const [type, setType] = useState<LimitType>(limit?.type ?? 'RENEWABLE');
  const [trackable, setTrackable] = useState(limit?.trackable === true);
  const [periodValue, setPeriodValue] = useState(String(limit?.period?.value ?? 1));
  const [periodUnit, setPeriodUnit] = useState(limit?.period?.unit ?? 'MONTH');

  const duration = Number(periodValue);
  const periodInvalid = type === 'RENEWABLE' && (!Number.isFinite(duration) || duration <= 0);

  const toSchedule = (): UsageLimitSchedule | null => {
    if (periodInvalid) return null;
    if (type === 'NON_RENEWABLE') return { type, trackable, period: undefined };
    return { type, period: { value: duration, unit: periodUnit }, trackable: undefined };
  };

  return { type, setType, trackable, setTrackable, periodValue, setPeriodValue, periodUnit, setPeriodUnit, periodInvalid, toSchedule };
}

export function UsageLimitSelect<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <div className="relative">
        <select id={id} value={value} onChange={event => onChange(event.target.value as T)}
          className={`usage-limit-select ${INPUT_CLS} cursor-pointer appearance-none pr-9 focus-visible:outline-2 focus-visible:outline-indigo-600`}>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <FaChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-3 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
      </div>
    </Field>
  );
}

export function UsageLimitScheduleFields({ state, showErrors }: {
  state: ReturnType<typeof useUsageLimitSchedule>;
  showErrors: boolean;
}) {
  const id = useId();
  const periodError = showErrors && state.periodInvalid;

  return (
    <>
      <UsageLimitSelect label="Limit type" value={state.type} options={LIMIT_TYPES} onChange={state.setType} />
      {state.type === 'NON_RENEWABLE' ? (
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <span>
            <span id={`${id}-aggregate`} className="block text-sm font-medium text-slate-900 dark:text-white">Aggregated usage</span>
            <span id={`${id}-hint`} className="block text-xs leading-relaxed text-slate-600 dark:text-slate-300">Keep a running count of consumed units.</span>
          </span>
          <span className="relative shrink-0">
            <input type="checkbox" role="switch" checked={state.trackable}
              aria-labelledby={`${id}-aggregate`} aria-describedby={`${id}-hint`}
              onChange={event => state.setTrackable(event.target.checked)} className="peer sr-only" />
            <span aria-hidden="true" className="block h-6 w-11 rounded-full bg-slate-500 transition-colors peer-checked:bg-indigo-600 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600" />
            <span aria-hidden="true" className="absolute left-1 top-1 size-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5" />
          </span>
        </label>
      ) : (
        <div>
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2.5">
            <Field label="Period length" htmlFor={`${id}-length`}>
              <input id={`${id}-length`} type="number" step="any" inputMode="decimal" value={state.periodValue}
                onChange={event => state.setPeriodValue(event.target.value)}
                aria-invalid={periodError} aria-describedby={periodError ? `${id}-error` : undefined}
                className={`${INPUT_CLS} ${periodError ? 'border-red-500' : ''}`} />
            </Field>
            <UsageLimitSelect label="Period unit" value={state.periodUnit} onChange={state.setPeriodUnit}
              options={PERIOD_UNITS.map(value => ({ value, label: PERIOD_LABELS[value] }))} />
          </div>
          {periodError && <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs text-red-700 dark:text-red-300">Enter a period length greater than zero.</p>}
        </div>
      )}
    </>
  );
}
