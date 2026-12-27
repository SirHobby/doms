/**
 * Run on the user's own phone before they get an ID.
 *
 * Every step the feature depends on, with fixed answers where there are any, so a
 * browser that gets something subtly wrong is caught here and not after someone
 * has shared an ID that will never work. It uses keys of its own and a place of its
 * own to store them. It never goes near a real account.
 *
 * On failure the user sees one of the agreed codes and a line they can copy to
 * us. The line holds the step, the kind of error and the browser version. It can
 * hold nothing else: it is built from fixed words and digits.
 */
import { loadEpoch, loadRoot, makeDevice, makeEpoch, makeRoot } from "./account";
import { sign, verify } from "./auth";
import { randomBytes, toBase64Url, utf8, type Bytes } from "./bytes";
import type { Cabinet } from "./cabinet";
import { readKeysDoc, writeKeysDoc } from "./documents";
import { open, seal } from "./envelope";
import { FriendsError, type Code } from "./errors";
import { friendIdFor, idSecrets } from "./friend-id";
import { cleanName, nameSkeleton } from "./text";
import { openShared, sealShared } from "./vault";

/** Worked out separately in Python, not by this code. If a phone disagrees, its IDs would not match anyone's. */
export const KNOWN = {
  id: "2WW4-REE6-ZVK4-65G0",
  tag: "IT2taYE4ADNOjDZWFBQ8iccBUOn8xImXndHxVNvytfU",
} as const;

export function knownInputs(): { rootPub: Bytes; salt: Bytes } {
  const fill = (length: number, start: number): Bytes => Uint8Array.from({ length }, (_, i) => (start + i * 7) % 256);
  return { rootPub: fill(65, 4), salt: fill(16, 200) };
}

type Step = "random" | "text" | "keys" | "sign" | "seal" | "id" | "tag" | "store" | "readback";

/** Only a known product name and its version number. Never the raw user agent. */
function engine(): string {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const found = /(?:OS (\d+)[._](\d+)[\d_]* like Mac|(Android) (\d+)|(Electron)\/(\d+))/.exec(agent);
  const chrome = /Chrome\/(\d+)/.exec(agent);
  const webkit = /AppleWebKit\/(\d+)/.exec(agent);
  const os = found === null ? "other" : found[1] !== undefined ? `iOS${found[1]}.${found[2] ?? "0"}` : `${found[3] ?? found[5] ?? ""}${found[4] ?? found[6] ?? ""}`;
  return `${os} chrome=${chrome?.[1] ?? "no"} webkit=${webkit?.[1] ?? "no"}`;
}

function kindOf(error: unknown): string {
  const name = error instanceof Error ? error.name : "none";
  return /^[A-Za-z]{1,40}$/.test(name) ? name : "odd";
}

class Wrong extends Error {
  override name = "WrongAnswer";
}

function expect(ok: boolean): void {
  if (!ok) throw new Wrong();
}

/** Problems with where keys are kept, against problems with this device's cryptography. */
const codeOf = (step: Step): Code => (step === "store" || step === "readback" ? "storage_unavailable" : "device_unsupported");

/** Throws a FriendsError with a diagnostic if anything fails. Leaves nothing behind. */
export async function selfCheck(cabinet: Cabinet): Promise<void> {
  let at: Step = "random";
  try {
    expect(toBase64Url(randomBytes(32)) !== toBase64Url(randomBytes(32)));

    at = "text";
    expect(cleanName(" Zoë\u202e <b>李</b>💪 ") === "Zoë b李b💪" && nameSkeleton("Аlex") === nameSkeleton("alex"));

    at = "keys";
    const root = await loadRoot(await makeRoot());
    const mine = await loadEpoch(await makeEpoch(1, 0, 1));
    const other = await loadEpoch(await makeEpoch(1, 0, 1));
    const doc = await writeKeysDoc(root.key, root.uid, mine);
    const read = await readKeysDoc(root.pub, doc);
    expect(read !== null && toBase64Url(read.signPub) === toBase64Url(mine.signPub));

    at = "sign";
    const device = await makeDevice();
    const signature = await sign(device.key, "check", utf8("hello"));
    expect(signature.length === 64 && (await verify(device.pub, "check", utf8("hello"), signature)));
    expect(!(await verify(device.pub, "check", utf8("hullo"), signature)));

    at = "seal";
    const envelope = await seal("post", { uid: "a", epoch: mine }, { uid: "b", boxPub: other.boxPub }, "hello");
    const writer = { uid: "a", keys: [mine] };
    expect((await open("post", { uid: "b", epochs: [other] }, writer, envelope))?.text === "hello");
    expect((await open("post", { uid: "a", epochs: [mine] }, writer, envelope)) === null);

    at = "id";
    const known = knownInputs();
    expect((await friendIdFor(known.rootPub, known.salt)) === KNOWN.id);
    at = "tag";
    expect((await idSecrets(KNOWN.id)).tag === KNOWN.tag);

    at = "store";
    const back = await cabinet.tryOut({ uid: root.uid, rootPub: root.pub, device, epochs: [mine] });

    at = "readback";
    // Useful after a round trip, and still not something anyone can copy out.
    const again = await sign(back.device.key, "check", utf8("hello"));
    expect(await verify(device.pub, "check", utf8("hello"), again));
    const blob = await sealShared(mine, root.uid, "check", ["hello"], 64);
    expect(JSON.stringify(await openShared(back.epochs, root.uid, "check", blob, 64)) === '["hello"]');
    expect(!back.device.key.extractable && back.epochs.every((epoch) => !epoch.signKey.extractable && !epoch.boxKey.extractable && !epoch.stateKey.extractable));
  } catch (error) {
    throw new FriendsError(codeOf(at), null, `doms-check-2 step=${at} error=${kindOf(error)} on=${engine()}`);
  }
}
