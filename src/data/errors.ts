/**
 * What went wrong, for someone who has never heard of errno.
 *
 * A failed write arrives as "EACCES: permission denied, open '/a/very/long/path'".
 * Two of them are worth saying in words, because there is something to be done.
 */
export function plainError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/\b(ENOSPC|EDQUOT)\b|no space left|quota/i.test(message)) {
    return "Not saved. This device is out of space.";
  }
  if (/\b(EACCES|EPERM|EROFS)\b|permission denied|read-only/i.test(message)) {
    return "Not saved. Obsidian is not allowed to write to this vault.";
  }
  return message;
}
