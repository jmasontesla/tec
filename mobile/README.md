# MinPlay

**Count every play. Make sure every kid gets in the game.**

MinPlay is an iPhone and Android app for youth-sports coaches and team parents. Leagues have a _minimum play
rule_ (every player must get at least N plays, innings, quarters or shifts per game) and tracking it on paper on
a sideline is slow and error-prone. MinPlay replaces the paper:

1. **Add the team** – pick a sport, set the minimum, then photograph the paper roster, paste a list, scan another
   coach's team code, or type players in.
2. **Check who is on the field** – tap players on and off, or load a saved lineup (Offense, Defense, a hockey line…).
3. **Tap once after every play** – everyone on the field gets the count. Undo is one tap.
4. **See who still needs to get in** – at a glance, sorted by who needs the most.
5. **Hand in the report** – a PDF or text summary with per-period counts and signature lines.

Works for tackle and flag football, baseball, softball, T-ball, soccer, basketball, volleyball, lacrosse, hockey,
rugby, field hockey, water polo, ultimate, kickball, or any sport you describe yourself. The unit (play, inning,
quarter, shift…), the minimum, the number of players on the field and the periods are all adjustable per team, and
the minimum can be changed for a single game.

Everything is stored on the device. There are no accounts, no servers, no ads and no tracking.

> **Publishing to the App Store and Google Play:** see [PUBLISHING.md](./PUBLISHING.md).

## Run it

Requirements: Node 22.13 or newer.

```bash
cd mobile
npm install
npx expo start
```

- Press `w` to open the app in a web browser (the quickest way to look around; the camera features are replaced
  by "paste a list" there).
- Press `a` for an Android emulator or scan the QR code with Expo Go on an **Android** phone.
- On an **iPhone**, Expo Go from the App Store does not support this Expo version. Use a TestFlight build
  (see PUBLISHING.md) or an iOS simulator on a Mac.
- Reading a roster from a photo uses the app's own native code, so it only works in a real build of the app
  (EAS build / TestFlight / Play), not in Expo Go or the browser.

## Check it

```bash
npm run typecheck      # TypeScript
npm run lint           # ESLint (Expo rules)
npm test               # Jest: data layer, game engine, roster parser, reports (runs against real SQLite)
```

## How it is built

- [Expo](https://expo.dev) SDK 58, React Native 0.88, React 19, TypeScript, Expo Router (file-based routes).
- **Local database:** SQLite through `expo-sqlite`. All reads and writes go through `src/db`.
- **No backend.** Teams move between phones with a QR "team code" or a team file; a full backup file can be
  exported and restored from Settings.
- **Roster scanning:** the system document scanner (through `expo-camera`) takes the picture; a small native
  module in `modules/roster-ocr` reads the text on the device (Apple Vision on iOS, Google ML Kit on Android);
  `src/domain/rosterParser.ts` turns the text into players, and the coach always reviews the list before saving.

```
mobile/
  app.json               app name, icons, permissions, bundle identifiers
  eas.json               build and store-submission profiles (EAS)
  assets/images/         app icon, splash, Android adaptive icon
  modules/roster-ocr/    native text recognition (Swift + Kotlin)
  src/
    app/                 screens (one file per route)
    features/            screen logic and components, grouped by area
    components/          shared UI kit and shared rows / sheets
    db/                  SQLite schema, migrations and repositories
    domain/              pure logic: stats, sport presets, roster parser, reports, share codes, backups
    lib/                 device helpers: files, sharing, scanning, haptics, dates
    state/               settings and theme
    constants/           theme tokens and app constants (name, support email, privacy URL)
  store/                 store listing text, privacy policy, screenshots and graphics
  test-utils/            SQLite test driver for Jest
```

### Screens

| Route | What it is |
| --- | --- |
| `/` | Home: your teams, a game in progress, recent games |
| `/team/new`, `/team/[teamId]/edit` | Create / edit a team and its rule |
| `/team/[teamId]` | Team: roster, games, saved lineups |
| `/team/[teamId]/player/[playerId]` | Add / edit a player |
| `/team/[teamId]/lineup/[lineupId]` | Add / edit a saved lineup |
| `/team/[teamId]/import` | Add players from a photo, a pasted list or a file, with a review step |
| `/team/[teamId]/share` | Share the roster as a team code (QR), a file or text |
| `/scan-qr` | Scan or paste another coach's team code |
| `/game/new` | Start a game: opponent, date, minimum, attendance |
| `/game/[gameId]` | Game day: check players, count, undo |
| `/game/[gameId]/summary` | Result, report, share |
| `/settings` | Preferences, backup / restore, privacy, about |

## Before you publish

- Put your contact email and privacy-policy web address in `src/constants/app.ts`.
- The bundle identifier / Android package in `app.json` is `com.minplaytracker.app`. Change it to one you own
  **before the first store build**; it can never be changed after the app is published.
- Follow [PUBLISHING.md](./PUBLISHING.md).
