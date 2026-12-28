/**
 * The recovery key, saved in a note.
 *
 * It is the only way back into an account, and nobody keeps something safe that
 * they were shown once. So it goes where their workouts are, in words they can
 * read, and travels with the vault to their next device.
 *
 * The note is theirs. It is read when it is needed and nothing else remembers the
 * key: not the settings, not a log, not the clipboard. Edited, moved out of the
 * folder or thrown away, that is how it is from then on.
 */
import type { App, TFile } from "obsidian";
import { normalizeRoot } from "../data/paths";
import { ensureFolder } from "../data/seed-content";
import { filesIn, isKeyNote, KEY_NOTE } from "../data/vault-files";
import { readMarks, type KeyMarks } from "../settings/types";
import type { FriendId } from "./client";
import { canonical, formatFriendId, isFriendId, isRecoveryKey } from "./friend-id";
import { markOf } from "./key-mark";
import { displayText } from "./safe-text";

/** Whose key it is, as the note says. Anybody who can write in the vault can write this. */
export interface KeyOwner {
  name: string;
  id: FriendId | null;
}

export interface KeyNote extends KeyOwner {
  file: TFile;
  /** Null when there is no whole key in it any more. */
  key: string | null;
  /** The fingerprint of that key. */
  mark: string | null;
  /** Word for word what we wrote, with nothing of theirs in it. */
  isAsWritten: boolean;
}

/** As long as a name can be, and then some for what somebody typed over it. */
const MAX_NAME = 60;
/** More people than share a vault. */
const MAX_NOTES = 50;

export function keyNoteText(key: string, { name, id }: KeyOwner): string {
  return [
    "This is your spare key to Friends. New phone, new computer, or locked out? It gets you straight back to your gym crew.",
    "",
    key,
    "",
    ...ownerLines({ name, id }),
    "",
    "Keep this note private. Whoever has the key can use your account.",
    "",
  ].join("\n");
}

function ownerLines({ name, id }: KeyOwner): string[] {
  return [`Name: ${plain(name)}`, ...(id === null ? [] : [`ID: ${formatFriendId(id)}`])];
}

/** A name is only a name here: no link, no tag, nothing in bold. */
function plain(name: string): string {
  return displayText(name, MAX_NAME, "").replace(/[\\`*_[\]<>#|~$%=^!]/g, "\\$&");
}

/** And back. The underscore too, which counts as a letter everywhere else. */
function unescaped(text: string): string {
  return text.replace(/\\([^A-Za-z0-9\s])/g, "$1");
}

/** Forgiving about how the note looks, strict about the key: all of it, or nothing. */
export function readKeyNote(text: string): KeyOwner & { key: string | null } {
  const lines = text.split(/\r?\n/);
  const said = (what: RegExp) => {
    for (const line of lines) {
      const found = what.exec(line)?.[1];
      if (found !== undefined) return found.trim();
    }
    return "";
  };
  const id = canonical(said(/^\W*id\s*:(.*)$/i));
  return {
    key: keyIn(lines),
    name: displayText(unescaped(said(/^\W*name\s*:(.*)$/i)), MAX_NAME, ""),
    id: isFriendId(id) ? id : null,
  };
}

/** On a line of its own, as it was written, or anywhere in one that was added to. */
function keyIn(lines: readonly string[]): string | null {
  for (const line of lines) {
    const inside = line.match(/[0-9a-z]{4}(?:[-\s\u2010-\u2015\u2212]?[0-9a-z]{4}){6}/i)?.[0];
    for (const text of [line, inside ?? ""]) {
      const key = canonical(text);
      if (isRecoveryKey(key)) return formatFriendId(key);
    }
  }
  return null;
}

/** A key that is in the vault, however many notes have it. */
export interface FoundKey extends KeyOwner {
  key: string;
  /** Written by this plugin, here or on another device with these settings. */
  isOurs: boolean;
}

/**
 * The note of the account on this device. "not ours" says that it is, and has another
 * key in it: somebody wrote over it, or put it there.
 */
export type MyKeyNote =
  | { is: "ours"; key: string; file: TFile }
  | { is: "not ours"; file: TFile }
  | { is: "damaged"; file: TFile }
  | { is: "none" };

/** Where the fingerprints are kept, which is nowhere a link can write. */
export interface MarkBook {
  read: () => KeyMarks;
  write: (marks: KeyMarks) => Promise<unknown>;
}

export class KeyNotes {
  constructor(
    private readonly app: App,
    private readonly rootFolder: () => string,
    private readonly book: MarkBook,
  ) {}

  /** Whether a key opens an account, as far as is known here. Once deleted is for good. */
  async note(mark: string, opens: boolean): Promise<void> {
    const marks = this.book.read();
    if (marks[mark] === opens || marks[mark] === false) return;
    await this.book.write(readMarks({ ...marks, [mark]: opens }));
  }

  /** Every key once, the ones that are really from here first. */
  async found(): Promise<FoundKey[]> {
    const marks = this.book.read();
    const keys = new Map<string, FoundKey>();
    for (const { key, mark, name, id } of await this.all()) {
      if (key === null || mark === null) continue;
      const there = keys.get(key);
      // Of two copies the one that says more.
      if (!there || (there.id === null && id !== null)) keys.set(key, { key, name, id, isOurs: marks[mark] === true });
    }
    return [...keys.values()].sort((a, b) => Number(b.isOurs) - Number(a.isOurs));
  }

  /**
   * By the key and not by what the note says, so that people can edit it as they like,
   * and nobody else can make one look right.
   */
  async mine(me: KeyOwner, mark: string | null): Promise<MyKeyNote> {
    const notes = await this.all();
    const ours = notes.find((note) => note.mark !== null && note.mark === mark);
    if (ours?.key) return { is: "ours", key: ours.key, file: ours.file };
    const claims = notes.filter((note) => note.id !== null && note.id === me.id);
    const other = claims.find((note) => note.key !== null);
    if (other) return { is: "not ours", file: other.file };
    const damaged = claims[0] ?? notes.find((note) => note.key === null && note.id === null && isNamed(note, me));
    return damaged ? { is: "damaged", file: damaged.file } : { is: "none" };
  }

  /**
   * For an account from before there were fingerprints: the key in the note about it, if
   * there is only one that says so. With two of them nobody can tell which is right,
   * unless another device knew one and the settings came from there.
   */
  async claimed(id: FriendId): Promise<string | null> {
    const book = this.book.read();
    const all = new Set((await this.all()).flatMap((note) => (note.id === id && note.mark ? [note.mark] : [])));
    const known = [...all].filter((mark) => book[mark] === true);
    // The settings know keys, and none of these. So this device has forgotten its own,
    // which one failed read is enough for, and what is in the note was put there.
    if (known.length === 0 && Object.values(book).includes(true)) return null;
    const [mark, another] = known.length > 0 ? known : [...all];
    return another === undefined ? (mark ?? null) : null;
  }

  /** Every note with a key in it, and every one that had one. Only looks in our folder. */
  async all(): Promise<KeyNote[]> {
    const files = filesIn(this.app, normalizeRoot(this.rootFolder()), "md")
      .filter(isKeyNote)
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, MAX_NOTES);
    const notes = await Promise.all(files.map((file) => this.read(file)));
    return notes.filter((note) => note !== null);
  }

  private async read(file: TFile): Promise<KeyNote | null> {
    try {
      // Not the cached one: it may have been edited in another app a moment ago.
      const text = await this.app.vault.read(file);
      const said = readKeyNote(text);
      const { key } = said;
      const same = (one: string) => one.replace(/\s+/g, " ").trim();
      const isAsWritten = key !== null && same(text) === same(keyNoteText(key, said));
      return { file, ...said, mark: key === null ? null : await markOf(key), isAsWritten };
    } catch {
      return null;
    }
  }

  /**
   * Writes the key down, and has seen it there when it returns. Throws if that did
   * not work, so that no account is ever made whose key is nowhere. Says what the
   * note is called.
   */
  async save(key: string, owner: KeyOwner): Promise<string> {
    // First, so that a join that is cut off here leaves a note that is known as ours.
    // If that can't be written, the note says so itself in a moment.
    await this.note(await markOf(key), true).catch(() => undefined);
    const there = (await this.all()).find((note) => note.key === key);
    if (there) {
      await this.describe(key, owner);
      return there.file.basename;
    }
    const root = normalizeRoot(this.rootFolder());
    await ensureFolder(this.app, root);
    const path = await this.freePath(root, owner.name);
    const file = await this.app.vault.create(path, keyNoteText(key, owner));
    if (readKeyNote(await this.app.vault.read(file)).key !== key) throw new Error("not saved");
    return file.basename;
  }

  /** Never one that is taken, whatever is in it. The second person's has their name. */
  private async freePath(root: string, name: string): Promise<string> {
    const { vault } = this.app;
    const words = displayText(name, MAX_NAME, "")
      .replace(/[\\/:*?"<>|#^[\]%.]/g, " ")
      .replace(/ +/g, " ")
      .trim();
    const named = words === "" ? KEY_NOTE : `${KEY_NOTE} ${words}`;
    const names = [KEY_NOTE, named, ...Array.from({ length: MAX_NOTES }, (_, n) => `${named} ${n + 2}`)];
    for (const one of names) {
      const path = `${root}/${one}.md`;
      if (!vault.getAbstractFileByPath(path) && !(await vault.adapter.exists(path))) return path;
    }
    throw new Error("no name left");
  }

  /** Whose it is, where the note says so already. A line that was taken out stays out. */
  async describe(key: string, owner: KeyOwner): Promise<void> {
    const note = (await this.all()).find((one) => one.key === key);
    if (note) await this.rewrite(note, owner);
  }

  /**
   * Joining was cut off after the account was made and before its ID was in the note.
   * The connection has finished it since, and the note says so now. Not where somebody
   * has been in it: a line that was taken out stays out.
   */
  async finish(mark: string, me: KeyOwner): Promise<void> {
    for (const note of await this.all()) {
      if (note.mark === mark && note.id === null && note.isAsWritten) await this.rewrite(note, me);
    }
  }

  /** After a new name or a new ID. Only in a note with this account's own key. */
  async follow(mark: string, now: KeyOwner): Promise<void> {
    for (const note of await this.all()) {
      if (note.mark === mark) await this.rewrite(note, now);
    }
  }

  private async rewrite(note: KeyNote, owner: KeyOwner): Promise<void> {
    if (note.name === displayText(owner.name, MAX_NAME, "") && note.id === owner.id) return;
    await this.app.vault.process(note.file, (text) => withOwner(text, owner));
  }

  /**
   * The only way a key note is ever thrown away: they have just deleted this very
   * account here, and the server said it is gone. Never call it for anything less. A
   * note too many costs nothing, and a lost one costs an account.
   *
   * So not one without this ID or with another key in it, which may be somebody else's,
   * and not one with a word of theirs in it. To wherever they put what they delete.
   */
  async discardDeleted(id: FriendId, mark: string): Promise<void> {
    for (const note of await this.all()) {
      if (note.id === id && note.mark === mark && note.isAsWritten) await this.app.fileManager.trashFile(note.file);
    }
  }
}

function isNamed(note: KeyOwner, { name }: KeyOwner): boolean {
  return note.name === "" || note.name === displayText(name, MAX_NAME, "");
}

/** Changes the two lines and leaves everything else in the note alone. */
export function withOwner(text: string, owner: KeyOwner): string {
  const [name = "", id] = ownerLines(owner);
  const hasId = ID_LINE.test(text);
  return text
    .replace(ID_LINE, (line, before: string) => (id === undefined ? line : before + id))
    .replace(NAME_LINE, (_line, before: string) =>
      hasId || id === undefined ? before + name : `${before}${name}\n${before}${id}`,
    );
}

/** With whatever is in front of it, such as the dash of a list. */
const NAME_LINE = /^([^\w\n]*)name\s*:.*$/im;
const ID_LINE = /^([^\w\n]*)id\s*:.*$/im;
