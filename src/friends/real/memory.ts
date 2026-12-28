/**
 * What the screens need to remember and the library has no place for: what has
 * been seen, an accept nobody answered, a reply that was not sent.
 *
 * In a database of its own, next to the library's, because that one may only ever
 * be opened the way the library opens it. Never in the vault or in data.json,
 * which travel. Losing it costs a few dots and an unsent reply, so nothing here
 * ever fails out loud.
 */
import { EMPTY_SNAPSHOT, type Sharing, type TrainingStats } from "../client";

export interface UnsentReply {
  /** Made here, and used again when trying again, so it is never there twice. */
  id: string;
  post: string;
  text: string;
  at: number;
  state: "sending" | "failed";
}

/** For each switch, the time of a no in the vault. 0 for none. */
export type Heard = Readonly<Record<keyof Sharing, number>>;

export interface Remembered {
  /** Friends' posts that have been on screen. */
  seen: string[];
  /** Accepted, and no answer came back. */
  checking: string[];
  replies: UnsentReply[];
  /** Taken back before anybody knew whether they had arrived. */
  unwanted: { post: string; id: string }[];
  /** Taken back while Friends was off, when nothing could be told to anyone. */
  unsend: string[];
  /** Taken back, let go and declined here, and the server has not confirmed it. */
  owed: { posts: string[]; friends: string[]; requests: string[] };
  /** The account came back without its list of friends. */
  friendsLost: boolean;
  /**
   * What you share, as the switches have it. Here and not in the settings: those
   * travel with the vault, and whoever else uses it could turn on your weights.
   */
  sharing: Sharing;
  /** The last no in the vault that was known here, for each. */
  heard: Heard;
  /** The account the yes to lift weights is for. Null while there is none. */
  yesOf: string | null;
  /** The fingerprint of the key of the account that is here. */
  keyMark: string | null;
  /** Of the key that was tried last. It is this account's if that turns out to have worked. */
  triedMark: string | null;
  /** Of the key of the account that was deleted here last. Only a confirmed deletion sets it. */
  goneMark: string | null;
  /** Posts that left while there was no friend to get them. */
  toNobody: string[];
  /** The numbers sent last and who got them, so the same ones are not sent again. */
  card: { stats: TrainingStats; to: string[] } | null;
  /** The last streak that was celebrated, and the day that streak began. */
  milestone: { weeks: number; began: number; post: string } | null;
  /**
   * Delete everything was asked for, or is done. It ends in a clean slate: no key
   * here is then what was wanted, and not something to be told about. "forgotten" is
   * the same for this device alone: the account is still there for everybody else.
   */
  leaving: "no" | "asked" | "done" | "forgotten";
  /**
   * Why the account stopped working here. The stored key looks fine, and only the
   * server knows better, so it is kept or the old feed would be back on every start.
   */
  ended: "account_gone" | "signed_out" | null;
  /** How often news was fetched because of something somebody did, on which day. */
  fetched: { day: number; times: number };
  /** How often it was looked for without anybody pressing anything. */
  byItself: { day: number; times: number };
}

export const nothingRemembered = (): Remembered => ({
  seen: [],
  checking: [],
  replies: [],
  unwanted: [],
  unsend: [],
  owed: { posts: [], friends: [], requests: [] },
  friendsLost: false,
  sharing: EMPTY_SNAPSHOT.sharing,
  heard: { workouts: 0, weights: 0 },
  yesOf: null,
  keyMark: null,
  triedMark: null,
  goneMark: null,
  toNobody: [],
  card: null,
  milestone: null,
  leaving: "no",
  ended: null,
  fetched: { day: 0, times: 0 },
  byItself: { day: 0, times: 0 },
});

export interface Memory {
  read(): Promise<Remembered>;
  /** False when the device would not take it. */
  write(what: Remembered): Promise<boolean>;
}

const isEnding = (value: unknown): boolean =>
  value === null || value === "account_gone" || value === "signed_out";

/** Something for workouts and for weights, of the same kind. */
function isBoth(value: unknown, kind: "boolean" | "number"): boolean {
  const { workouts, weights } = { ...(value as Partial<Record<keyof Sharing, unknown>> | null) };
  return typeof workouts === kind && typeof weights === kind;
}

function isOwed(value: unknown): boolean {
  const { posts, friends, requests } = { ...(value as Partial<Remembered["owed"]> | null) };
  return [posts, friends, requests].every((list) => Array.isArray(list));
}

/** Our own file, so this looks for an older or broken one, not for an attack. */
export function readRemembered(text: unknown): Remembered {
  const fresh = nothingRemembered();
  if (typeof text !== "string") return fresh;
  try {
    const stored: unknown = JSON.parse(text);
    if (typeof stored !== "object" || stored === null) return fresh;
    const known = Object.entries(stored).filter(([key, value]) => {
      if (!(key in fresh)) return false;
      const like: unknown = fresh[key as keyof Remembered];
      if (key === "yesOf" || key === "keyMark" || key === "triedMark" || key === "goneMark") return typeof value === "string";
      if (like === null) return key === "ended" ? isEnding(value) : typeof value === "object";
      if (key === "leaving") return value === "asked" || value === "done" || value === "forgotten";
      if (key === "owed") return isOwed(value);
      if (key === "sharing") return isBoth(value, "boolean");
      if (key === "heard") return isBoth(value, "number");
      return typeof value === typeof like && Array.isArray(value) === Array.isArray(like) && value !== null;
    });
    return { ...fresh, ...Object.fromEntries(known) };
  } catch {
    return fresh;
  }
}

const SHELF = "remembered";

export function browserMemory(vault: string): Memory {
  const use = <T>(work: (shelf: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      const failed = () => {
        reject(new Error("no storage"));
      };
      const opening = indexedDB.open(`doms-friends-screens-${vault}`, 1);
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore(SHELF);
      };
      opening.onerror = failed;
      opening.onblocked = failed;
      opening.onsuccess = () => {
        // Closed again each time. iOS drops one that is held open for hours.
        const database = opening.result;
        try {
          const change = database.transaction(SHELF, "readwrite");
          const request = work(change.objectStore(SHELF));
          change.oncomplete = () => {
            database.close();
            resolve(request.result);
          };
          change.onabort = () => {
            database.close();
            failed();
          };
        } catch {
          // A full disk can take the database away between two lines. Nobody is
          // listening for what is thrown in here.
          database.close();
          failed();
        }
      };
    });

  return {
    read: () => use<unknown>((shelf) => shelf.get("all")).then(readRemembered, nothingRemembered),
    write: (what) =>
      use((shelf) => shelf.put(JSON.stringify(what), "all")).then(
        () => true,
        () => false,
      ),
  };
}
