// Server-only helper for the transactional emails sent as a waiver moves
// through its life: signed (confirmation + manager prompt), then approved
// (the account-activated email that hands the member their access).
//
// This module pulls in server-only dependencies (the Lovable send API, the
// React-email renderer, the service-role admin client's types) so it must never
// reach the client bundle. It is named `*.server.ts` and is only ever
// lazy-imported from inside server-function handlers.
import * as React from "react";
import { render } from "@react-email/render";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { clubReplyTo, sendEmail } from "@/lib/send-email.server";
import { buildCodeOfConductUrl } from "@/lib/code-of-conduct";
import { normalizeEmail } from "@/lib/validation";
import { AccountActivatedEmail } from "@/lib/email-templates/account-activated";
import { WaiverConfirmationEmail } from "@/lib/email-templates/waiver-confirmation";
import { WaiverNotificationEmail } from "@/lib/email-templates/waiver-notification";
import { WaiverRecoveryEmail } from "@/lib/email-templates/waiver-recovery";
import { buildWaiverUrl } from "@/lib/interest-email.server";
import { SITE_ORIGIN } from "@/lib/site-origin";
import { SITE_NAME } from "@/lib/email-sender";
import { getManagerEmails } from "@/lib/manager-recipients.server";
import { mayNotifyManagers } from "@/lib/manager-notice-cap.server";
import { claimVisitorEmail, releaseVisitorEmail } from "@/lib/rate-limit.server";
import { waiverNotificationSubject } from "@/lib/email-templates/waiver-notification-subject";
import { idempotencyKeyFor } from "@/lib/email-resend";

/** Manager dashboard where waivers are reviewed and approved. */
export const WAIVER_REVIEW_URL = `${SITE_ORIGIN}/manager/waivers`;

/**
 * Where a newly activated member goes to get in for the first time.
 *
 * Every one of these is a plain page URL with nothing single-use in it, which
 * is the point of this email: it is as valid a week from now as it is on
 * arrival.
 *
 * `/kb` and `/membership` need a session, and a signed-out reader clicking
 * either is bounced to `/auth`. They do NOT come back to the page they
 * clicked: the sign-in page passes its `redirect` to the password form only,
 * while the magic-link form (the sole route in for someone who has never set a
 * password, which is everyone reading this) hardcodes `/account`. So these
 * links are safe but blunt, landing a new member on their account page with
 * the knowledge base and membership one click away. Worth linking anyway: the
 * alternative is naming pages and making them go looking.
 */
const ACTIVATION_LINKS = {
  signInUrl: `${SITE_ORIGIN}/auth`,
  kbUrl: `${SITE_ORIGIN}/kb`,
  codeOfConductUrl: `${SITE_ORIGIN}/code-of-conduct`,
  membershipUrl: `${SITE_ORIGIN}/membership`,
  blogUrl: `${SITE_ORIGIN}/blog`,
  contactUrl: `${SITE_ORIGIN}/contact`,
} as const;

type AdminClient = SupabaseClient<Database>;

/**
 * Give the owner of an existing club email a way back into waiver signing.
 *
 * The public response never carries this proof link. It goes only to the typed
 * address, under the same recipient/network/club caps as a waiver confirmation.
 * This also rescues an interrupted first submission whose locked account was
 * created before the waiver write failed: their next attempt gets a usable
 * emailed link instead of being permanently refused as an existing account.
 * Never throws, and never puts an email address in a server log.
 */
export async function sendWaiverProofRecovery(opts: {
  admin: AdminClient;
  email: string;
  name: string;
  userId: string;
  submissionId: string;
}): Promise<boolean> {
  const { admin, email, name, userId, submissionId } = opts;
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    console.warn("[waiver-email] LOVABLE_API_KEY not set — skipping waiver recovery");
    return false;
  }

  const recoveryKey = `waiver-recovery-${submissionId}`;
  if (!(await claimVisitorEmail(admin, email, recoveryKey))) return false;

  try {
    const [{ mintVerificationToken }, replyTo] = await Promise.all([
      import("@/lib/email-verification.server"),
      clubReplyTo(admin),
    ]);
    const token = await mintVerificationToken(admin, {
      email,
      purpose: "waiver",
      userId,
    });
    const element = React.createElement(WaiverRecoveryEmail, {
      siteName: SITE_NAME,
      siteUrl: SITE_ORIGIN,
      name,
      waiverUrl: buildWaiverUrl({ name, email, token }),
    });
    await sendEmail({
      apiKey,
      sendUrl: process.env.LOVABLE_SEND_URL,
      to: email,
      subject: `Continue your ${SITE_NAME} waiver`,
      html: await render(element),
      text: await render(element, { plainText: true }),
      idempotencyKey: recoveryKey,
      replyTo,
    });
    return true;
  } catch (e) {
    console.error("[waiver-email] failed to send waiver recovery:", e);
    await releaseVisitorEmail(admin, recoveryKey);
    return false;
  }
}

export interface WaiverEmailParams {
  waiverId: string;
  /** The signer's legal full name — how managers identify them. */
  memberName: string;
  /** What to call the signer to their face: preferred name, else first name. */
  memberGreetingName: string;
  memberEmail: string;
  /**
   * Short-lived signed URL to the generated waiver PDF, or null when the copy
   * could not be produced.
   *
   * Null still sends. The waiver row is durable before the PDF exists, so a
   * render or upload failure leaves a signed waiver with no document: the member
   * needs to know it counted (so they do not sign again), and a manager needs to
   * know to chase the copy. Staying silent on that path is how a waiver ends up
   * recorded with nobody aware it has no signature attached.
   */
  pdfUrl: string | null;
  /** Service-role client, used to resolve manager recipients. */
  admin: AdminClient;
  /** The person this waiver belongs to, used to check whether their address is proven. */
  userId?: string | null;
  /**
   * Proof-of-click token for the "sign the code of conduct" link, when one could
   * be minted. Without it the email still goes out, just without that button:
   * the code of conduct never blocks anything, so it is not worth failing a
   * waiver confirmation over.
   */
  codeOfConductToken?: string | null;
  /**
   * The guardian named on the waiver, when there is one. On a minor's own
   * waiver the managers' replies go to them as well as to the minor: the
   * club writing to a fifteen-year-old about their health answers should not
   * leave out the adult who co-signed them. Harmless when it is the same
   * address as `memberEmail` (a waiver signed for a child on someone's account,
   * or a guardian block left blank), which is deduplicated.
   */
  guardianEmail?: string | null;
  /**
   * The parent who signed, on a waiver signed for a child on their account.
   * The managers' copy names them as the signer and `memberName` as who it is
   * for, since `memberEmail` is theirs (see WaiverNotificationEmail).
   */
  signedByName?: string | null;
}

/**
 * A verification link for the confirmation email, or null when the address is
 * already proven (or when minting fails, or there is no person to attach it to).
 *
 * This is the only place the product asks a member to verify anything, so it
 * has to stay conditional: someone who arrived from their interest email is
 * already verified and must not be nagged to confirm what they just confirmed.
 */
async function verificationLinkFor(
  admin: AdminClient,
  userId: string | null | undefined,
  email: string,
): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user) return null;
    if (data.user.email_confirmed_at) return null;

    const { mintVerificationToken } = await import("@/lib/email-verification.server");
    const { buildVerifyUrl } = await import("@/lib/email-verification");
    const token = await mintVerificationToken(admin, { email, purpose: "waiver", userId });
    return buildVerifyUrl({ siteUrl: SITE_ORIGIN, token, next: "/account" });
  } catch (e) {
    // The waiver is already saved and the PDF already rendered; a missing
    // confirm button is not a reason to lose the confirmation email itself.
    console.error("[waiver-email] could not build a verification link:", e);
    return null;
  }
}

/** What the member's confirmation needs: everything but the managers' half. */
export type WaiverConfirmationParams = Omit<
  WaiverEmailParams,
  "memberName" | "guardianEmail" | "signedByName"
> & {
  /** A manager's resend: see `resendId` in `membership-email.server.ts`. */
  resendId?: string | null;
  /**
   * The waiver has already been approved, so the email must not say a manager
   * is still to review it. Only a resend can be in this state.
   */
  approved?: boolean;
};

/**
 * The confirmation to the person who signed (or, for a child, the guardian).
 *
 * The member's half of `sendWaiverEmails`, on its own so a manager's Resend
 * goes through exactly the function the original send does. Never throws.
 * `replyTo` is the club reply-to the email went out with, or null when it
 * carried none or did not go out at all.
 */
export async function sendWaiverConfirmation({
  waiverId,
  memberGreetingName,
  memberEmail,
  pdfUrl,
  admin,
  userId,
  codeOfConductToken,
  resendId,
  approved,
}: WaiverConfirmationParams): Promise<{
  sent: boolean;
  skipped: boolean;
  replyTo: string | null;
}> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    console.warn("[waiver-email] LOVABLE_API_KEY not set — skipping waiver confirmation");
    return { sent: false, skipped: true, replyTo: null };
  }

  const [verifyUrl, clubReply] = await Promise.all([
    verificationLinkFor(admin, userId, memberEmail),
    clubReplyTo(admin),
  ]);

  const memberEl = React.createElement(WaiverConfirmationEmail, {
    siteName: SITE_NAME,
    siteUrl: SITE_ORIGIN,
    // The member-facing greeting: call them what they asked to be called.
    memberName: memberGreetingName,
    pdfUrl,
    verifyUrl,
    // Only offered when the token exists: a code-of-conduct link with no token
    // lands on a page the signer cannot sign from, which is worse than no link.
    codeOfConductUrl: codeOfConductToken
      ? buildCodeOfConductUrl({ siteUrl: SITE_ORIGIN, token: codeOfConductToken })
      : null,
    replyTo: clubReply,
    approved: approved ?? false,
  });

  try {
    await sendEmail({
      apiKey,
      sendUrl: process.env.LOVABLE_SEND_URL,
      to: memberEmail,
      subject: `Your ${SITE_NAME} training waiver`,
      html: await render(memberEl),
      text: await render(memberEl, { plainText: true }),
      idempotencyKey: idempotencyKeyFor(`waiver-member-${waiverId}`, resendId),
      replyTo: clubReply,
    });
    return { sent: true, skipped: false, replyTo: clubReply };
  } catch (e) {
    console.error(`[waiver-email] failed to email the member:`, e);
    return { sent: false, skipped: false, replyTo: null };
  }
}

/**
 * Notify both the member (a confirmation) and every manager (a review prompt)
 * that a new waiver was signed. Best-effort: a missing API key or a failed send
 * is logged and swallowed so it never fails the waiver submission itself.
 * Returns a small summary useful for logging/tests.
 */
export async function sendWaiverEmails({
  memberName,
  guardianEmail,
  signedByName,
  ...member
}: WaiverEmailParams): Promise<{
  sent: string[];
  skipped: boolean;
  /**
   * The club reply-to the member's confirmation went out with: null when it
   * carried none, or did not go out at all. The signing page reads this to
   * decide whether "reply to your confirmation email" would be true.
   */
  memberReplyTo: string | null;
  /** Whether the member's confirmation went out at all. */
  memberEmailed: boolean;
}> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    console.warn("[waiver-email] LOVABLE_API_KEY not set — skipping waiver emails");
    return { sent: [], skipped: true, memberReplyTo: null, memberEmailed: false };
  }
  const sendUrl = process.env.LOVABLE_SEND_URL;
  const { waiverId, memberEmail, pdfUrl, admin } = member;

  // The member's copy is capped like every email to a typed-in address (#52):
  // signing is public, so the address is whatever was typed. Capped here and
  // not in `sendWaiverConfirmation`, which a manager's Resend also goes
  // through and which is not a public write.
  const memberKey = `waiver-member-${waiverId}`;
  const sendConfirmation = async () => {
    if (!(await claimVisitorEmail(admin, memberEmail, memberKey))) {
      return { sent: false, skipped: false, replyTo: null };
    }
    const result = await sendWaiverConfirmation(member);
    // It did not go, so it must not count against that address's day.
    if (!result.sent) await releaseVisitorEmail(admin, memberKey);
    return result;
  };
  // The managers' recipients and their cap, alongside the member's email
  // rather than after it: the signer is waiting on all of this.
  const managers = async () => {
    const recipients = await getManagerEmails(admin);
    const notify = await mayNotifyManagers(admin, {
      kind: "waiver",
      submissionKey: waiverId,
      recipients,
      screenUrl: WAIVER_REVIEW_URL,
      apiKey,
      sendUrl,
    });
    return { recipients, notify };
  };
  const [confirmation, { recipients: notifyRecipients, notify: notifyManagers }] =
    await Promise.all([sendConfirmation(), managers()]);

  const managerEl = React.createElement(WaiverNotificationEmail, {
    siteName: SITE_NAME,
    memberName,
    memberEmail,
    signedByName,
    pdfUrl,
    reviewUrl: WAIVER_REVIEW_URL,
  });
  const managerHtml = await render(managerEl);
  const managerText = await render(managerEl, { plainText: true });

  const sent: string[] = confirmation.sent ? [memberEmail] : [];

  // Review prompt to each manager, replying to the address the member's copy
  // went to, plus the guardian's on a minor's own waiver. On a waiver signed
  // for a child on someone's account the copy went to the parent, never to the
  // child's reserved address, so a reply reaches somebody. The guardian comes
  // first: if the email service will only take one address, that is the one
  // sendEmail keeps, and on a minor's waiver it is the adult's.
  const replyTo = [
    ...new Set(
      [guardianEmail, memberEmail].filter((e): e is string => Boolean(e)).map(normalizeEmail),
    ),
  ];
  for (const to of notifyManagers ? notifyRecipients : []) {
    try {
      await sendEmail({
        apiKey,
        sendUrl,
        to,
        subject: waiverNotificationSubject({ memberName, memberEmail, signedByName }),
        html: managerHtml,
        text: managerText,
        idempotencyKey: `waiver-manager-${waiverId}-${to}`,
        replyTo,
      });
      sent.push(to);
    } catch (e) {
      console.error(`[waiver-email] failed to email a manager:`, e);
    }
  }

  return {
    sent,
    skipped: false,
    memberReplyTo: confirmation.replyTo,
    memberEmailed: confirmation.sent,
  };
}

export interface AccountActivatedEmailParams {
  /** The approved waiver, used to key idempotency so a retry cannot double-send. */
  waiverId: string;
  /** What to call them to their face: preferred name, else first name. */
  memberGreetingName: string;
  /** The address their login is keyed on, taken from the auth user. */
  memberEmail: string;
  /**
   * The dependant this approval was for, when the person being told is their
   * guardian rather than the participant.
   *
   * Approving a child's waiver unlocks the PARENT's login, because the child
   * has none and never will (#102). So the email goes to somebody who may not
   * be training at all, and it has to say whose waiver it is about or it reads
   * as a mistake. Null on every waiver signed for oneself.
   */
  dependantName?: string | null;
  /** Service-role client, used to read the club's reply-to address. */
  admin: AdminClient;
  /** A manager's resend: see `resendId` in `membership-email.server.ts`. */
  resendId?: string | null;
}

/**
 * Tell someone their account is open, now that a manager has approved their
 * first waiver and their login has been unlocked.
 *
 * Sent in place of the magic link this step used to fire off. The link was
 * unrequested (odd to receive) and single-use with an hour on it (broken by
 * the time most people read their email), and it left the club with no way to
 * say anything else at the one moment a new member is paying attention. This
 * says the account is open, names the address to sign in with, and points at
 * the rest of the member area.
 *
 * Best-effort, like every other send here: a failure is logged, never thrown.
 * The approval it follows is already committed, and losing this email must not
 * roll back a member's access.
 *
 * Note what a failure leaves behind: the ban is lifted before this is called,
 * so someone whose email did not go out has a working account and no idea it
 * exists. Re-approving will NOT resend (the caller only emails while they are
 * still locked). Recovering that person means telling them out of band, and
 * they can sign in from `/auth` with no help from us, which is precisely
 * because this email never carried a link only we could mint.
 */
export async function sendAccountActivatedEmail({
  waiverId,
  memberGreetingName,
  memberEmail,
  dependantName,
  admin,
  resendId,
}: AccountActivatedEmailParams): Promise<{ sent: boolean; skipped: boolean }> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    console.warn("[waiver-email] LOVABLE_API_KEY not set — skipping account activated email");
    return { sent: false, skipped: true };
  }

  const el = React.createElement(AccountActivatedEmail, {
    siteName: SITE_NAME,
    siteUrl: SITE_ORIGIN,
    memberName: memberGreetingName,
    loginEmail: memberEmail,
    dependantName: dependantName ?? null,
    ...ACTIVATION_LINKS,
  });

  try {
    await sendEmail({
      apiKey,
      sendUrl: process.env.LOVABLE_SEND_URL,
      to: memberEmail,
      subject: `Your ${SITE_NAME} account is active`,
      html: await render(el),
      text: await render(el, { plainText: true }),
      idempotencyKey: idempotencyKeyFor(`account-activated-${waiverId}`, resendId),
      // The template links the contact form either way, so only the header.
      replyTo: await clubReplyTo(admin),
    });
    return { sent: true, skipped: false };
  } catch (e) {
    console.error(
      `[waiver-email] failed to email the activation notice for waiver ${waiverId}:`,
      e,
    );
    return { sent: false, skipped: false };
  }
}
