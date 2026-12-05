import { AppError } from '../errors/app-error.js';

export interface Transition<S extends string> {
  from: readonly S[];
  to: S;
}

/**
 * Throws INVALID_STATUS_TRANSITION (409) with the current and allowed statuses when `current`
 * is not a valid source state. Services must still apply the change with a conditional update
 * (`WHERE status IN from`) so a concurrent change cannot slip in between check and write.
 */
export function assertTransition<S extends string>(current: S, transition: Transition<S>, action: string): void {
  if (!transition.from.includes(current)) {
    throw new AppError('INVALID_STATUS_TRANSITION', {
      message: `Cannot ${action}: status is '${current}'`,
      details: { current, allowedFrom: transition.from, to: transition.to },
    });
  }
}

/** For the conditional update affecting 0 rows: someone changed the status concurrently. */
export function concurrentTransition(action: string): AppError {
  return new AppError('INVALID_STATUS_TRANSITION', { message: `Cannot ${action}: status changed concurrently, reload and retry` });
}
