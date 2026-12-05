import type { OtpSender } from '../../../src/modules/auth/otp-sender.js';

/** Captures OTPs instead of sending them, so tests can complete a real login. */
export class CapturingOtpSender implements OtpSender {
  private readonly codes = new Map<string, string>();
  failNext = false;

  send(phone: string, code: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('provider down'));
    }
    this.codes.set(phone, code);
    return Promise.resolve();
  }

  codeFor(phone: string): string {
    const code = this.codes.get(phone);
    if (code === undefined) throw new Error(`No OTP captured for ${phone}`);
    return code;
  }
}

let n = 0;
/** Unique valid Indian mobile number per call. */
export function uniquePhone(): string {
  n += 1;
  return `+9197${String(Date.now() % 1_000_000).padStart(6, '0')}${String(n % 100).padStart(2, '0')}`;
}
