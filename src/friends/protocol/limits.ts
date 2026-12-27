/** Numbers both sides must agree on. Changing one of these is a protocol change. */

export const PROTOCOL_VERSION = 1;

/** The owner's cap. Enforced by the server exactly, and by the client as well. */
export const FRIEND_CAP = 15;

/** Computers and phones signed in to one account. */
export const DEVICE_CAP = 5;
/** What seven digits hold, see nextEpoch. */
export const MAX_EPOCH = 9_999_999;

/**
 * PBKDF2 rounds for a friend ID, both when it is made and when it is looked up.
 * This is what keeps 75 bits out of reach of someone holding the server's
 * database. About 0.1 s on a desktop.
 */
export const ID_ROUNDS = 1_048_576;

/** Every sealed message is padded to this, so its size says nothing. */
export const PLAINTEXT_BYTES = 1536;
/** Reactions hold one emoji. The server knows which calls are reactions anyway. */
export const SMALL_PLAINTEXT_BYTES = 256;

export const POST_TTL_DAYS = 30;
export const REQUEST_TTL_DAYS = 14;

/** Things done without a network are worth sending for this long, and then no longer. */
export const STALE_DAYS = 14;

/** The most a client will parse, and the most sealed messages it takes in one answer. */
export const MAX_REPLY_CHARS = 2_000_000;
export const MAX_ITEMS = 300;

/** The server may ask for this much sign-up work, never more. */
export const MAX_POW_BITS = 22;

export const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;
