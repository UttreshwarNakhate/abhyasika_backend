/**
 * Grants the admin role to a phone number (creating the account if needed).
 *
 *   Development:  npm run admin:grant -- +919876543210 "Full Name"
 *   Production:   npm run admin:grant:prod -- +919876543210 "Full Name"   (Render shell)
 */
import { logger } from '../config/logger.js';
import { disconnectDatabase } from '../db/prisma.js';
import { grantAdminRole } from '../modules/users/admin-provisioning.service.js';

async function main(): Promise<number> {
  const [phone, name] = process.argv.slice(2);
  if (phone === undefined) {
    process.stderr.write('Usage: npm run admin:grant -- <phone> ["Full Name"]\n');
    return 1;
  }
  const result = await grantAdminRole(phone, name);
  const message = result.alreadyAdmin
    ? `${result.phone} is already an admin (user ${result.userId}).`
    : `Admin role granted to ${result.phone} (user ${result.userId}${result.createdUser ? ', new account' : ''}).`;
  process.stdout.write(`${message}\n`);
  return 0;
}

main()
  .then(async (code) => {
    await disconnectDatabase();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    logger.fatal({ err }, 'admin:grant failed');
    process.stderr.write(`admin:grant failed: ${err instanceof Error ? err.message : String(err)}\n`);
    await disconnectDatabase();
    process.exit(1);
  });
