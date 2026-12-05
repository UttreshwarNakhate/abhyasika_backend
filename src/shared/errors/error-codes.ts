/**
 * Single registry of API error codes. Every code has exactly one HTTP status, so clients can
 * rely on `error.code` and the status never drifts between modules.
 * Modules add their domain codes here as they are implemented.
 */
export const ERROR_CODES = {
  // Generic / transport
  VALIDATION_FAILED: { status: 400, message: 'Request validation failed' },
  INVALID_JSON: { status: 400, message: 'Request body is not valid JSON' },
  UNAUTHENTICATED: { status: 401, message: 'Authentication required' },
  FORBIDDEN: { status: 403, message: 'You do not have permission to perform this action' },
  NOT_FOUND: { status: 404, message: 'Resource not found' },
  ROUTE_NOT_FOUND: { status: 404, message: 'Route not found' },
  CONFLICT: { status: 409, message: 'The request conflicts with the current state of the resource' },
  CONCURRENT_UPDATE: { status: 409, message: 'The resource was modified concurrently, please retry' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'Request body is too large' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: 'Unsupported content type' },
  RATE_LIMITED: { status: 429, message: 'Too many requests, please try again later' },
  INTERNAL_ERROR: { status: 500, message: 'Something went wrong' },
  SERVICE_UNAVAILABLE: { status: 503, message: 'Service temporarily unavailable' },

  // Cross-cutting domain
  INVALID_STATUS_TRANSITION: { status: 409, message: 'The resource is not in a state that allows this action' },
  SELF_ACTION_FORBIDDEN: { status: 403, message: 'You cannot perform this action on your own account' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, message: 'A valid Idempotency-Key header (8-64 chars: A-Z a-z 0-9 _ -) is required' },
  IDEMPOTENCY_KEY_REUSED: { status: 422, message: 'This Idempotency-Key was already used for a different request' },

  // Auth
  OTP_RATE_LIMITED: { status: 429, message: 'Too many OTP requests, please wait before trying again' },
  OTP_INVALID: { status: 400, message: 'The OTP is incorrect' },
  OTP_EXPIRED: { status: 400, message: 'The OTP has expired or was not requested, please request a new one' },
  OTP_ATTEMPTS_EXCEEDED: { status: 429, message: 'Too many incorrect attempts, please request a new OTP' },
  OTP_DELIVERY_FAILED: { status: 503, message: 'Could not send the OTP right now, please try again shortly' },
  SESSION_INVALID: { status: 401, message: 'The session is invalid or has expired, please log in again' },
  SESSION_REVOKED: { status: 401, message: 'This session was revoked for security reasons, please log in again' },
  ACCOUNT_DISABLED: { status: 403, message: 'This account has been disabled' },
  EMAIL_IN_USE: { status: 409, message: 'This email address is already used by another account' },

  // Owners & libraries
  OWNER_NOT_APPROVED: { status: 409, message: 'The library owner is not approved' },
  OWNER_ALREADY_REGISTERED: { status: 409, message: 'You are already registered as a library owner' },
  OWNER_SUSPENDED: { status: 403, message: 'Your owner account is suspended; changes are not allowed' },
  LIBRARY_INCOMPLETE: { status: 422, message: 'The library is not ready for approval' },
  LIBRARY_ALREADY_EXISTS: { status: 409, message: 'You already have a library (one library per owner)' },
  LIBRARY_SUSPENDED: { status: 409, message: 'This library is suspended; changes are not allowed' },

  LIBRARY_NOT_ACCEPTING_BOOKINGS: { status: 409, message: 'This library is not accepting bookings right now' },

  // Seats, blocks & availability
  SEAT_LIMIT_REACHED: { status: 422, message: 'The library has reached the maximum number of seats' },
  SEAT_LAYOUT_CONFLICT: { status: 409, message: 'A seat with this label or position already exists' },
  SEAT_HAS_BOOKINGS: { status: 409, message: 'The seat has current or upcoming bookings' },
  SEAT_ALREADY_BLOCKED: { status: 409, message: 'The seat is already blocked for some of these dates' },
  DATE_OUT_OF_RANGE: { status: 422, message: 'The date is outside the allowed range' },

  // Pricing & payment settings
  PRICE_NOT_CONFIGURED: { status: 422, message: 'No price is configured for this seat type and plan' },
  PAYMENT_MODE_REQUIRED: { status: 409, message: 'At least one payment mode must stay enabled' },

  // Finance
  SETTLEMENT_ALREADY_RECORDED: { status: 409, message: 'A settlement with this reference is already recorded' },
  SETTLEMENT_EXCEEDS_OUTSTANDING: { status: 422, message: 'The entry would make the outstanding balance negative' },
  SETTLEMENT_ALREADY_REVERSED: { status: 409, message: 'This settlement entry has already been reversed' },
  SETTLEMENT_NOT_REVERSIBLE: { status: 409, message: 'A reversal entry cannot itself be reversed' },
} as const satisfies Record<string, { status: number; message: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;
