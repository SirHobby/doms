import type { Component } from "obsidian";
import type { FeedPost, FriendsSnapshot, Person } from "../../friends/client";
import type { FriendsPage } from "./page";
import { mountSafely } from "./parts";
import { PostCard } from "./post-card";

/** Everybody whose name can be on the page, which is friends and you. */
export function everyone({ friends, me }: FriendsSnapshot): Person[] {
  return me ? [...friends, me] : [...friends];
}

/**
 * A post with everything that can be done to it, wherever it is shown.
 *
 * One that cannot be drawn says so in its place. It does not take the feed with it,
 * and it does not go missing without a word.
 */
export function feedCard(
  owner: Component,
  host: HTMLElement,
  page: FriendsPage,
  post: FeedPost,
  how: { linkAuthor?: boolean; full?: boolean } = {},
): void {
  const { client } = page.friends;
  const snapshot = client.snapshot();
  const people = everyone(snapshot);
  const author = people.find((person) => person.id === post.author);
  if (!author) return;
  const me = snapshot.me?.id ?? "";
  const mine = post.author === me;
  const { full = false, linkAuthor = true } = how;

  const card = (shown: FeedPost) => () =>
    new PostCard(host, {
      post: shown,
      author,
      me,
      now: Date.now(),
      taps: page.taps,
      full,
      onAuthor:
        mine || !linkAuthor
          ? undefined
          : () => {
              page.go({ screen: "friend", id: author.id });
            },
      onOpen: full
        ? undefined
        : () => {
            page.go({ screen: "post", id: post.id });
          },
      onReact: async (emoji) => {
        await client.react(post.id, emoji);
      },
      onUpdate: () => page.act("update_plugin", () => undefined),
    });
  mountSafely(owner, card(post), (fault) => {
    client.note("post", fault);
    mountSafely(
      owner,
      card({ ...post, body: { kind: "unreadable" }, reactions: [], replies: [] }),
    );
  });
  owner.register(page.drew(host.querySelector<HTMLElement>(":scope > :last-child"), post));
}
