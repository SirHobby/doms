/** From the library's codes to the ones the screens have words for. */
import type { Code, FriendsError as LibraryError } from "../protocol";
import type { ClosedPart, FriendsError } from "../client";

/** What to say when the server did not mention how long. */
const A_MINUTE = 60;

/**
 * Written out so that a code the library adds does not compile until somebody has
 * decided what it means here.
 */
export function problemFrom(error: LibraryError, closed: ClosedPart | "replies"): FriendsError {
  const code: Code = error.code;
  switch (code) {
    case "rate_limited":
      return { code, retryAfterSeconds: error.retryAfter ?? A_MINUTE };
    case "service_closed":
      // The screens have no closed part for replies, and one post with its
      // replies closed is what it looks like from here.
      return closed === "replies" ? { code: "replies_closed" } : { code, part: closed };
    case "offline":
    case "timeout":
    case "server_down":
    case "daily_limit":
    case "clock_wrong":
    case "update_required":
    case "id_mistyped":
    case "id_is_mine":
    case "already_friends":
    case "my_list_full":
    case "requests_full":
    case "storage_unavailable":
    case "keys_missing":
    case "keys_damaged":
    case "post_unreadable":
    case "picture_rejected":
    case "name_rejected":
    case "reply_too_long":
    case "reply_rejected":
    case "replies_closed":
    case "account_gone":
    case "request_gone":
    case "recovery_mistyped":
    case "recovery_not_found":
    case "device_unsupported":
    case "account_exists":
    case "signed_out":
    case "opened_elsewhere":
    case "too_many_devices":
    case "wrong_account":
    case "nothing_to_share":
    case "post_gone":
      return { code };
  }
}

/** Which part of the service a call belongs to, for when it is switched off. */
export function partOf(call: string): ClosedPart | "replies" {
  switch (call) {
    case "register":
      return "signups";
    case "post":
    case "card":
    case "profile":
      return "posting";
    case "picture":
      return "pictures";
    case "reply":
    case "react":
      return "replies";
    default:
      return "everything";
  }
}

const NO_ANSWER: readonly FriendsError["code"][] = ["offline", "timeout", "server_down"];

/** The server may have done it all the same, and only the answer got lost. */
export function mayHaveWorked({ code }: FriendsError): boolean {
  return NO_ANSWER.includes(code);
}

const ENDS: readonly FriendsError["code"][] = [
  "keys_missing",
  "keys_damaged",
  "account_gone",
  "signed_out",
  "opened_elsewhere",
];

/** The account cannot be used from here until somebody does something about it. */
export function lasts({ code }: FriendsError): boolean {
  return ENDS.includes(code);
}

const LOST: readonly FriendsError["code"][] = [
  "keys_missing",
  "keys_damaged",
  "account_gone",
  "signed_out",
];

/** What is stored here is of no more use, so a new account may take its place. */
export function isLost(problem: FriendsError | null): boolean {
  return problem !== null && LOST.includes(problem.code);
}
