import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { maskPhone } from '../../shared/validators/phone.js';

/**
 * Delivers an OTP to a phone. Implementations: console (development) and, once chosen,
 * an SMS provider with DLT registration (MSG91 / 2Factor) — added here without touching callers.
 */
export interface OtpSender {
  send(phone: string, code: string): Promise<void>;
}

/** Development only: prints the code to the server log. Refused in production by env validation. */
export class ConsoleOtpSender implements OtpSender {
  send(phone: string, code: string): Promise<void> {
    logger.warn({ phone: maskPhone(phone) }, `[DEV OTP] code for ${phone}: ${code}`);
    return Promise.resolve();
  }
}

export function createOtpSender(): OtpSender {
  switch (env.OTP_PROVIDER) {
    case 'console':
      return new ConsoleOtpSender();
  }
}
