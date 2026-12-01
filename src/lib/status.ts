import { AppError } from "@/lib/errors";
import { LeadStatus } from "@/types/lead";

export const ALLOWED_STATUS_TRANSITIONS: Record<
  LeadStatus,
  readonly LeadStatus[]
> = {
  new: ["contacted", "qualified", "closed_lost"],
  contacted: ["qualified", "closed_won", "closed_lost"],
  qualified: ["closed_won", "closed_lost"],
  closed_lost: ["contacted"],
  closed_won: [],
};

export function isValidStatusTransition(
  current: LeadStatus,
  next: LeadStatus
): boolean {
  if (current === next) {
    return true;
  }

  return ALLOWED_STATUS_TRANSITIONS[current].includes(next);
}

/**
 * Validates a status transition before any database mutation so invalid changes
 * fail cleanly without altering `updated_at`.
 */
export function assertValidStatusTransition(
  current: LeadStatus,
  next: LeadStatus
): void {
  if (!isValidStatusTransition(current, next)) {
    const allowed = ALLOWED_STATUS_TRANSITIONS[current];
    throw new AppError(
      422,
      "INVALID_STATUS_TRANSITION",
      `Cannot transition lead status from '${current}' to '${next}'`,
      {
        current_status: current,
        requested_status: next,
        allowed_transitions: allowed,
      }
    );
  }
}
