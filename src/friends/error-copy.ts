/**
 * Every problem Friends can have, in words, and what to do next.
 *
 * Short, plain, and never the reader's fault. The switches have no default on
 * purpose: a new code does not compile until somebody has written its copy.
 */
import { MAX_DEVICES, MAX_FRIENDS, type ClosedPart, type FriendsError, type FriendsErrorCode } from "./client";

export type ErrorAction =
  | "retry"
  | "update_plugin"
  | "restore"
  | "start_again"
  | "see_friends"
  | "choose_picture"
  | "copy_details"
  | "open_friends"
  | "change_it"
  | "sign_out_others"
  | "restore_alone"
  | "to_feed"
  | "use_here"
  | "see_requests";

export const ACTION_LABELS: Record<ErrorAction, string> = {
  retry: "Try again",
  update_plugin: "Open the update",
  restore: "Use recovery key",
  start_again: "Start again",
  see_friends: "See friends",
  choose_picture: "Choose another",
  copy_details: "Copy details",
  open_friends: "Open Friends",
  change_it: "Change it",
  sign_out_others: "Sign out the others",
  restore_alone: "Sign out my other devices and restore",
  to_feed: "Back to the feed",
  use_here: "Use it here",
  see_requests: "See requests",
};

export interface ErrorCopy {
  title: string;
  /** One sentence, or empty when the title is enough. */
  detail: string;
  /** Best first. Empty when the fix is in the field right above it. */
  actions: readonly ErrorAction[];
  /** Instructions for when the button cannot do it for you. */
  steps?: string;
  /** Seconds before trying again can work. */
  waitSeconds?: number;
}

export function errorCopy(error: FriendsError): ErrorCopy {
  switch (error.code) {
    case "offline":
      return {
        title: "You're offline",
        detail: "Friends will catch up when you're connected.",
        actions: ["retry"],
      };
    case "timeout":
      return {
        title: "That took too long",
        detail: "The connection may be slow right now.",
        actions: ["retry"],
      };
    case "server_down":
      return {
        title: "Friends isn't answering",
        detail: "The problem is on our side. Your workouts are safe.",
        actions: ["retry"],
      };
    case "daily_limit":
      return {
        title: "Friends is full for today",
        detail: "It opens again tomorrow. Anything you share is sent then.",
        actions: [],
      };
    case "rate_limited":
      if (error.retryAfterSeconds > COUNTDOWN_SECONDS) {
        return {
          title: "That's enough for now",
          detail: `This works again in ${aboutHours(error.retryAfterSeconds)}.`,
          actions: [],
        };
      }
      return {
        title: "One moment",
        detail: "That was a lot of tries close together.",
        actions: ["retry"],
        waitSeconds: Math.max(1, Math.ceil(error.retryAfterSeconds)),
      };
    case "clock_wrong":
      return {
        title: "This device's clock is off",
        detail: "Set the date and time to automatic, then try again.",
        actions: ["retry"],
      };
    case "update_required":
      return {
        title: "An update fixes this",
        detail: "Friends needs the latest D.O.M.S. Everything else works as it is.",
        actions: ["update_plugin"],
        steps: "Or go to Settings, Community plugins, Check for updates.",
      };
    case "service_closed":
      return closedCopy(error.part);
    case "id_mistyped":
      return {
        title: "That ID has a typo",
        detail: "Check it against the one you were sent.",
        actions: [],
      };
    case "id_is_mine":
      return {
        title: "That's your own ID",
        detail: "Send it to a friend so they can add you.",
        actions: [],
      };
    case "already_friends":
      return {
        title: "You're already friends",
        detail: "",
        actions: ["see_friends"],
      };
    case "my_list_full":
      return {
        title: "Your list is full",
        detail: "15 friends is the most. Remove someone to make room.",
        actions: ["see_friends"],
      };
    case "requests_full":
      return {
        title: `All ${MAX_FRIENDS} places are taken`,
        detail: "Requests you sent hold some of them. Cancel one to make room.",
        actions: ["see_requests"],
      };
    case "storage_unavailable":
      return {
        title: "Friends can't save on this device",
        detail: "It needs free space, and no private mode.",
        actions: ["retry"],
      };
    case "keys_missing":
      return {
        title: "This device doesn't have your key",
        detail: "Your recovery key brings your friends back.",
        actions: ["restore"],
      };
    case "keys_damaged":
      return {
        title: "The key on this device is damaged",
        detail: "Your recovery key repairs it.",
        actions: ["restore"],
      };
    case "account_gone":
      return {
        title: "This account was deleted",
        detail: "Here, or on another device. Your workouts are still yours.",
        actions: ["start_again"],
      };
    case "signed_out":
      return {
        title: "This device was signed out",
        detail: "Your recovery key signs it in again.",
        actions: ["restore"],
      };
    case "recovery_mistyped":
      return {
        title: "That key has a typo",
        detail: "Check each group, then try again.",
        actions: [],
      };
    case "recovery_not_found":
      return {
        title: "That key opens nothing",
        detail: "It may belong to an account that was deleted.",
        actions: ["start_again"],
      };
    case "wrong_account":
      return {
        title: "That key is for another account",
        detail: "Use the one for the account on this device.",
        actions: ["change_it"],
      };
    case "account_exists":
      return {
        title: "You already use Friends here",
        detail: "One account at a time on a device. Nothing was changed.",
        actions: ["open_friends"],
      };
    case "too_many_devices":
      return {
        title: `You're on ${MAX_DEVICES} devices already`,
        detail: "Signing out the others makes room. Your friends stay.",
        actions: ["sign_out_others"],
      };
    case "opened_elsewhere":
      return {
        title: "Friends is open in another window",
        detail: "Only one can use it at a time.",
        actions: ["use_here"],
      };
    case "post_gone":
      return {
        title: "That post is gone",
        detail: "Posts last 30 days, or until somebody deletes them.",
        actions: ["to_feed"],
      };
    case "nothing_to_share":
      return {
        title: "There's nothing in that to share",
        detail: "Rehab always stays with you.",
        actions: ["change_it"],
      };
    case "request_gone":
      return {
        title: "They took that request back",
        detail: "",
        actions: [],
      };
    case "post_unreadable":
      return {
        title: "This post couldn't be opened",
        detail: "Ask them to share it again.",
        actions: [],
      };
    case "picture_rejected":
      return {
        title: "That picture can't be used",
        detail: "A JPG or PNG works best.",
        actions: ["choose_picture"],
      };
    case "name_rejected":
      return {
        title: "That name can't be used",
        detail: "Try a different one.",
        actions: [],
      };
    case "reply_too_long":
      return {
        title: "That's too long",
        detail: "280 characters is the most.",
        actions: [],
      };
    case "reply_rejected":
      return {
        title: "That can't be sent",
        detail: "Try putting it differently.",
        actions: [],
      };
    case "replies_closed":
      return {
        title: "Replies are closed",
        detail: "",
        actions: [],
      };
    case "device_unsupported":
      return {
        title: "Friends can't run on this device yet",
        detail: "Nothing was created. An update may fix it.",
        actions: ["retry", "copy_details"],
      };
    case "unexpected":
      return {
        title: "Friends hit a problem",
        detail: "Your workouts are not affected.",
        actions: ["retry", "copy_details"],
      };
  }
}

function closedCopy(part: ClosedPart): ErrorCopy {
  switch (part) {
    case "signups":
      return {
        title: "New sign-ups are paused",
        detail: "Nothing was created. Try again another day.",
        actions: ["retry"],
      };
    case "posting":
      return {
        title: "Posting is paused",
        detail: "You can still see your friends. Your workouts are sent when it opens.",
        actions: [],
      };
    case "pictures":
      return {
        title: "Pictures are paused",
        detail: "Your picture stays as it is. Everything else works.",
        actions: [],
      };
    case "everything":
      return {
        title: "Friends is closed for now",
        detail: "Your workouts and stats are not affected.",
        actions: ["retry"],
      };
  }
}

/** Sending the same words again would only fail the same way. */
const NEVER_SENDS: ReadonlySet<FriendsErrorCode> = new Set<FriendsErrorCode>([
  "reply_too_long",
  "reply_rejected",
  "replies_closed",
  "post_gone",
]);

export function canSendLater(error: FriendsError): boolean {
  return !NEVER_SENDS.has(error.code);
}

const NO_CONNECTION: ReadonlySet<FriendsErrorCode> = new Set<FriendsErrorCode>([
  "offline",
  "timeout",
  "server_down",
]);

/**
 * "Delete everything" that did not happen, and will not happen later either. The
 * usual words for being offline say that Friends will catch up. Not with this.
 */
export function notDeletedCopy(error: FriendsError): ErrorCopy {
  const title = "Nothing was deleted";
  if (NO_CONNECTION.has(error.code)) {
    return {
      title,
      detail: "You need a connection for this. Try again when you're connected.",
      actions: ["retry"],
    };
  }
  const usual = errorCopy(error);
  return { ...usual, title, detail: `${usual.title}. ${usual.detail}`.trim() };
}

/** No ID yet, with the key saved already. Nothing goes on by itself here. */
export function notJoinedCopy(error: FriendsError): ErrorCopy {
  const usual = errorCopy(error);
  if (!NO_CONNECTION.has(error.code)) return usual;
  return {
    title: usual.title,
    detail: "Your ID isn't made yet. Try again when you're connected.",
    actions: ["retry"],
  };
}

/** Longer than this is a limit for the whole day, and nobody sits that out. */
const COUNTDOWN_SECONDS = 600;

/** In hours and not "tomorrow": the day it means ends at midnight UTC. */
function aboutHours(seconds: number): string {
  const hours = Math.round(seconds / 3600);
  if (hours < 1) return "less than an hour";
  return hours === 1 ? "about an hour" : `about ${hours} hours`;
}

/**
 * keys_damaged, with a key that has just been used. It is not about this device
 * then: the list the others share can't be read, and joining them could put a
 * worse one in its place. The usual words would ask for the same key again.
 */
export const LIST_UNREADABLE_COPY: ErrorCopy = {
  title: "Your list of friends can't be read",
  detail: "Without your other devices you can still get back in. You may have to add some friends again, and your ID may be a new one.",
  actions: ["restore_alone"],
};

/** A picture_rejected we know the cause of, and the way round it. */
export const HEIC_COPY: ErrorCopy = {
  title: "This device can't open that kind of photo",
  detail: "It's an iPhone HEIC file. A screenshot of it works.",
  actions: ["choose_picture"],
};

/** Problems that leave nothing on the page to use until they are dealt with. */
const BLOCKING: ReadonlySet<FriendsErrorCode> = new Set<FriendsErrorCode>([
  "storage_unavailable",
  "keys_missing",
  "keys_damaged",
  "account_gone",
  "signed_out",
  "opened_elsewhere",
  "device_unsupported",
]);

/** Problems whose answer is the recovery key. */
export function bringsBack(error: FriendsError): boolean {
  return errorCopy(error).actions.includes("restore");
}

export function blocksPage(error: FriendsError): boolean {
  return BLOCKING.has(error.code);
}
