/** The whole public surface. Views need nothing below this line. */
export { newRecoveryCode } from "./crockford";
export { browserCabinet } from "./cabinet";
export type { Cabinet } from "./cabinet";
export { checkDevice, createAccount, FriendsClient, newReplyId, openAccount, restoreAccount } from "./client";
export type { Author, ClientOptions, DeviceView, Me, Person, PostView, Problem, ReplyView, SyncReport, WorkoutView } from "./client";
export { CODES, EXTRA_CODES, FriendsError } from "./errors";
export type { Code } from "./errors";
export { friendIdFromLink, inviteLink, parseFriendId } from "./friend-id";
export type { FriendRequest } from "./handshake";
export { FRIEND_CAP } from "./limits";
export type { HttpRequest, Transport } from "./link";
export { buildCard, buildWorkout, isMilestone, privateNames } from "./payload";
export type { BodyPart, CardPayload, Highlight, Payload, SessionLike, StreakPayload, TypedNames, WorkoutPayload } from "./payload";
export type { DeviceKind } from "./people";
export { preparePicture, showPicture } from "./picture";
export { selfCheck } from "./selfcheck";
export { cleanName, cleanText, CREDIT_LIMITS, FriendText, isEmoji, LABEL_LIMITS, NAME_LIMITS, nameSkeleton, QUOTE_LIMITS, REPLY_LIMITS } from "./text";
export type { DisplayName } from "./text";
