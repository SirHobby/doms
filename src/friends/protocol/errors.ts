import type { WireError } from "./wire";

/** What the screens are built against. Never a raw message, ever. */
export const CODES = [
  "offline",
  "timeout",
  "server_down",
  "daily_limit",
  "rate_limited",
  "clock_wrong",
  "update_required",
  "service_closed",
  "id_mistyped",
  "id_is_mine",
  "already_friends",
  "my_list_full",
  "storage_unavailable",
  "keys_missing",
  "keys_damaged",
  "post_unreadable",
  "picture_rejected",
  "name_rejected",
  "reply_too_long",
  "reply_rejected",
  "replies_closed",
] as const;

/** Situations the first list had no word for. See the report. */
export const EXTRA_CODES = [
  "account_gone", // deleted, here or on another device
  "request_gone", // they took it back, or it expired
  "recovery_mistyped",
  "recovery_not_found",
  "device_unsupported", // the self-check failed on this device. Nothing was created
  "account_exists", // there is one on this device already. Nothing was changed
  "signed_out", // this device was signed out from another one
  "opened_elsewhere", // a newer window has taken over. This one stops
  "too_many_devices",
  "wrong_account", // that recovery code belongs to another account
  "nothing_to_share", // private, or nothing left once the private parts are out
  "post_gone", // yours, but deleted or expired
  "requests_full", // fewer than 15 friends, but requests you sent hold the other places
] as const;

export type Code = (typeof CODES)[number] | (typeof EXTRA_CODES)[number];

export class FriendsError extends Error {
  constructor(
    readonly code: Code,
    /** Seconds until it is worth trying again, when that is known. */
    readonly retryAfter: number | null = null,
    /** From the self-check only. Safe to copy: no keys, IDs or names. */
    readonly diagnostic: string | null = null,
  ) {
    super(code);
    this.name = "FriendsError";
  }
}

export function isCode(error: unknown, ...codes: Code[]): boolean {
  return error instanceof FriendsError && codes.includes(error.code);
}

export function codeFor(error: WireError): Code {
  switch (error) {
    case "auth":
      return "account_gone";
    case "clock":
      return "clock_wrong";
    case "slow":
      return "rate_limited";
    case "out":
      return "signed_out";
    case "full":
      return "my_list_full";
    case "gone":
      return "request_gone";
    case "shut":
      return "replies_closed";
    case "upgrade":
      return "update_required";
    case "closed":
      return "service_closed";
    case "daily":
      return "daily_limit";
    // The rest mean the two sides disagree about something the user cannot fix.
    case "bad":
    case "stale":
    case "work":
    case "taken":
    case "down":
      return "server_down";
  }
}
