/**
 * Where this device keeps its keys and its copy of everything else.
 *
 * IndexedDB, because it is the only place that stores a CryptoKey as it is. The
 * keys are marked non-extractable, so nothing, this code included, can turn them
 * back into bytes. Another plugin in the same Obsidian can still open the same
 * database and *use* them while it runs. Nothing in here can prevent that.
 *
 * Every save names its owner in the same transaction. When a second window or a
 * reloaded plugin opens the cabinet it becomes the owner, and from then on saves
 * by the first one fail. Two of them can never use the same number twice.
 */
import type { Epoch } from "./account";
import type { Bytes } from "./bytes";

/** Everything secret. Never turned into text. */
export interface KeyRing {
  uid: string;
  rootPub: Bytes;
  device: { id: string; pub: Bytes; key: CryptoKey };
  /** Newest first. */
  epochs: Epoch[];
  /** The root's word for the newest one, as friends get to see it. */
  keysDoc: string;
}

export interface Drawer {
  keys: KeyRing;
  /** See local.ts. */
  state: string;
}

/** Either way it says so by throwing "storage_unavailable" when the device refuses. */
export interface Cabinet {
  /** What is stored, or null. From here on only `owner` may save. */
  take(owner: string): Promise<Drawer | null>;
  /** All or nothing. False when someone else has taken over since. Null empties it. */
  save(owner: string, change: Partial<Drawer> | null): Promise<boolean>;
  /** Writes something elsewhere in the same store, reads it back and removes it. */
  tryOut<T>(sample: T): Promise<T>;
}

const STORE = "friends";

/** `vault` keeps the vaults of one Obsidian apart: they all share one database space. app.appId fits. */
export function browserCabinet(vault: string): Cabinet {
  // Opened for each use and closed again. A connection held for hours is one iOS
  // drops without a word.
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open(`doms-friends-${vault}`, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error("no database"));
      };
      request.onblocked = () => {
        reject(new Error("blocked"));
      };
    });

  /** One transaction. `work` queues requests on it and returns how to read the result once it is all on disk. */
  const run = async <T>(work: (store: IDBObjectStore) => () => T): Promise<T> => {
    const database = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE, "readwrite");
        const result = work(transaction.objectStore(STORE));
        transaction.oncomplete = () => {
          resolve(result());
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error("aborted"));
        };
      });
    } finally {
      database.close();
    }
  };

  return {
    take: (owner) =>
      run((store) => {
        store.put(owner, "owner");
        const keys = store.get("keys");
        const state = store.get("state");
        return () => (keys.result === undefined || typeof state.result !== "string" ? null : { keys: keys.result as KeyRing, state: state.result });
      }),
    save: (owner, change) =>
      run((store) => {
        let mine = false;
        const holder = store.get("owner");
        holder.onsuccess = () => {
          mine = holder.result === owner;
          if (!mine) return;
          if (change === null) {
            store.delete("keys");
            store.delete("state");
            return;
          }
          if (change.keys !== undefined) store.put(change.keys, "keys");
          if (change.state !== undefined) store.put(change.state, "state");
        };
        return () => mine;
      }),
    tryOut: async <T>(sample: T): Promise<T> => {
      await run((store) => {
        store.put(sample, "check");
        return () => undefined;
      });
      return run((store) => {
        const back = store.get("check");
        store.delete("check");
        return () => back.result as T;
      });
    },
  };
}
