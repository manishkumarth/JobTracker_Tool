import { createScheduledEmail } from "./scheduledEmailService.js";
import { planScheduledAccounts } from "../utils/emailAccounts.js";
import { nextWeekdaySlot, zonedTimeToUtc } from "../utils/scheduling.js";

/**
 * Schedule the SAME email content from every other usable Gmail account, each
 * at its own preferred time/timezone with optional staggered delays to prevent
 * spam detection.
 *
 * This is used for both application emails and follow-ups:
 *  - the content (subject/body) is reused verbatim — no AI/LLM call is made;
 *  - accounts that are disabled, have no App Password or are set to "Send Now"
 *    are returned in `skipped` with a reason instead of being scheduled;
 *  - application emails skip the whole weekend, follow-ups only skip Sunday.
 *  - If staggerSettings.enabled, each subsequent account gets a delayed slot.
 */
export async function scheduleForOtherAccounts({
  user,
  application,
  recipient = {},
  draft = {},
  resumeId = null,
  senderAccountId = null,
  allowResend = false,
  emailType = "Job Application",
  skipDays,
  now = new Date(),
} = {}) {
  const isFollowUp = emailType === "Follow-up";
  const blockedDays = skipDays || (isFollowUp ? [0] : [0, 6]);

  const { schedule, skipped } = planScheduledAccounts(user, senderAccountId);
  const scheduled = [];
  const errors = [];

  // Get stagger settings from user
  const staggerSettings = user.staggerSettings || {
    enabled: true,
    minGapMinutes: 60,
    maxGapMinutes: 120,
    mode: "random",
    template: "hourly",
    customGapMinutes: 60,
  };

  // Base time for the first scheduled account (the earliest slot among all accounts)
  // We'll compute each account's base slot, then apply stagger offsets
  let baseTimeForStagger = null;

  for (let index = 0; index < schedule.length; index += 1) {
    const { account: acc, prefs } = schedule[index];

    // Get the base scheduled time for this account (without stagger)
    const baseScheduledAt = nextWeekdaySlot({
      time: prefs.scheduleTime,
      timeZone: prefs.scheduleTimezone,
      skipDays: blockedDays,
      now,
      cascadeSlots: true,
    });

    // For the first account, use its base time as the stagger anchor
    if (baseTimeForStagger === null) {
      baseTimeForStagger = baseScheduledAt;
    }

    // Apply stagger delay if enabled and not the first account
    let scheduledAt = baseScheduledAt;
    if (staggerSettings.enabled && index > 0) {
      let gapMinutes = staggerSettings.minGapMinutes;

      if (staggerSettings.mode === "fixed") {
        // Fixed gap based on template or custom
        switch (staggerSettings.template) {
          case "hourly":
            gapMinutes = 60;
            break;
          case "2hourly":
            gapMinutes = 120;
            break;
          case "4hourly":
            gapMinutes = 240;
            break;
          case "custom":
            gapMinutes = staggerSettings.customGapMinutes || 60;
            break;
          default:
            gapMinutes = staggerSettings.minGapMinutes;
        }
      } else if (staggerSettings.mode === "random") {
        // Random gap between min and max
        const min = staggerSettings.minGapMinutes || 60;
        const max = staggerSettings.maxGapMinutes || 120;
        gapMinutes = Math.floor(Math.random() * (max - min + 1)) + min;
      } else if (staggerSettings.mode === "template") {
        // Template-based fixed gaps
        switch (staggerSettings.template) {
          case "hourly":
            gapMinutes = 60 * index;
            break;
          case "2hourly":
            gapMinutes = 120 * index;
            break;
          case "4hourly":
            gapMinutes = 240 * index;
            break;
          case "custom":
            gapMinutes = (staggerSettings.customGapMinutes || 60) * index;
            break;
          default:
            gapMinutes = (staggerSettings.minGapMinutes || 60) * index;
        }
      }

      // Apply the gap to the base stagger time (not the account's individual time)
      // This ensures consistent spacing regardless of individual account preferences
      scheduledAt = new Date(baseTimeForStagger.getTime() + gapMinutes * 60 * 1000);

      // Ensure the staggered time respects the account's timezone preferences
      // and doesn't fall on a blocked day
      const accountZone = prefs.scheduleTimezone;
      const accountParts = zonedParts(scheduledAt, accountZone);
      const isBlockedDay = blockedDays.includes(new Date(Date.UTC(
        accountParts.year, accountParts.month - 1, accountParts.day
      )).getUTCDay());

      // If the staggered time falls on a blocked day, move to next valid day
      if (isBlockedDay) {
        scheduledAt = nextWeekdaySlot({
          time: prefs.scheduleTime,
          timeZone: prefs.scheduleTimezone,
          skipDays: blockedDays,
          now: scheduledAt,
          cascadeSlots: true,
        });
      }
      // If staggered time is before the account's preferred time on that day,
      // we could adjust, but we keep the stagger offset as the primary rule
    }

    try {
      const job = await createScheduledEmail({
        user,
        input: {
          applicationId: application?._id,
          contactId: recipient.contactId || null,
          recipientEmail: recipient.recipientEmail,
          recipientName: recipient.recipientName || "",
          subject: draft.subject,
          body: draft.body,
          resumeId,
          accountId: String(acc._id),
          scheduledAt: scheduledAt.toISOString(),
          timezone: prefs.scheduleTimezone,
          emailType,
          isAiGenerated: !!draft.generated,
          allowResend,
        },
      });
      scheduled.push({
        _id: String(job._id),
        accountId: String(acc._id),
        accountEmail: acc.address,
        scheduledAt: job.scheduledAt,
        timezone: job.timezone,
        emailType: job.emailType,
        staggerGapMinutes: staggerSettings.enabled && index > 0 ? gapMinutes : 0,
      });
    } catch (e) {
      if (e.code === "DUPLICATE_SCHEDULE") {
        // The other account already has an active copy for this email — not a
        // failure, just nothing new to queue.
        skipped.push({ accountEmail: acc.address, reason: "A copy is already scheduled" });
        continue;
      }
      console.error(`[schedule] ${emailType} from ${acc.address} failed:`, e.message);
      errors.push({ accountEmail: acc.address, message: e.message, code: e.code || null });
    }
  }

  return { scheduled, skipped, errors };
}

// Helper function for internal use
function zonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date).reduce((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

export default scheduleForOtherAccounts;
