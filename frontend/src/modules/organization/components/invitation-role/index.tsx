import Iconify from '../../../core/components/iconify';
import type { InvitationRole } from '../../api/organizationsApi';
import { ROLE_COLORS, ROLE_LABELS } from '../../pages/organization-detail/constants';
import { INVITATION_ROLE_HINTS, INVITATION_ROLES, canInviteAs } from '../../utils/invitation-role';

interface PickerProps {
  value: InvitationRole;
  onChange: (role: InvitationRole) => void;
  /** The viewer's role in the organization: roles above it are not offered. */
  viewerRole: string | null | undefined;
  /** Shown under the options while ADMIN is picked. */
  adminWarning: string;
  disabled?: boolean;
}

/** Picks the role an invitation gives, Member or Admin, with what each one means. */
export function InvitationRolePicker({ value, onChange, viewerRole, adminWarning, disabled }: PickerProps) {
  const roles = INVITATION_ROLES.filter(role => canInviteAs(viewerRole, role));
  // Nothing to choose: the invitation gives the only role on offer.
  if (roles.length < 2) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <span id="invitation-role-label" className="text-[11px] font-medium uppercase tracking-wide text-tp-steel">
        Joins as
      </span>
      <div role="radiogroup" aria-labelledby="invitation-role-label" className="grid grid-cols-2 gap-2">
        {roles.map(role => {
          const selected = value === role;
          return (
            <button
              key={role}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(role)}
              className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${
                selected
                  ? 'border-tp-primary bg-tp-primary/5 ring-2 ring-tp-primary/10'
                  : 'border-tp-input-border bg-tp-input-bg hover:border-tp-hairline-strong'
              }`}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium text-tp-ink">
                <span
                  aria-hidden
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-2 ${
                    selected ? 'border-tp-primary' : 'border-tp-hairline-strong'
                  }`}
                >
                  {selected && <span className="h-1.5 w-1.5 rounded-full bg-tp-primary" />}
                </span>
                {ROLE_LABELS[role]}
              </span>
              <span className="text-[11px] leading-snug text-tp-steel">{INVITATION_ROLE_HINTS[role]}</span>
            </button>
          );
        })}
      </div>
      {value === 'ADMIN' && (
        <p
          role="note"
          className="flex items-start gap-2 rounded-lg border border-tp-severity-warning-border bg-tp-severity-warning-bg px-3 py-2 text-xs text-tp-ink"
        >
          <Iconify icon="mdi:shield-account-outline" width={14} className="mt-px shrink-0 text-tp-severity-warning" />
          {adminWarning}
        </p>
      )}
    </div>
  );
}

/** The role an invitation gives, styled as the members list styles roles. */
export function InvitationRoleBadge({ role }: { role: InvitationRole }) {
  return (
    <span
      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${ROLE_COLORS[role]}`}
      title={`Whoever accepts it joins as ${ROLE_LABELS[role].toLowerCase()}`}
    >
      {ROLE_LABELS[role]}
    </span>
  );
}
