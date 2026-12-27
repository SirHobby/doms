/**
 * Where a friend's words become text.
 *
 * The library hands them over as objects that can only write themselves somewhere
 * as plain text, so that nobody turns them into markup by accident. The screens
 * want strings, and show every one of them through safe-text.ts. This is the one
 * step in between, and nothing else in here may take the words out.
 */
import type { FriendText } from "../protocol";

export function wordsOf(friendText: FriendText): string {
  const page: { textContent: string | null } = { textContent: null };
  friendText.writeTo(page);
  return page.textContent ?? "";
}
