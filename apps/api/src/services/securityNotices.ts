import { env } from '../env';
import { prisma } from '../lib/prisma';
import { sendEmail } from './email';
import { securityNoticeEmail } from './email/templates';
import { notify } from './notifications';

/**
 * Account security notices: the holder is told, by email and in the app, when
 * something that controls access to their account changes. If it was not them,
 * this is how they find out. Nothing secret is ever included (no codes, keys,
 * links that sign in, or addresses); every notice points to the account's
 * security settings and to password reset.
 *
 * SYSTEM_ALERT is an essential notification type (not in OPTIONAL_NOTIFICATIONS),
 * so it cannot be switched off and is pushed even in quiet hours.
 */
export type SecurityNoticeKind = 'two_factor_on' | 'two_factor_off' | 'others_signed_out' | 'sign_in_attack';

const COPY: Record<SecurityNoticeKind, { title: string; body: (count: number) => string; subject: string; heading: string }> = {
  two_factor_on: {
    title: 'Two-factor sign-in turned on',
    subject: 'Two-factor sign-in was turned on for your Enhakkore account',
    heading: 'Two-factor sign-in is on',
    body: (count) =>
      `Signing in now needs your password and a code from your authenticator app.${count > 0 ? ` Your other ${count === 1 ? 'device was' : `${count} devices were`} signed out.` : ' Any other devices were signed out.'}`,
  },
  two_factor_off: {
    title: 'Two-factor sign-in turned off',
    subject: 'Two-factor sign-in was turned off for your Enhakkore account',
    heading: 'Two-factor sign-in is off',
    body: () => 'Signing in now needs only your password. You can turn two-factor sign-in on again in your security settings.',
  },
  others_signed_out: {
    title: 'Other devices signed out',
    subject: 'Your Enhakkore account was signed out on other devices',
    heading: 'Other devices were signed out',
    body: (count) => `${count === 1 ? 'One device was' : `${count} devices were`} signed out of your account. This device stayed signed in.`,
  },
  sign_in_attack: {
    title: 'Unusual sign-in attempts on your account',
    subject: 'Unusual sign-in attempts on your Enhakkore account',
    heading: 'Someone is trying to sign in to your account',
    body: () =>
      'We saw many wrong passwords for your account and paused sign-ins from new places for a while. Devices and networks you have signed in from before still work. If this was not you, your password is still safe, but consider changing it and turning on two-factor sign-in.',
  },
};

/** Sends the notice (in-app + email). Never throws: a failed notice must not undo the change. */
export async function sendSecurityNotice(userId: string, kind: SecurityNoticeKind, count = 0): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true } });
    if (!user) return;
    const copy = COPY[kind];
    const body = copy.body(count);
    await notify({ userId: user.id, type: 'SYSTEM_ALERT', title: copy.title, body, link: '/account/settings' }).catch(() => undefined);
    // Awaited (sendEmail never throws) so the notice is out before the change is confirmed.
    await sendEmail(
      securityNoticeEmail({
        to: user.email,
        name: user.name,
        subject: copy.subject,
        heading: copy.heading,
        body,
        settingsUrl: `${env.appUrl}/account/settings`,
        resetUrl: `${env.appUrl}/forgot-password`,
      }),
    );
  } catch (error) {
    console.error('[security] notice failed:', error instanceof Error ? error.message : error);
  }
}
