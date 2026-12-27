/**
 * Everything the screens can show, one entry each.
 *
 * The tables are typed by what they cover, so a new error code, layout, highlight
 * or kind of post does not compile until there is a way to look at it.
 */
import type { Route } from "../view/friends/page";
import type {
  ClosedPart,
  FeedPost,
  Friend,
  FriendId,
  FriendsErrorCode,
  FriendsSnapshot,
  Highlight,
  PostBody,
  SharedWorkout,
} from "./client";
import type { DemoClient } from "./demo-client";
import { OTHER_KEY, PLAYERS, RECOVERY_CODE } from "./demo-client";
import {
  chat,
  DAY,
  demoCheck,
  demoDevices,
  demoFriend,
  demoFriends,
  demoId,
  everydayFeed,
  HOSTILE,
  ME,
  monthOfPosts,
  post,
  reply,
  SAMPLE_WORKOUTS,
  stranger,
  TYPED_WORKOUTS,
  workoutPost,
} from "./demo-people";
import type { WorkoutLayout } from "./feed";
import { formatFriendId } from "./friend-id";

export interface Demo {
  client: DemoClient;
  /** Every call throws, or is never answered. */
  sabotage: (how: "throw" | "hang") => void;
}

export interface Scenario {
  label: string;
  /** Sets it up, and says where to look at it. */
  show: (demo: Demo) => Route | "stats" | "week";
  /** Friends is off here. */
  off?: boolean;
  /** Notes with a recovery key that are in the vault, and no others. */
  notes?: readonly { key: string; name: string; id: FriendId | null }[];
  /** The notes came by a link or without the settings, so nothing here knows their keys. */
  areStrange?: boolean;
}

/** Nothing here yet, on somebody's second device. */
const newDevice = ({ client }: Demo): Route => {
  client.reset({ account: "none", me: null, updatedAt: null });
  return { screen: "welcome" };
};
const HOME: Route = { screen: "home" };
const EDIT_ME: Route = { screen: "me", edit: true };
const FRIEND = demoId(0);

const usual = (over: Partial<FriendsSnapshot> = {}): Partial<FriendsSnapshot> => ({
  friends: demoFriends(13),
  posts: everydayFeed(),
  ...over,
});

/** The usual people, with one post. */
const withPost = (
  label: string,
  make: () => FeedPost,
  open = false,
): Scenario => ({
  label,
  show: ({ client }) => {
    const first = make();
    client.reset(usual({ posts: [first] }));
    return open ? { screen: "post", id: first.id } : HOME;
  },
});

const s = SAMPLE_WORKOUTS;
const POSTS: Record<WorkoutLayout, Scenario> = {
  plan: withPost("A planned workout", () => workoutPost(FRIEND, s.plan)),
  lifts: withPost("Main lifts with weights", () => workoutPost(FRIEND, s.lifts)),
  cardio: withPost("Cardio", () => workoutPost(FRIEND, s.cardio)),
  activity: withPost("Pickleball", () => workoutPost(FRIEND, s.activity)),
  mixed: withPost("Body parts and an activity", () => workoutPost(FRIEND, s.mixed)),
  custom: withPost("A custom workout", () => workoutPost(FRIEND, s.custom)),
  single: withPost("One body part", () => workoutPost(FRIEND, s.single)),
  long: withPost("Twelve body parts", () => workoutPost(FRIEND, s.long)),
  activities: withPost("Three activities", () => workoutPost(FRIEND, s.activities)),
};

/** Words people typed, in every place a workout can have them. */
const TYPED: Record<keyof typeof TYPED_WORKOUTS, Scenario> = {
  day: withPost("A day they named", () => workoutPost(FRIEND, TYPED_WORKOUTS.day)),
  activity: withPost("An activity they typed", () => workoutPost(FRIEND, TYPED_WORKOUTS.activity)),
  many: withPost("Five activities, two not timed", () => workoutPost(FRIEND, TYPED_WORKOUTS.many)),
  added: withPost("Push, then a bike ride", () => workoutPost(FRIEND, TYPED_WORKOUTS.added)),
  long: withPost("Very long names", () => workoutPost(FRIEND, TYPED_WORKOUTS.long)),
  emoji: withPost("Names with emoji", () => workoutPost(FRIEND, TYPED_WORKOUTS.emoji)),
  rtl: withPost("Names written right to left", () => workoutPost(FRIEND, TYPED_WORKOUTS.rtl)),
};

const celebrating = (label: string, shared: SharedWorkout, highlight: Highlight) =>
  withPost(label, () => workoutPost(FRIEND, shared, {}, highlight));

const HIGHLIGHTS: Record<Highlight["kind"], Scenario> = {
  first: celebrating("First workout here", s.plan, { kind: "first" }),
  streak: celebrating("A workout that made it 20 weeks", s.plan, { kind: "streak", weeks: 20 }),
  record: celebrating("A new best lift", s.lifts, { kind: "record", lift: "squat", weight: 245 }),
  week: celebrating("Week completed", s.plan, { kind: "week", days: 7 }),
};

const streak = (weeks: number) =>
  withPost(`${weeks} week streak`, () => post(FRIEND, { kind: "streak", weeks }));

const KINDS: Record<Exclude<PostBody["kind"], "workout" | "streak">, Scenario> = {
  quote: withPost("A shared quote", () =>
    post(FRIEND, { kind: "quote", text: "Nothing compares to squats.", by: "Tom Platz" }),
  ),
  removed: withPost("A post its author removed", () => post(FRIEND, { kind: "removed" })),
  newer: withPost("From a newer version", () => post(FRIEND, { kind: "newer" })),
  unreadable: withPost("Couldn't be opened", () => post(FRIEND, { kind: "unreadable" })),
};

const repliesTo = (label: string, count: number): Scenario =>
  withPost(
    label,
    () =>
      workoutPost(FRIEND, s.plan, {
        replies: chat([demoId(1), demoId(2), ME.id, demoId(6)], count),
      }),
    true,
  );

const myPost = (over: Partial<FeedPost> = {}): FeedPost =>
  workoutPost(ME.id, s.custom, {
    delivery: "sent",
    replies: chat([demoId(6), demoId(1)], 2),
    ...over,
  });

type SimpleCode = Exclude<FriendsErrorCode, "rate_limited" | "service_closed">;

/** One failing refresh over the usual feed. */
const onRefresh = (label: string, code: SimpleCode): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset(usual({ updatedAt: Date.now() - DAY }));
    client.fail("refresh", { code });
    return HOME;
  },
});

const adding = (
  label: string,
  text: string,
  over: Partial<FriendsSnapshot> = {},
): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset(usual(over));
    return { screen: "add", text };
  },
});

const cannotGoOn = (
  label: string,
  code: "keys_missing" | "keys_damaged" | "account_gone" | "signed_out" | "opened_elsewhere",
): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset({ me: null, problem: { code } });
    client.fail("refresh", { code });
    return HOME;
  },
});

const joining = (
  label: string,
  set: (client: DemoClient) => void,
  screen: "welcome" | "create" = "welcome",
): Scenario => ({
  label,
  off: true,
  show: ({ client }) => {
    client.reset({ account: "none", me: null, updatedAt: null });
    set(client);
    return { screen };
  },
});

const answering = (label: string, code: "reply_rejected" | "replies_closed" | "post_gone"): Scenario => ({
  label,
  show: ({ client }) => {
    const first = workoutPost(FRIEND, s.plan, { replies: chat([demoId(1)], 1) });
    client.reset(usual({ posts: [first] }));
    client.fail("reply", { code });
    return { screen: "post", id: first.id };
  },
});

const editing = (label: string, method: "setPicture" | "setName", code: SimpleCode): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset(usual());
    client.fail(method, { code });
    return EDIT_ME;
  },
});

const restoring = (
  label: string,
  code: "recovery_mistyped" | "recovery_not_found" | "account_exists",
): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset({ me: null, problem: { code: "keys_missing" } });
    client.fail("restore", { code });
    return { screen: "restore" };
  },
});

const typo = (id: FriendId) =>
  formatFriendId(id.slice(0, 5) + (id.charAt(5) === "7" ? "8" : "7") + id.slice(6));

export const ERRORS: Record<FriendsErrorCode, Scenario> = {
  offline: {
    label: "Offline, reading saved posts",
    show: ({ client }) => {
      client.reset(usual({ updatedAt: Date.now() - DAY }));
      client.goOffline();
      return HOME;
    },
  },
  timeout: onRefresh("Took too long", "timeout"),
  server_down: onRefresh("Friends isn't answering", "server_down"),
  daily_limit: onRefresh("Full for today", "daily_limit"),
  clock_wrong: onRefresh("Clock is off", "clock_wrong"),
  update_required: onRefresh("An update fixes this", "update_required"),
  unexpected: onRefresh("Something of ours broke", "unexpected"),
  rate_limited: {
    label: "Too many tries (tap Send)",
    show: ({ client }) => {
      client.reset(usual());
      client.fail("requestFriend", { code: "rate_limited", retryAfterSeconds: 5 });
      return { screen: "add", text: demoId(77) };
    },
  },
  service_closed: {
    label: "Closed altogether",
    show: ({ client }) => {
      client.reset(usual());
      client.fail("refresh", { code: "service_closed", part: "everything" });
      return HOME;
    },
  },
  id_mistyped: adding("An ID with a typo", typo(demoId(77))),
  id_is_mine: adding("Your own ID", formatFriendId(ME.id)),
  already_friends: adding("Somebody you have", formatFriendId(FRIEND)),
  my_list_full: adding("A 16th friend", "", { friends: demoFriends(15) }),
  requests_full: adding("Requests hold the last places", "", {
    friends: demoFriends(13),
    outgoing: [0, 1].map((index) => ({ id: demoId(90 + index), expired: false })),
  }),
  storage_unavailable: joining("Nowhere to save (tap Let's go)", (client) => {
    client.fail("checkDevice", { code: "storage_unavailable" });
  }),
  device_unsupported: joining("This device can't (tap Let's go)", (client) => {
    client.fail("checkDevice", { code: "device_unsupported" });
  }),
  keys_missing: cannotGoOn("No key on this device", "keys_missing"),
  keys_damaged: cannotGoOn("Damaged key", "keys_damaged"),
  account_gone: cannotGoOn("Account deleted elsewhere", "account_gone"),
  signed_out: cannotGoOn("Signed out from another device", "signed_out"),
  recovery_mistyped: restoring("Recovery key with a typo (type anything)", "recovery_mistyped"),
  recovery_not_found: restoring("Recovery key that opens nothing (type anything)", "recovery_not_found"),
  account_exists: restoring("Another account's key (type anything)", "account_exists"),
  too_many_devices: {
    label: "No room for a sixth device (type anything)",
    show: ({ client }) => {
      client.reset({ account: "none", me: null });
      client.takeAnyCode(true);
      return { screen: "restore" };
    },
  },
  wrong_account: {
    label: "Signing out with another key (type anything)",
    show: ({ client }) => {
      client.reset(usual({ devices: demoDevices() }));
      client.takeAnyCode();
      client.fail("signOutOthers", { code: "wrong_account" });
      return { screen: "sign-out" };
    },
  },
  opened_elsewhere: cannotGoOn("Open in another window", "opened_elsewhere"),
  post_gone: answering("Post deleted meanwhile (send one)", "post_gone"),
  nothing_to_share: {
    label: "Nothing in it to share (share one)",
    show: ({ client }) => {
      client.reset(usual());
      client.fail("share", { code: "nothing_to_share" });
      return { screen: "quote" };
    },
  },
  request_gone: {
    label: "A request taken back (tap Accept)",
    show: ({ client }) => {
      client.reset(usual({ incoming: [stranger(0)] }));
      client.fail("acceptRequest", { code: "request_gone" });
      return { screen: "requests" };
    },
  },
  post_unreadable: KINDS.unreadable,
  picture_rejected: editing("Picture refused (choose one)", "setPicture", "picture_rejected"),
  name_rejected: editing("Name refused (save a new one)", "setName", "name_rejected"),
  reply_too_long: {
    label: "A reply that's too long (paste one)",
    show: repliesTo("", 1).show,
  },
  reply_rejected: answering("Reply refused (send one)", "reply_rejected"),
  replies_closed: answering("Replies closed meanwhile (send one)", "replies_closed"),
};

export const CLOSED: Record<ClosedPart, Scenario> = {
  signups: joining(
    "Sign-ups paused (tap Create)",
    (client) => {
      client.change({ closed: ["signups"] });
      client.fail("signUp", { code: "service_closed", part: "signups" });
    },
    "create",
  ),
  posting: {
    label: "Posting paused",
    show: ({ client }) => {
      client.reset(usual({ closed: ["posting"] }));
      return HOME;
    },
  },
  pictures: {
    label: "Pictures paused",
    show: ({ client }) => {
      client.reset(usual({ closed: ["pictures"] }));
      client.fail("setPicture", { code: "service_closed", part: "pictures" });
      return EDIT_ME;
    },
  },
  everything: ERRORS.service_closed,
};

const friendsOnly = (label: string, count: number): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset({ friends: demoFriends(count) });
    return HOME;
  },
});

/** The usual people and posts, on some screen. */
const usualOn = (label: string, where: Route | "stats" | "week"): Scenario => ({
  label,
  show: ({ client }) => {
    client.reset(usual());
    return where;
  },
});

const EMOJI_REPLIES = [
  "\u{1f44d}\u{1f3fb}\u{1f44d}\u{1f3fd}\u{1f44d}\u{1f3ff}",
  "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}\u200d\u{1f466}",
  "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
  "Third set, 1\ufe0f\u20e30\ufe0f\u20e3 reps \u{1f1ef}\u{1f1f5}",
  "Brand new: \u{1faea}\u{1fadf}",
  "أحسنت يا أليكس \u{1f4aa}\u{1f3fd} see you",
];

function nasty({ client }: Demo): Route {
  const friends = HOSTILE.slice(0, 15).map((name, index) => ({
    ...demoFriend(index),
    name,
    lookalike: index % 2 === 0,
    rename: { from: name, seen: index > 3 },
  }));
  const posts = HOSTILE.map((text, index) => {
    const author = demoId(index % 15);
    const answers = {
      replies: [reply(demoId(1), text)],
      reactions: [{ emoji: text, by: demoId(2) }],
    };
    return index % 2 === 0
      ? post(author, { kind: "quote", text, by: text }, answers)
      : workoutPost(
          author,
          {
            ...s.mixed,
            workout: text,
            name: index % 4 === 1 ? text : null,
            activities: [
              { name: text, minutes: 12 },
              { name: text, minutes: Number.NaN },
              { name: text, minutes: null },
            ],
            parts: [{ id: text, label: text, sets: 1e9 }],
            minutes: Number.NaN,
          },
          answers,
        );
  });
  client.reset({
    friends,
    posts,
    incoming: HOSTILE.slice(0, 6).map((name, index) => ({
      ...stranger(index, { lookalike: true }),
      id: demoId(550 + index),
      name,
    })),
  });
  return HOME;
}

export function everyday(client: DemoClient): void {
  client.reset(usual({ incoming: [stranger(0)] }));
}

const EVERYDAY: Record<string, Scenario> = {
  everyday: {
    label: "An everyday feed",
    show: ({ client }) => {
      everyday(client);
      return HOME;
    },
  },
  join: joining("Turning it on", () => undefined),
  nobody: friendsOnly("No friends yet", 0),
  one: {
    label: "One friend",
    show: ({ client }) => {
      client.reset({ friends: demoFriends(1), posts: [workoutPost(FRIEND, s.plan)] });
      return HOME;
    },
  },
  quiet: friendsOnly("Friends, but no posts", 4),
  fifteen: {
    label: "Fifteen friends",
    show: ({ client }) => {
      client.reset(usual({ friends: demoFriends(15) }));
      return { screen: "home", pane: "friends" };
    },
  },
  requests: {
    label: "Requests, one of them expired",
    show: ({ client }) => {
      client.reset(
        usual({
          incoming: [
            stranger(0),
            stranger(1),
            stranger(2, { state: "expired" }),
          ],
          outgoing: [
            { id: demoId(600), expired: false },
            { id: demoId(601), expired: true },
          ],
        }),
      );
      return { screen: "requests" };
    },
  },
  friend: usualOn("A friend's profile", { screen: "friend", id: FRIEND }),
  gone: {
    label: "Removed while you look at them (3 s)",
    show: ({ client }) => {
      client.reset(usual());
      client.later(3_000, () => {
        client.change({ friends: demoFriends(13).filter(({ id }) => id !== FRIEND) });
      });
      return { screen: "friend", id: FRIEND };
    },
  },
  me: {
    label: "Your profile, and your devices",
    show: ({ client }) => {
      client.reset(usual({ devices: demoDevices() }));
      client.takeAnyCode();
      return { screen: "me" };
    },
  },
  write: usualOn("Share a quote", { screen: "quote" }),
};

/** Two of the usual friends, changed. */
const changed = (first: Partial<Friend>, second: Partial<Friend> = {}): Friend[] =>
  demoFriends(6).map((friend, index) => ({
    ...friend,
    ...(index === 0 ? first : index === 3 ? second : {}),
  }));

/** With a Cyrillic letter where the first "a" was. */
const NEARLY_MAYA = "M\u0430ya Okonkwo";

const PEOPLE: Record<string, Scenario> = {
  renamed: {
    label: "Somebody changed their name",
    show: ({ client }) => {
      client.reset(
        usual({
          friends: changed(
            { name: "Maya O.", rename: { from: "Maya Okonkwo", seen: false } },
            {
              name: "T\u03bfmasz Wierzba",
              rename: { from: "Sam Rivers", seen: false },
              lookalike: true,
            },
          ),
        }),
      );
      return HOME;
    },
  },
  lookalike: {
    label: "Somebody who looks like a friend",
    show: ({ client }) => {
      client.reset(
        usual({
          incoming: [stranger(1, { name: NEARLY_MAYA, lookalike: true }), stranger(0)],
        }),
      );
      return { screen: "requests" };
    },
  },
  parting: {
    label: "Letting somebody go (tap Unfriend)",
    show: ({ client }) => {
      client.reset(usual());
      return { screen: "friend", id: FRIEND };
    },
  },
  found: {
    label: "Next device: your key is in the vault",
    off: true,
    notes: [{ key: RECOVERY_CODE, name: ME.name, id: ME.id }],
    show: newDevice,
  },
  foundTwo: {
    label: "Two people use this vault",
    off: true,
    notes: [
      { key: OTHER_KEY, name: "Robin", id: demoId(40) },
      { key: RECOVERY_CODE, name: ME.name, id: ME.id },
    ],
    show: newDevice,
  },
  strange: {
    label: "A key nobody here knows (tap I already use Friends)",
    off: true,
    areStrange: true,
    notes: [{ key: RECOVERY_CODE, name: ME.name, id: ME.id }],
    show: newDevice,
  },
  strangeTwo: {
    label: "Two keys nobody here knows",
    off: true,
    areStrange: true,
    notes: [
      { key: OTHER_KEY, name: "Robin", id: demoId(40) },
      { key: RECOVERY_CODE, name: ME.name, id: ME.id },
    ],
    show: newDevice,
  },
  foundUnused: {
    label: "A key, and the ID was never made (tap Connect)",
    off: true,
    notes: [{ key: RECOVERY_CODE, name: "Alex", id: null }],
    show: (demo) => {
      const where = newDevice(demo);
      demo.client.fail("restore", { code: "recovery_not_found" });
      return where;
    },
  },
  joined: {
    label: "You're in!",
    notes: [{ key: RECOVERY_CODE, name: ME.name, id: ME.id }],
    show: ({ client }) => {
      client.reset({});
      return { screen: "joined", savedAs: "Friends recovery key" };
    },
  },
  badList: {
    label: "The list of friends can't be read (type anything)",
    show: ({ client }) => {
      client.reset({ account: "none", me: null });
      client.takeAnyCode();
      client.hasBadList = true;
      return { screen: "restore" };
    },
  },
  lost: {
    label: "The account came back, the friends did not",
    show: ({ client }) => {
      client.reset({ friendsLost: true });
      return HOME;
    },
  },
  unreachable: {
    label: "A friend who can't be reached",
    show: ({ client }) => {
      client.reset(usual({ friends: changed({ unreachable: true, stats: null }) }));
      return { screen: "home", pane: "friends" };
    },
  },
  checking: {
    label: "Accept, and no answer (tap Accept)",
    show: ({ client }) => {
      client.reset(usual({ incoming: [stranger(0), stranger(2)] }));
      client.loseNextAccept();
      return { screen: "requests" };
    },
  },
  full: {
    label: "Twenty requests, all there is room for",
    show: ({ client }) => {
      client.reset(
        usual({
          incoming: Array.from({ length: 17 }, (_, index) => ({
            ...stranger(index),
            id: demoId(580 + index),
            check: demoCheck(demoId(580 + index)),
            name: `New here ${index + 1}`,
          })),
          unreadableRequests: 3,
        }),
      );
      return { screen: "requests" };
    },
  },
  unreadable: {
    label: "Requests that can't be read",
    show: ({ client }) => {
      client.reset(usual({ incoming: [stranger(0)], unreadableRequests: 3 }));
      return HOME;
    },
  },
  restoring: {
    label: "Coming back on a bad connection (type anything)",
    show: ({ client }) => {
      client.reset({ account: "none", me: null, problem: { code: "keys_missing" } });
      client.restoreBadly();
      client.wait = client.usualWait * 2;
      return { screen: "restore" };
    },
  },
  review: {
    label: "Are these all yours?",
    show: ({ client }) => {
      client.reset(usual({ account: "restored", friends: demoFriends(5) }));
      return { screen: "review" };
    },
  },
};

export const GROUPS: Record<string, Record<string, Scenario>> = {
  Everyday: EVERYDAY,
  Posts: {
    ...POSTS,
    ...KINDS,
    mine: {
      label: "Your own post",
      show: ({ client }) => {
        const first = myPost();
        client.reset(usual({ posts: [first] }));
        return { screen: "post", id: first.id };
      },
    },
  },
  "Names they typed": TYPED,
  "People and devices": PEOPLE,
  Celebrations: {
    ...HIGHLIGHTS,
    weeks5: streak(5),
    weeks10: streak(10),
    weeks20: streak(20),
    weeks30: streak(30),
    weeks52: streak(52),
  },
  Replies: {
    players: {
      label: "Who sees a reply: players A, B and C",
      show: ({ client }) => {
        client.reset();
        const shared = workoutPost(PLAYERS.A.id, s.plan, {
          replies: [reply(PLAYERS.C.id, "Nice work, A!")],
          reactions: [{ emoji: "\u{1f525}", by: PLAYERS.C.id }],
        });
        client.play("B", { ab: true, ac: true, bc: false }, [shared]);
        return { screen: "post", id: shared.id };
      },
    },
    replies0: repliesTo("No replies", 0),
    replies1: repliesTo("One reply", 1),
    replies40: repliesTo("Forty replies", 40),
    closed: withPost(
      "Replies closed by its owner",
      () =>
        workoutPost(FRIEND, s.plan, {
          replies: chat([demoId(1), demoId(2)], 2),
          repliesClosed: true,
        }),
      true,
    ),
    unopened: {
      label: "A reply on your post that won't open",
      show: ({ client }) => {
        const first = myPost();
        client.reset(
          usual({
            posts: [
              { ...first, replies: [...first.replies, reply(null, null)] },
            ],
          }),
        );
        return { screen: "post", id: first.id };
      },
    },
    failed: withPost(
      "A reply that didn't send",
      () =>
        workoutPost(FRIEND, s.plan, {
          replies: [
            ...chat([demoId(1)], 1),
            reply(ME.id, "See you there!", { state: "failed" }),
          ],
        }),
      true,
    ),
    emoji: withPost(
      "Every kind of emoji",
      () =>
        workoutPost(FRIEND, s.plan, {
          reactions: [
            { emoji: "\u{1f44d}\u{1f3ff}", by: demoId(1) },
            {
              emoji: "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
              by: demoId(2),
            },
            { emoji: "not an emoji", by: demoId(3) },
          ],
          replies: EMOJI_REPLIES.map((text, index) => reply(demoId(index + 1), text)),
        }),
      true,
    ),
  },
  Problems: ERRORS,
  "Partly closed": CLOSED,
  "Slow or broken": {
    first: {
      label: "Very first load",
      show: ({ client }) => {
        client.reset({ updatedAt: null });
        client.wait = 2_500;
        return HOME;
      },
    },
    slow: {
      label: "Very slow connection",
      show: ({ client }) => {
        client.reset({ updatedAt: null });
        client.wait = 5_500;
        return HOME;
      },
    },
    unfinished: {
      label: "Deleted while offline",
      show: ({ client }) => {
        client.reset(usual({ pending: { deletions: 1, goodbyes: 1, account: false } }));
        client.cut();
        return HOME;
      },
    },
    leaving: {
      label: "Deleting everything, and no answer",
      show: ({ client }) => {
        client.reset(usual({ pending: { deletions: 0, goodbyes: 0, account: true } }));
        client.cut();
        return HOME;
      },
    },
    queued: {
      label: "A post waiting to send (tap Try again)",
      show: ({ client }) => {
        const waiting = myPost({
          delivery: "waiting",
          at: Date.now() - 60_000,
          replies: [],
        });
        client.reset(usual({ posts: [waiting, ...everydayFeed()] }));
        client.goOffline();
        return HOME;
      },
    },
    crash: {
      label: "Friends crashes",
      show: ({ client, sabotage }) => {
        client.reset(usual());
        sabotage("throw");
        return HOME;
      },
    },
    hang: {
      label: "Friends never answers (6 s)",
      show: ({ client, sabotage }) => {
        client.reset(usual());
        sabotage("hang");
        return HOME;
      },
    },
    month: {
      label: "A whole month of fifteen people",
      show: ({ client }) => {
        client.reset({ friends: demoFriends(15), posts: monthOfPosts() });
        return HOME;
      },
    },
    nasty: { label: "The worst anyone could send", show: nasty },
  },
  "On other tabs": {
    card: usualOn("Stats, with news", "stats"),
    cardAnswer: {
      label: "Stats, somebody answered your workout",
      show: ({ client }) => {
        const [first] = chat([demoId(6)], 1);
        const replies = first ? [{ ...first, isNew: true }] : [];
        client.reset(usual({ posts: [myPost({ replies })] }));
        return "stats";
      },
    },
    cardAnswers: {
      label: "Stats, workouts, replies and reactions",
      show: ({ client }) => {
        const replies = chat([demoId(6), ME.id, demoId(1), demoId(2)], 4).map((reply) => ({ ...reply, isNew: true }));
        const reactions = [{ emoji: "\u{1f4aa}", by: demoId(3), isNew: true }];
        client.reset(usual({ posts: [...everydayFeed(), myPost({ replies, reactions })] }));
        return "stats";
      },
    },
    cardRequest: {
      label: "Stats, a request and no friends",
      show: ({ client }) => {
        client.reset({ incoming: [stranger(0)] });
        return "stats";
      },
    },
    cardSignedOut: {
      label: "Stats, signed out from another device",
      show: ({ client }) => {
        client.reset({ me: null, problem: { code: "signed_out" } });
        client.fail("refresh", { code: "signed_out" });
        return "stats";
      },
    },
    cardNoKey: {
      label: "Stats, on another device already",
      show: ({ client }) => {
        client.reset({ account: "none", me: null });
        return "stats";
      },
    },
    cardUnreadable: {
      label: "Stats, only requests that can't be read",
      show: ({ client }) => {
        client.reset({ unreadableRequests: 3 });
        return "stats";
      },
    },
    cardNone: {
      label: "Stats, nobody yet",
      show: ({ client }) => {
        client.reset();
        return "stats";
      },
    },
    log: usualOn("Log a workout and share it", "week"),
  },
};
