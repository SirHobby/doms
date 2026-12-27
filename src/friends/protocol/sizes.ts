/**
 * Exact lengths on the wire, in one place with no other code, so the server can
 * check them without pulling in anything that encrypts or decrypts.
 */
import { PLAINTEXT_BYTES, SMALL_PLAINTEXT_BYTES } from "./limits";

export const PUBLIC_KEY_BYTES = 65;
export const SIGNATURE_BYTES = 64;
/** AES-GCM. */
export const TAG_BYTES = 16;
export const IV_BYTES = 12;

/** Unpadded base64url. */
const chars = (bytes: number): number => Math.ceil((bytes * 4) / 3);

/** version, HPKE public value, ciphertext, signature */
export const envelopeBytes = (plain: number): number => 1 + PUBLIC_KEY_BYTES + plain + TAG_BYTES + SIGNATURE_BYTES;
export const ENVELOPE_CHARS = chars(envelopeBytes(PLAINTEXT_BYTES));
export const SMALL_ENVELOPE_CHARS = chars(envelopeBytes(SMALL_PLAINTEXT_BYTES));

export const REQUEST_BYTES = IV_BYTES + PLAINTEXT_BYTES + TAG_BYTES;
export const REQUEST_CHARS = chars(REQUEST_BYTES);

/** Encoded picture. 128 x 128 at good quality is 4 to 9 KB. */
export const PICTURE_MAX_BYTES = 12_287;
export const PICTURE_PADDED_BYTES = PICTURE_MAX_BYTES + 1;
export const PICTURE_BLOB_BYTES = IV_BYTES + PICTURE_PADDED_BYTES + TAG_BYTES;
export const PICTURE_CHARS = chars(PICTURE_BLOB_BYTES);

/** The backup that only the recovery code opens. */
export const VAULT_BYTES = 3072;
export const VAULT_CHARS = chars(IV_BYTES + VAULT_BYTES + TAG_BYTES);
/** Shared by the owner's devices: who their friends are, and one per post of theirs. */
export const PEOPLE_BYTES = 16_384;
export const PEOPLE_CHARS = chars(IV_BYTES + PEOPLE_BYTES + TAG_BYTES);
export const RECORD_BYTES = 2304;
export const RECORD_CHARS = chars(IV_BYTES + RECORD_BYTES + TAG_BYTES);

/** 16 random bytes: posts, replies, requests, reading places. */
export const TOKEN_CHARS = 22;
/** 32 bytes: account names, tags, locators, device names, thread keys. */
export const NAME_CHARS = 43;
export const PUBLIC_KEY_CHARS = chars(PUBLIC_KEY_BYTES);
export const SIGNATURE_CHARS = chars(SIGNATURE_BYTES);
