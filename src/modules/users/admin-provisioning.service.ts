import { withTransaction } from '../../db/transaction.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeIndianMobile } from '../../shared/validators/phone.js';
import { insertAuditLog } from '../audit/audit.repository.js';

export interface GrantAdminResult {
  userId: string;
  phone: string;
  createdUser: boolean;
  alreadyAdmin: boolean;
}

/**
 * The ONLY way to create an admin: an operator runs `npm run admin:grant -- <phone>` with direct
 * database access. No API can assign the admin role. The grant is recorded in audit_logs.
 * The person still logs in with OTP like everyone else.
 */
export async function grantAdminRole(rawPhone: string, name?: string): Promise<GrantAdminResult> {
  const phone = normalizeIndianMobile(rawPhone);
  if (phone === null) throw new AppError('VALIDATION_FAILED', { message: `Not a valid Indian mobile number: ${rawPhone}` });

  return withTransaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { phone }, select: { id: true, roles: { select: { roleCode: true } } } });
    const createdUser = user === null;
    user ??= await tx.user.create({
      data: { phone, name: name ?? null, roles: { create: { roleCode: 'student' } } },
      select: { id: true, roles: { select: { roleCode: true } } },
    });

    const alreadyAdmin = user.roles.some((r) => r.roleCode === 'admin');
    if (!alreadyAdmin) {
      await tx.userRole.create({ data: { userId: user.id, roleCode: 'admin' } });
      await insertAuditLog(tx, {
        createdBy: null,
        actorRole: 'system',
        action: 'role.granted',
        entityType: 'user',
        entityId: user.id,
        after: { role: 'admin' },
        reason: 'Granted via admin:grant CLI',
        requestId: null,
        ip: null,
      });
    }
    return { userId: user.id, phone, createdUser, alreadyAdmin };
  });
}
