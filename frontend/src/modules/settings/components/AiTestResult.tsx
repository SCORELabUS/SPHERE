import { FiAlertTriangle, FiCheckCircle, FiXCircle } from 'react-icons/fi';
import type { TestOutcome } from '../../ai-models/utils/test-outcome';

const TONES = {
  success: { Icon: FiCheckCircle, style: 'border-tp-severity-success-border bg-tp-severity-success-bg text-tp-severity-success' },
  warning: { Icon: FiAlertTriangle, style: 'border-tp-severity-warning-border bg-tp-severity-warning-bg text-tp-ink' },
  error: { Icon: FiXCircle, style: 'border-tp-severity-error-border bg-tp-severity-error-bg text-tp-severity-error' },
};

/** What came of testing a provider or a model. */
export default function AiTestResult({ outcome, className = '' }: { outcome: TestOutcome; className?: string }) {
  const { Icon, style } = TONES[outcome.tone];
  return (
    <div role="status" className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${style} ${className}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{outcome.text}</span>
    </div>
  );
}
