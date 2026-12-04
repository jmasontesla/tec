# Publishing MinPlay to the App Store and Google Play

This guide takes you from "the code is in GitHub" to "anyone can download MinPlay". It is written for someone
who has never published an app. Work through it top to bottom; each part says how long it usually takes.

You do **not** need a Mac, Xcode or Android Studio. A cloud service called **EAS** (from Expo, the toolkit MinPlay
is built with) builds the iPhone and Android apps for you. You only need a computer that can run a few commands.

---

## The big picture

| Step | What happens | Time |
| --- | --- | --- |
| 1. Accounts | Create Expo, Apple and Google developer accounts | 1 hour of your time, up to a few days waiting for approval |
| 2. Make it yours | Set your app ID, contact email and privacy policy | 30 minutes |
| 3. Set up your computer | Install Node.js, download the code, sign in to Expo | 20 minutes |
| 4. Test on real phones | Build the app and try it at a practice | 1 hour + a practice or scrimmage |
| 5. iPhone: App Store | Upload, fill in the store page, submit for review | 1-2 hours, then usually 1-3 days of review |
| 6. Android: Google Play | Upload, fill in the store page, run the required test, submit | 2 hours, then **about 2-3 weeks** for a new personal account (see Part 6) |

### What it costs

| Item | Cost |
| --- | --- |
| Apple Developer Program | US$99 per year |
| Google Play developer account | US$25 once |
| Expo / EAS | Free plan is enough to start (a limited number of cloud builds per month) |
| A web page for your privacy policy | Free options exist (see Part 2) |

---

## Part 1. Create your accounts

Do these first, because Apple and Google can take a day or more to approve a new account.

1. **Expo** (free): sign up at <https://expo.dev/signup>.
2. **Apple Developer Program** (US$99/year): <https://developer.apple.com/programs/enroll/>.
   - Use an Apple Account that has two-factor authentication turned on.
   - Enroll as an **individual** unless you have a registered company or non-profit. An individual's own name
     is shown as the seller on the App Store. Enrolling as an organization shows the organization's name, but
     needs a D-U-N-S number and takes longer.
3. **Google Play Console** (US$25 once): <https://play.google.com/console/signup>.
   - Choose a **personal** account (just you) or an **organization** account (a registered business or
     non-profit, needs a D-U-N-S number).
   - Google will verify your identity, and for a personal account asks you to confirm you have an Android
     phone by signing in to the Play Console app on it.
   - Important difference: a **new personal account must run a closed test with at least 12 testers for 14
     days** before it may publish to everyone (Part 6 explains how). Organization accounts skip that step.

---

## Part 2. Make the app yours

All of these are small text edits in the `mobile` folder. You can make them on GitHub's website (open the file,
press the pencil icon, edit, "Commit changes") or on your computer.

### 2.1 Choose your app ID (cannot be changed later)

Every app has a permanent ID that looks like a reversed web address. MinPlay ships with a placeholder:
`com.minplaytracker.app`. Pick your own before you build for the first time, for example
`com.yourlastname.minplay` or, if you own `example.org`, `org.example.minplay`.

Rules: lower-case letters, digits and dots only; at least two parts; each part starts with a letter.

In **`mobile/app.json`** change both of these lines to your ID:

```json
"bundleIdentifier": "com.minplaytracker.app",
...
"package": "com.minplaytracker.app",
```

### 2.2 Check the name

The name under the icon is **MinPlay** (`"name"` in `app.json`). Store names must be unique on the App Store, so
search both stores for "MinPlay" first. If the plain name is taken, keep "MinPlay" under the icon and use a
longer store name such as **"MinPlay: Play Count Tracker"** (the store name is typed into the store's website
later, not into the code). If you want a different name altogether, change `"name"` in `app.json` and
`APP_NAME` in `mobile/src/constants/app.ts`.

### 2.3 Add your contact details

Open **`mobile/src/constants/app.ts`** and fill in:

```ts
export const SUPPORT_EMAIL = 'you@example.com';
export const PRIVACY_POLICY_URL = 'https://your-site.example/minplay-privacy';
```

These appear in the app under Settings > About. Tip: create a separate email address for the app (for example a
free Gmail address) rather than using your personal one, because it is shown publicly on both stores.

### 2.4 Put the privacy policy on the web

Both stores require a link to a privacy policy. The text is ready in
[`store/privacy-policy.md`](./store/privacy-policy.md); fill in the three bracketed blanks (your name, email
and date). Then publish it at a public web address. Free ways to do that:

- **Google Sites** (<https://sites.google.com>): new site, paste the text, Publish.
- **GitHub Pages**, if this repository is public: Settings > Pages.
- Any website you already have (a league or team site works).

Put the resulting address into `PRIVACY_POLICY_URL` (2.3). Apple also asks for a **support URL**: a page with a
way to contact you. The same page is fine if it shows your contact email.

---

## Part 3. Set up your computer (one time)

1. Install **Node.js 22 (LTS)** from <https://nodejs.org>.
2. Install **Git** from <https://git-scm.com> (Mac: it is offered automatically the first time you type `git`).
3. Open a terminal (Mac: Terminal; Windows: PowerShell) and download the code:

   ```bash
   git clone https://github.com/<your-github-name>/<this-repository>.git
   cd <this-repository>/mobile
   npm install
   ```

4. Sign in to Expo and connect the project (creates the project on your Expo account and writes its ID into
   `app.json`):

   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```

5. Save that change:

   ```bash
   git add -A
   git commit -m "Connect EAS project"
   git push
   ```

Always run the commands in this guide from inside the `mobile` folder.

Want a quick look at the app first? Run `npx expo start`, then press `w`. It opens in your web browser (camera
features are replaced by "paste a list" there).

---

## Part 4. Test on real phones before you publish

MinPlay was developed and tested as far as is possible without physical phones: the logic has automated tests
and every screen was exercised in a browser. **The camera features (photographing a roster, scanning a team
code), PDF sharing and printing could not be tried on a real device**, and the iPhone and Android packages have
not been compiled yet. Your first build is that test, so please do not skip this part.

### 4.1 Android phone

```bash
npx eas-cli@latest build --platform android --profile preview
```

The first time, answer **Yes** when asked to generate a new Android Keystore (EAS keeps it safe for you). After
10-20 minutes you get a link and QR code. Open it on an Android phone, download the `.apk` file and install it
(Android asks you to allow installing from your browser the first time).

### 4.2 iPhone

Expo Go from the App Store cannot run this version of Expo, so iPhone testing goes through **TestFlight**,
Apple's own test app. This is also the first half of publishing, so nothing is wasted:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

- Sign in with your Apple Developer account when asked (it will send a code to your Apple devices).
- Answer **Yes** to let EAS create the signing certificate, the provisioning profile, and the App Store
  Connect API key, and to create the app in App Store Connect.
- 15-30 minutes later the build appears in **App Store Connect > your app > TestFlight**. Processing by Apple
  takes another 5-20 minutes.
- On your iPhone install the **TestFlight** app, sign in with the same Apple Account, and install MinPlay.
  To invite assistant coaches, add them under TestFlight > Internal Testing (up to 100 people on your team) or
  create an external group with a public link (Apple reviews the first external build, usually within a day).

### 4.3 What to check

Use it for real at a practice or scrimmage. In particular:

- [ ] Create a team; photograph a printed roster; the names and numbers come out right after review.
- [ ] Choose a roster photo or screenshot from your photo library.
- [ ] Show a team code on one phone and scan it with another.
- [ ] Run a whole game: lineups, counting, undo, changing the quarter, marking a player absent.
- [ ] The screen stays on during a game; the phone vibrates on taps (if switched on in Settings).
- [ ] Finish the game; share the PDF report by message or email; print it.
- [ ] Back up from Settings, delete the app, reinstall, restore.
- [ ] Dark mode, a small phone, and a tablet if you have one.
- [ ] Bright sunlight: can you read who still needs plays?

If something is wrong, fix it (or ask for it to be fixed) and build again. Each new build needs no new setup.

---

## Part 5. iPhone: publish on the App Store

Everything here happens at <https://appstoreconnect.apple.com> > **Apps** > MinPlay. The texts to paste are in
[`store/listing.md`](./store/listing.md) and the pictures in [`store/screenshots/`](./store/screenshots/).

1. **App Information**
   - Name and subtitle: from `store/listing.md`.
   - Category: **Sports** (secondary: Utilities).
   - Content rights: the app does not contain third-party content.
   - Age rating: answer the questionnaire (everything is "None"/"No") to get the lowest rating. Do **not**
     choose "Made for Kids": MinPlay is for coaches, not children.
2. **Pricing and Availability**: Free; all countries or just your own.
3. **App Privacy**
   - Privacy Policy URL: your address from Part 2.4.
   - "Data collection": choose **No, we do not collect data from this app**.
4. **The version page ("1.0 Prepare for Submission")**
   - Screenshots: upload the iPhone 6.9" set and the iPad 13" set from `store/screenshots/`.
   - Promotional text, description, keywords, support URL: from `store/listing.md`.
   - Build: press **+** and choose the build you tested in TestFlight.
   - Copyright: e.g. `2026 Your Name`.
   - App Review Information: your name, phone and email. Sign-in required: **No**. Notes: paste the review
     notes from `store/listing.md` (they tell the reviewer how to see the app with sample data).
5. Press **Add for Review**, then **Submit**.

Review usually takes one to three days. If Apple rejects the build they explain why in App Store Connect;
answer in the same place. The most common first-time questions are about what the camera is used for
(scanning a paper roster and QR team codes) and about children's data (none is collected; everything stays on
the device).

When it is approved the app goes live automatically (or on the date you chose).

---

## Part 6. Android: publish on Google Play

Everything here happens at <https://play.google.com/console>.

### 6.1 Create the app

**Create app** > name "MinPlay" (or your store name) > App (not game) > Free > accept the declarations.

### 6.2 Build the store version

```bash
npx eas-cli@latest build --platform android --profile production
```

When it finishes, open the build's page on expo.dev and **download the `.aab` file**.

### 6.3 Upload it to a test track

Play Console > **Testing > Internal testing > Create new release** > upload the `.aab` > Save > Review > Roll out.
The first time, accept **Play App Signing** when asked. Add your own Google address as a tester and open the
"Join on the web" link on your phone to install the app from Play.

(Later you can let EAS upload for you with `npx eas-cli@latest submit --platform android`. That needs a Google
"service account key"; EAS's instructions are at <https://expo.fyi/creating-google-service-account>. Uploading
by hand works just as well.)

### 6.4 Fill in "App content" (Policy > App content)

| Section | Answer |
| --- | --- |
| Privacy policy | Your address from Part 2.4 |
| App access | All functionality is available without special access (no login) |
| Ads | No, the app does not contain ads |
| Content rating | Fill in the questionnaire (category: Utility/Productivity/Other; everything "No") |
| Target audience | **18 and over**. MinPlay is a tool for adult coaches. Do not tick any age group under 13, or Google applies its Families rules |
| Data safety | See the next section |
| Government apps, Financial features, Health, News | No / none |
| Advertising ID | No, the app does not use an advertising ID |

### 6.5 Data safety form

MinPlay itself collects nothing: teams, players and games stay on the phone. The Android version includes
Google's ML Kit (it reads the text in a roster photo and scans QR codes on the device). ML Kit sends Google
some technical diagnostics about itself, so declare that:

- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? **Yes**
- Do you provide a way for users to request that their data is deleted? **No** (nothing is tied to a person; no
  accounts exist)
- Data types:
  - **App info and performance > Diagnostics**: Collected, not shared, processed ephemerally: No, required,
    purpose: **App functionality** and **Analytics**.
  - **Device or other IDs**: Collected, not shared, required, purpose: **App functionality** and **Analytics**.
- Everything else (names, photos, contacts, location, messages, files): **not collected**. Photos are processed
  only on the device and are never sent anywhere.

Google's own guidance for this is at <https://developers.google.com/ml-kit/android-data-disclosure>.

### 6.6 Store listing (Grow > Store presence > Main store listing)

- App name, short description, full description: from `store/listing.md`.
- App icon: `store/play-store-icon-512.png`.
- Feature graphic: `store/play-feature-graphic-1024x500.png`.
- Phone screenshots (and tablet screenshots, optional but recommended): from `store/screenshots/`.
- Category: **Sports**. Contact email: your support address.

### 6.7 The closed test (new personal accounts only)

Google requires new personal developer accounts to prove an app has been tried by real people:

1. **Testing > Closed testing > Create track** (or use the default "Alpha" track) and release the same `.aab`.
2. Add **at least 12 testers** (their Google account email addresses, or a Google Group) and send them the
   opt-in link. Other coaches, assistant coaches and team parents are ideal.
3. All 12 must stay opted in for **14 days in a row**. Ask them to actually use it and tell you what breaks.
4. Then press **Apply for production** on the Dashboard and answer Google's questions about your test.

If you registered as an organization, skip this.

### 6.8 Go live

**Production > Create new release** > add the build from your library > Review release > **Start roll-out to
Production**. Google's review of a new app typically takes a few days (it can take a week or more).

---

## Part 7. Releasing an update later

1. Make the change in the code.
2. Raise the version in `mobile/app.json` (`"version": "1.0.1"`). The internal build numbers are increased
   automatically by EAS.
3. Build and upload:

   ```bash
   npx eas-cli@latest build --platform all --profile production --auto-submit
   ```

   (`--auto-submit` sends the iPhone build to TestFlight, and the Android build to Play's internal track if
   you set up the service account; otherwise upload the new `.aab` by hand as in 6.3.)
4. iPhone: App Store Connect > **+ Version** > choose the new build > Submit. Android: promote the release to
   Production.

Each year: renew the Apple membership, and plan one maintenance update. Both stores regularly raise the minimum
technical level for new uploads, which is met by upgrading the app to the current Expo version.

---

## Good to know

- **Where the data lives.** MinPlay keeps everything in a database on the phone. There is no account and no
  server, which is why it works with no signal at the field, costs nothing to run, and collects no children's
  data. The other side of that: two phones do not sync automatically. Coaches share a roster with a team code
  (QR) or a team file, and move to a new phone with Settings > Back up everything. A league-wide online
  database (every coach and the league office seeing the same live numbers) would be a second project with a
  server, sign-in and running costs.
- **Do not promise league approval.** Describe MinPlay as a counting aid. Your league's rules and official
  sheet still decide. Do not use league names or logos (Pop Warner, Little League and so on are trademarks) in
  the store listing.
- **Keep your signing keys.** EAS stores the Android keystore and the Apple certificates for you. Do not delete
  the Expo project; without those keys you cannot update the app.
- **Charging for the app.** MinPlay is set up as a free app with no purchases. A paid app or in-app purchases
  need extra agreements (tax and banking) in both stores and, for in-app purchases, more code.

## If you get stuck

| Problem | What to do |
| --- | --- |
| `eas` says you are not logged in | `npx eas-cli@latest login` |
| A build fails | Open the build link, read the first red error in the log, and share it with whoever maintains the code |
| "Bundle identifier is not available" | Someone else registered that ID. Choose another (Part 2.1) |
| Apple: "Missing compliance" | Not expected (the app already declares that it uses no special encryption). If asked, answer "None of the algorithms mentioned above" |
| Google: "You need 12 testers" | See 6.7 |
| The free build quota ran out | Wait for the monthly reset or add a paid EAS plan for a month |

Expo's own guides: <https://docs.expo.dev/build/setup/>, <https://docs.expo.dev/submit/ios/>,
<https://docs.expo.dev/submit/android/>.
