/**
 * `sparelimit count`: the optional count (src/count.mjs). Off unless you say yes.
 *   sparelimit count [status]   on or off, and what has been requested
 *   sparelimit count show       exactly what would be requested (two file addresses); requests nothing
 *   sparelimit count on         say yes
 *   sparelimit count off        say off: nothing more is requested
 */
import { COUNT_ADDRESSES } from "../countaddresses.mjs";
import {
  countFile,
  due,
  isInteractive,
  markPing,
  readCount,
  sayYes,
  saveCount,
  send,
  trackingForbidden,
  PRIVACY_URL
} from "../count.mjs";

const WHAT = "Nothing about you or your work is sent to the author, and no identifier exists. GitHub (the recipient) sees your address, as it does for any\ndownload, under GitHub's own privacy statement. The totals are public and approximate. Sparelimit works the same either way.";

const SUPPRESSED = "by DO_NOT_TRACK or SPARELIMIT_COUNT=0: nothing will be requested until that is unset. Your saved answer is unchanged.";
const blockReason = () => (trackingForbidden() ? `Counting is suppressed ${SUPPRESSED}` : null);

/** @type {Record<string, (args: string[]) => Promise<void>>} */
export const commands = {
  "count": async (args) => {
    const sub = args[1] && !args[1].startsWith("-") ? args[1] : "status";
    const s = readCount();
    if (sub === "show") {
      const last = s.lastPingAt
        ? `Last ping attempted: ${s.lastPingAt} (${s.lastPingKind}). Success is not known: the request is fire-and-forget.`
        : "Last ping attempted: never.";
      console.log(
        `When counting is on, these two addresses are the only things requested, as ordinary downloads of a one-byte file:\n` +
          `  once, after you say yes:                        ${COUNT_ADDRESSES["opted-in"]}\n` +
          `  at most once a day, when a saving was counted:  ${COUNT_ADDRESSES.saving}\n` +
          `${WHAT}\n${last}\nPrivacy: ${PRIVACY_URL}\nBlocked by DO_NOT_TRACK or SPARELIMIT_COUNT=0.\nThis command requests nothing.`
      );
      return;
    }
    if (sub === "status") {
      console.log(s.answer === "yes" ? "The optional count is ON." : "The optional count is OFF.");
      if (s.answer === "yes") {
        console.log(
          `Said yes: ${s.yesAt?.slice(0, 10)}. Opt-in file requested: ${s.optInRequested ? "yes" : "not yet"}. Last saving day: ${s.savingDay || "none"}.` +
            `\nConsent record: tool ${s.consentVersion || "unknown"}, privacy ${s.consentPrivacyDate || "unknown"}, offer shown: ${s.offerShown ? "yes" : "no"}.` +
            `\nLast ping attempted: ${s.lastPingAt ? `${s.lastPingAt} (${s.lastPingKind})` : "never"}.`
        );
      } else {
        console.log(
          s.answer === "never"
            ? "You said never: you will not be asked again."
            : s.answer === "off"
              ? "You turned it off: you will not be asked."
              : s.answer === "later"
                ? "You said not now."
                : "You have not been asked."
        );
      }
      const blocked = blockReason();
      if (blocked) console.log(blocked);
      console.log(`${WHAT}\nChange it with \`sparelimit count on\` or \`sparelimit count off\`. Your answer is kept in ${countFile()}.`);
      return;
    }
    if (sub === "on") {
      const yes = sayYes(s, { offerShown: false });
      if (trackingForbidden()) {
        saveCount(yes);
        console.log(`Counting is on in your settings, but counting is suppressed ${SUPPRESSED}`);
        return;
      }
      if (!isInteractive()) {
        saveCount(yes);
        console.log("Counting is on. Nothing was requested now, because this is not an interactive terminal: it happens the next time you run `sparelimit week` or `sparelimit ledger` in one.");
        return;
      }
      const { kinds, state } = due(yes);
      let next = state;
      for (const k of kinds) {
        next = markPing(next, k);
        send(k);
      }
      saveCount(next);
      console.log(`Counting is on. ${WHAT}\n\`sparelimit count show\` prints the addresses; \`sparelimit count off\` turns it off.`);
      return;
    }
    if (sub === "off") {
      saveCount({ ...s, answer: "off" });
      console.log("Counting is off. Nothing more will be requested, and you will not be asked.");
      return;
    }
    console.error(`sparelimit count: "${sub}" is not a command. Use: sparelimit count status | show | on | off`);
    process.exit(1);
  }
};
