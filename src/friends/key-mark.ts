/**
 * The fingerprint of a recovery key.
 *
 * Anybody can put a note into a vault: obsidian://new in a link on any page does it
 * without asking, over an existing one too. So a note is never believed because of what
 * it says. The settings, which no link can write, keep a fingerprint of every key that
 * is really from here, and each device keeps the one of its own account.
 *
 * It opens nothing. The key is random all the way through, so nobody finds it by
 * trying, and with a line of its own in front the fingerprint equals nothing that is
 * sent anywhere: the server can't tell which vault belongs to which account.
 */
import { canonical } from "./friend-id";

const LABEL = "doms-friends/v1/key-note";
const BYTES = 16;

export async function markOf(key: string): Promise<string> {
  const text = new TextEncoder().encode(`${LABEL}\n${canonical(key)}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(hash.slice(0, BYTES), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
