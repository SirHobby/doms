/** Names on the wire. Every call is `POST /v1/<op>` with a signed JSON body. */

export const OPS = [
  "register", // make an account, complete or not at all
  "recover", // fetch what the recovery code opens
  "rekey", // signed by the offline root: add a device, sign the others out, change the code
  "claim", // point a new ID at the account, retiring the old one
  "put", // save what the account's devices share
  "request", // ask someone to be friends
  "cancel", // take that back
  "accept",
  "drop", // decline or unfriend: whatever is there with this person ends
  "post", // a feed item
  "retract", // replace one with its removal. Separate, so it works while posting is paused
  "reply", // write on a post
  "react", // the one reaction you may have on a post, replacing the last
  "unreply", // take back a reply or reaction of yours
  "moderate", // take someone's off a post of yours
  "replies", // open or close replies on a post of yours
  "card", // the one replaceable stats card
  "profile", // the one replaceable name and picture
  "picture", // fetch a friend's picture
  "sync", // fetch everything new
  "delete", // the account and everything in it
] as const;
export type Op = (typeof OPS)[number];

/** How something with a person ends. */
export const ENDINGS = ["decline", "unfriend"] as const;
export type Ending = (typeof ENDINGS)[number];

/**
 * All a caller is ever told about a failure. Deliberately vague: "auth" covers
 * a bad signature, a repeat and an account that does not exist.
 */
export const WIRE_ERRORS = [
  "bad", // malformed
  "auth",
  "out", // this device was signed out by the account's owner
  "clock", // your clock is off, `now` says by how much
  "slow", // over a limit, try again `after` seconds
  "work", // sign-up needs `bits` of proof of work
  "taken", // that ID is in use, make another
  "full", // your own 15 places are taken, or 5 devices
  "gone", // nothing there
  "stale", // someone else changed it first: read again
  "shut", // no more replies on that post
  "upgrade", // this version is too old
  "closed", // switched off by the owner
  "daily", // the hosting allowance is used up until midnight UTC
  "down", // storage trouble or a bug
] as const;
export type WireError = (typeof WIRE_ERRORS)[number];

/** Parts the owner can pause one at a time. "all" pauses everything. */
export const PARTS = ["signups", "posting", "replies", "pictures", "all"] as const;
export type Part = (typeof PARTS)[number];

export function opPath(op: Op): string {
  return `/v1/${op}`;
}
