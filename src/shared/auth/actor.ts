export const ROLE_CODES = ['student', 'owner', 'admin'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

/** The authenticated caller, resolved from the access token and the database on every request. */
export interface Actor {
  userId: string;
  /** Login id: the refresh-token family (auth_sessions.family_id) this request belongs to. */
  sessionId: string;
  /** Loaded from user_roles, not from the token, so revocation takes effect immediately. */
  roles: readonly RoleCode[];
  /** Role under which the current route is being used (set by requireRole). */
  actingRole?: RoleCode;
}

export function isRoleCode(value: string): value is RoleCode {
  return (ROLE_CODES as readonly string[]).includes(value);
}
