# D.O.M.S

**D**elayed **O**nset **M**uscle **S**oreness. An opinionated, mobile-first workout tracker for Obsidian.

Most workout apps optimise for logging detail. This one optimises for **showing up**. No weights, no reps, no PRs, no exercise names in the log. Just sets per muscle group, and whether you completed your week.

Your training history is plain markdown in your own vault. If this plugin disappears tomorrow, your data is still readable, queryable, and yours.

---

## What it does

**Week**: your routine as a set of slots, and how many days you have trained. A day counts once you log any workout on it. Your routine only sets how many days make a complete week, so if your shoulder hurts and you do rehab in place of push, the day still counts and your streak carries on. The push stays on the page as a slot you have not filled, and two workouts in one day are still one day.

Tap a slot, count your sets as you go, log it. One tap logs the whole session as planned if you did exactly that. Trained something the session doesn't list? Tap **+** to add any body part or activity (abs after push day, a bike ride home) and it logs in the same note. Until you count one of the day's own body parts, the button logs the whole plan plus what you added; after that it logs exactly what you counted. It always says how many sets that is.

Counting is saved as you go, from the first thing you pick. Put your phone away between sets, switch to another note, come back tomorrow. The workout is still there, marked **In progress**, with its date if it is for another day, and with **Continue** and **Discard**. Nothing reaches your log until you commit it, so undo stays a single deleted file, and it gives you your counting back.

Forgot yesterday? Every logging screen carries a date, so you can put the session on the day it actually happened. **Log a custom workout**, the last button on the Week tab, covers anything your routine didn't ask for: a missed session, an extra one, a hike, a game of pickleball, or lifting and a game together. Say what kind it was, pick as many body parts and activities as you like, set the sets and times, and log it as one workout; change the date in the header if it wasn't today. Backdating reaches 30 days, and a backdated session counts fully toward that week's totals, completion and streak.

**Stats**: pick a time range, **MTD**, **YTD** or **All time**. It opens on the current year every time. Under it, your current and best week streak with your sessions and total sets, then a month-by-month activity calendar, your main lifts, and your training: your **top 5** body parts by sets, your **bottom 5** with how long ago you last trained each, and **View all records** for the rest, from rehab to runs to pickleball. Last comes **this week's sets** for each body part against what your routine asks of it, as a bar you can watch move. Your streak, the calendar and this week never change with the range, so a new year starts your totals fresh and leaves your streak alone.

**Ideas**: a browsable exercise library across 20 categories, with technique videos. Sorted by body region, the same way as Rehab, and collapsed by default, so it opens as a short list rather than a wall of tabs.

**Rehab**: physio-style strengthening for the small stabilising muscles that heavy lifts under-train. Rotator cuff, shoulder blades, hips, adductors, knees, shins, ankles, feet, wrists and more. With [Friends](#friends) on, Rehab is a section at the bottom of Ideas, and Friends gets the tab.

---

## Choose your routine

| Routine | Week | Sets |
| --- | --- | --- |
| **Three days a week** *(default)* | Upper · Lower · Full body | ~49 |
| **Upper / lower, five days** | Upper ×2 · Lower ×2 · Cardio | ~64 |
| **Push / pull / legs, seven days** | Push ×2 · Pull ×2 · Legs ×2 · Cardio | ~132 |
| **Powerlifting, seven days** | Bench ×2 · Pull ×2 · Squat · Deadlift · Cardio | ~86 |
| **Custom** | Nothing prescribed, you set the number | your call |

On **Custom** nothing is prescribed. Start from a ready-made day, build each session from what you actually did, or save the ones you repeat: **Save as a day** on any workout, or **Edit | Add** beside your days, where you can also change, rename, reorder, copy and delete them. A saved day works like any other: tap it, count toward its goals, or log it as planned in two taps. Deleting one leaves the workouts you logged with it alone. Set your own number of days a week in settings, from one to seven. As on every other routine, any workout makes its day count, and extra days are a bonus that never raises the bar.

Weekly volume targets are **derived from whichever routine you pick**, never hardcoded, so a perfectly executed week never reads as a failure. Push / pull / legs is sized so every tracked body part lands on twelve sets a week: six gym days should deliver more than three.

Body parts that carry a target are the ones a routine is built around. Abs and rehab work don't: they're logged and counted the same way, and show up in your stats as sets done, but no bar ever tells you that you owe rotator cuff work. Finer ones, such as rear delts, traps or upper chest, are logged under their own name and fill the bar of the body part they belong to.

Not on the list? Add your own body part or activity from the search, or under **Your body parts** and **Your activities** in the picker. Renaming one later changes what it is called on screen, never what your notes say.

Each session records the routine you were following at the time, so switching later leaves your past weeks judged by what you actually did.

---

## Main lift tracking

**Powerlifting** is push, pull and legs with the three competition lifts written into it. Each lift gets a heavy day and a lighter second one across the week: bench on both push days, the squat heavy on one leg day and moderate on the other, the deadlift heavy on one and RDLs or speed pulls on the other.

It is the only routine that goes beyond sets. Squat, bench press and deadlift each log the weight on the bar for every set, in the order you did them. Still no reps, because sets are what this app counts. Just the one extra number a main lift needs.

Those sets count toward your muscle volume exactly like any other set, so targets and the calendar keep working without a second system to reconcile. The weights get their own read-out on the **Stats** tab: your PR and how far it is from your goal, which are always all time, then a chart of your top set, your average weight per set and total sets logged, over the time range you picked.

**Settings → Plan** picks pounds or kilograms and holds a goal per lift. Every session note stamps the unit it was written in, so changing the unit later never touches a number you already logged: your stats and goals are converted to the unit you use now. A goal is optional: leave it empty and the card simply says so.

## Cardio and duration

Cardio, and any other activity (a hike, a game of basketball), makes its day count like any other, on its own or alongside sets. Each can carry how long it took: 20, 30, 45, 60 or 90 minutes, or a number of your own. That is optional everywhere.

Duration feeds the same intensity reading sets do: a day is scored by whichever is heavier, its set count or its time on the clock, so a two hour hike no longer paints the same faint square on the month calendar as a ten minute walk.

## Changing routine

Each session records the routine you were following at the time, so switching later leaves past weeks judged by what you actually did. Switching mid-week offers to hold off until the next one starts. Switch right away and the days you trained still count, but the slots change under you, and the week keeps its old number of days until most of its workouts are logged under the new routine.

## Your data

One markdown note per session, in a folder you choose:

```markdown
---
doms: session
date: 2026-07-30
week: 2026-W31
template: lower
plan: three-day
slot: required
sets:
  quads: 5
  hamstrings: 4
  glutes: 4
  calves: 3
total_sets: 16
---

Felt strong. Knee twinge on the last set of extensions.
```

Flat frontmatter, so Dataview and Bases can query your training history without the plugin. Your notes below the frontmatter are never touched.

Activities add `activity` and `minutes`. A workout with more than one keeps those two, as the first activity and the total time, and lists them all beside it, with `0` for one you didn't time:

```yaml
activity: Walk
minutes: 90
activities:
  Walk: 30
  Yoga: 60
```

---

## Friends

*Optional, and off until you turn it on.*

Train alongside up to 15 people you know. Turn it on under **Settings → D.O.M.S → Friends**, pick a name, and send your ID to a friend. Once one of you accepts the other's request, you see each other's workouts, streaks and quotes, and can reply or react. Nobody can look you up. They need your ID, and you decide who gets in.

- **Friends see** the workouts you share, with body parts, sets, minutes and any names you typed yourself. They see quotes, your name and picture, your streak and best streak, how many workouts you logged this month, and the last day you trained. Lift weights only if you switch that on.
- **Friends don't see** what you log under Rehab, or the text of your notes. Rehab does count in your number of workouts, so somebody who sees everything else you do could guess.
- **You choose per workout.** A "Share with friends" switch sits above the button that logs it. Your streak and number of workouts go to your friends either way, for as long as Friends is on.
- **Your recovery key is saved for you,** in the note `Friends recovery key.md` in your D.O.M.S folder. It brings your friends back on a new phone and adds another device, and you can copy it in the settings. Whoever can open your vault can read it and use your account, also when the vault is synced, shared or published, or on a lost phone that isn't locked. If you'd rather not have that, save the key somewhere else and delete the note. If a key gets into the wrong hands, choose **Delete everything** and start a new account.

There are no notifications. The number on the **Friends** tab says how much is new: posts, replies and reactions to yours, and friend requests. The card on **Stats** says the same in words.

### What Friends connects to

- **Network use.** Until you turn Friends on, the plugin makes no network requests. The first one goes out when you create your ID or bring back an account you already had. While Friends is on, it asks for news when you open D.O.M.S, by itself at most every 15 minutes and 16 times a day, all your devices together. It also connects when you open Friends, do something in it or share a workout, and when something is still waiting to be sent. It connects to one address, `api.doms.fans`, a server run by SirHobby, who makes this plugin. The server passes requests and posts between you and your friends. What you share is encrypted on your device before it is sent, by code in this repository, so the server can't read your posts. It does see your IP address, which accounts are friends, when something is sent, and whether it is a post, a reply or a reaction.
- **An account.** Friends needs one, and nothing else in the plugin does. It is free, and made without an email address, phone number or password.
- **Daily totals (server-side telemetry).** The server counts how many accounts there are and how many were active, how many calls it answered, how many failed, and how much of the free plan is used. When at least five people are behind a number, it also keeps how many of them did each kind of thing and how often, how often a limit was reached, how many joined or left, how many friends they have, how much space they use, how many have a picture, the busy hours, how fast the answers were, and the version they use. Nothing in it says who. The plugin itself sends no usage data.
- **On your device.** Your device's keys and your copy of the feed are kept in Obsidian's own storage. Your recovery key is a note in your vault, and goes wherever your vault goes. The plugin's settings hold a fingerprint of the key, to tell your note from one somebody else put there. It can't be turned back into the key. A program or plugin that can read all these files can copy your keys.
- **Closed source.** Everything that runs on your device is in this repository. The code of the server is not public.

What is kept, for how long, and how to delete it is in the [privacy policy](https://doms.fans/privacy). Turning Friends off stops the plugin from connecting but keeps your account, and so does uninstalling the plugin. To remove it, choose **Delete everything** in your Friends profile first. Questions: hello@doms.fans

---

## Widgets

Three blocks you can embed in any note. They are **in-note widgets, not home screen widgets**. Obsidian's mobile apps ship a fixed set of OS widgets and there is no API for a plugin to add to it. For a home screen tap, see [One tap from your home screen](#one-tap-from-your-home-screen) below.

Each has an "Insert …" command, so you do not have to type the fence by hand: open the command palette in a note and search for `D.O.M.S: Insert`.

**Activity**: days trained this month.

````markdown
```doms-activity
view: calendar
```
````

`view: dots` for a compact version, `summary: false` to hide the count.

**Quote of the day**: one line, the same all day, no repaint flicker.

````markdown
```doms-quote
category: stoicism
```
````

Categories: `lifting`, `combat`, `anime`, `games`, `philosophy`, `fake`. Omit for any. The fake ones are jokes: nobody said them.

**Quick log**: a big button straight to the logging screen.

````markdown
```doms-log
session: upper
```
````

Unrecognised options fall back to the default rather than breaking your note.

### One tap from your home screen

The plugin registers a URL scheme, so an Apple Shortcut or Android shortcut can jump straight to logging:

```
obsidian://doms?action=log&session=upper
```

`session` can be any workout: a routine's day, `cardio`, `custom`, or `other` to go straight to picking an activity. A day you saved goes by its id, which is what its notes say after `template:`.

There's also a **Quick log a session** command, which you can add to the Obsidian mobile toolbar to reach it from anywhere in the app.

*Honest limitation:* the shortcut still cold-launches Obsidian. It gets you one tap from your home screen to the logging screen. It can't log in the background. No plugin can.

---

## Appearance

D.O.M.S looks like your Obsidian theme by default. Under **Theme** in the plugin's settings there are five themes of its own, **Neon**, **8-bit**, **Arcade**, **Iron** and **Cold plunge**, each with a dark and a light version that follows Obsidian's mode. Or pick just a color: there are six. Popups, the date picker and the widgets wear your choice too. The block-letter titles can be switched off or resized.

Everything is scoped to the plugin, so a theme can never leak into the rest of your vault. To style it yourself, target:

```css
.doms-view { --doms-accent: #yourcolour; }
```

For a celebration with your own images, point **Settings → Celebration** at a vault folder of png, jpg or gif files.

---

## Installing

**From Obsidian**: Settings → Community plugins → Browse → search "D.O.M.S".

**Manually**: download `main.js`, `manifest.json` and `styles.css` from the [latest release](../../releases/latest) into `<vault>/.obsidian/plugins/doms/`, then enable it in Settings → Community plugins.

Works on desktop and mobile. No internet connection required, except for [Friends](#friends).

---

## Getting started

1. Open D.O.M.S from the ribbon icon or the command palette
2. Pick your routine in **Settings → Plan** (three days a week is the default)
3. Tap a slot on the **Week** tab and log your first session
4. On **Ideas** or **Rehab**, tap **Add starter content** to seed the exercise library into your vault. It's markdown you own and can edit

---

## Notes on the exercise library

The Ideas and Rehab content is seeded into your vault as markdown notes you own. Add your own entries, delete ones you don't want, or rewrite them entirely. The plugin reads them and never overwrites your edits.

Videos link out to their creators on YouTube. Nothing is embedded or reproduced; every link is attributed on the card.

Rehab is general information, not a substitute for a clinician's guidance. If something is getting worse, get it looked at.

---

## Licence

MIT
