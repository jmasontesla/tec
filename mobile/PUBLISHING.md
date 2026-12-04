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
| 6. Android: Google Play | Upload, fill in the store page, run the required test, submit | 2 hours, then **about four weeks** for a new personal account (see Part 6) |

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
2. **Apple Developer Program** (US$99/year).
   - Easiest way: install the **Apple Developer** app on your iPhone, open the **Account** tab, tap
     **Enroll Now** and follow the steps. It asks for a photo of your driver's license or other government ID
     and takes payment through your Apple Account. (On a computer: <https://developer.apple.com/programs/enroll/>;
     there the credit card must be in your own name.)
   - Your Apple Account needs two-factor authentication turned on.
   - Enroll as an **Individual** unless you have a registered company or non-profit. Enter your real legal
     name, not a nickname or team name: Apple shows it as the seller on the App Store, and anything else delays
     approval. Enrolling as an organization shows the organization's name instead, but needs a D-U-N-S number
     and a website, and takes longer.
   - Approval is often the same day. If you have heard nothing after 24 hours, contact Apple Developer Support.
   - Afterwards sign in once at <https://appstoreconnect.apple.com>, open **Business**, and accept any
     agreement that is waiting. A free app needs **no** paid-apps agreement, tax forms or bank details.
3. **Google Play Console** (US$25 once): <https://play.google.com/console/signup>.
   - Use a Google Account made just for this, with 2-Step Verification turned on.
   - Choose **Yourself** (a personal account) or **An organization** (a registered business or non-profit;
     needs a D-U-N-S number, which can take up to four weeks to get, and a website).
   - Google verifies your identity with a government photo ID and may ask for a proof-of-address document
     (a utility bill or bank statement). Allow a few days.
   - For a personal account you also confirm that you have a real Android phone, by signing in to the
     **Google Play Console** app on it. A borrowed phone is fine.
   - The developer name and contact email you enter are shown publicly on Google Play.
   - Important difference: a **new personal account must run a closed test with at least 12 testers for 14
     days** before it may publish to everyone (Part 6.7 explains how). Organization accounts skip that step.
     Start recruiting testers (other coaches and team parents with Android phones) now.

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

The name under the icon is **MinPlay** (`"name"` in `app.json`). The longer name shown in the stores is
**MinPlay: Minimum Play Tracker**; it is typed into Google's website (Part 6.1) and, for Apple, set as
`appName` in `mobile/eas.json`.

A web search found no app-store app called MinPlay, but the only real test is the store itself, because the
App Store requires every app name to be unique. You find out during your first iPhone upload (Part 4.2), which
creates the app in App Store Connect under that name and so reserves it. If Apple says the name is in use, the
upload still works and you pick another name afterwards in App Store Connect.

Before you spend money on a logo or a web address, also search the free US trademark database
(<https://tmsearch.uspto.gov>) for the word you plan to use.

If you would rather use a different name altogether, change `"name"` in `app.json`, `APP_NAME` in
`mobile/src/constants/app.ts` and `appName` in `eas.json`; nothing else in the code depends on it. Other names
that looked unused when this was written: **MinPlays**, **RosterTally**, **PlayMinder**.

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

Google is tightening this during 2027: phones will increasingly refuse apps that are installed from a file
rather than from Google Play. If the `.apk` will not install, skip ahead to Part 6.1-6.3 and install the app
through Play's **internal testing** instead; that always works and takes a few minutes once the account exists.

### 4.2 iPhone

Expo Go from the App Store cannot run this version of Expo, so iPhone testing goes through **TestFlight**,
Apple's own test app. This is also the first half of publishing, so nothing is wasted:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

- **Do you want to log in to your Apple account?** Yes. Enter your Apple ID and password, then the six-digit
  code Apple sends to your devices. (Your password is only used on your computer to talk to Apple.)
- Say **Yes** each time EAS offers to create something for you: the distribution certificate, the provisioning
  profile, and the App Store Connect API key. EAS also registers your app ID with Apple and creates the app in
  App Store Connect under the name **MinPlay: Minimum Play Tracker** (set in `eas.json` as `appName`; change it
  there first if you chose another name).
- If that name is already taken, EAS says so and adds a few random characters to it. That is harmless: rename
  the app later in App Store Connect > App Information > Name, before you submit it for review.
- 15-30 minutes later the upload finishes. Apple then processes the build for another 5-15 minutes and emails
  you when it is ready to test.
- On your iPhone install the **TestFlight** app, sign in with the same Apple Account, and install MinPlay.
  To invite assistant coaches, add them under TestFlight > Internal Testing (up to 100 people on your team) or
  create an external group with a public link (Apple reviews the first external build, usually within a day).
- Within about 15 minutes of the upload, check your email. A message from App Store Connect about a "missing
  API declaration" or "missing privacy manifest" is not expected; if you get one, pass it to whoever maintains
  the code.

One tidy-up after this first upload: in App Store Connect > your app > App Information, copy the number shown
as **Apple ID** and add it to `eas.json` (inside `"submit" > "production" > "ios"`) as
`"ascAppId": "1234567890"`. Later uploads then need no questions answered.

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
Apple checks that the support page and privacy page really open, so make sure both are live first (Part 2).

### 5.1 App Information

| Field | What to enter |
| --- | --- |
| Name, Subtitle | From `store/listing.md` |
| Primary category | **Sports** (secondary: Utilities) |
| Content Rights | The app does **not** contain, show or access third-party content |
| Digital Goods and Services (only if this section is shown) | Get Started > "Can customers consume digital goods and services in this app?" > **No** |

### 5.2 Age rating

App Information > Age Ratings > **Set Up Age Ratings**. Every answer is **No** or **None**, including the newer
questions about shared location, messaging, user-generated content, advertising and dating. On the last step
("Age Categories and Override") choose **Not Applicable**. The result is **4+**.

Do **not** choose "Made for Kids". MinPlay is a tool for adult coaches, that choice can never be undone, and it
brings extra rules.

### 5.3 App Privacy

1. **Privacy Policy URL**: your address from Part 2.4.
2. **Get Started** > "Do you or your third-party partners collect data from this app?" > **No, we do not
   collect data from this app** > **Save** > **Publish**.

That answer is true for the iPhone app: everything stays on the phone and the app contains no analytics, ads
or accounts. If anyone later adds online sync, accounts, analytics or crash reporting, this answer must be
changed.

### 5.4 Pricing and Availability

- **Price**: Free (US$0.00).
- **Availability**: all countries, or only your own. Starting with the United States (and Canada) is a
  sensible choice for an English-only app about North American youth leagues; you can add countries later.
- On the same page, **untick** "Make this app available" under *iPhone and iPad Apps on Apple Silicon Mac*
  and "Make this app available on Apple Vision Pro". Both are switched on by default, and MinPlay has not been
  tried on either.

### 5.5 Trader status (a European Union rule that Apple asks everyone about)

**Business** > Agreements > Compliance > Digital Services Act > **Complete Compliance Requirements**. Apple
asks whether you are a "trader", meaning you publish the app as part of a business. For a free app with no
ads and no purchases that you publish as a volunteer, Apple's own description points to **This is not a trader
account**, and then nothing more is asked. If you publish it through a business, or later charge for it, choose
trader; Apple then needs an address, phone number and email that it shows on the store page in the EU. This is
your own judgement to make; Apple's page explains the criteria.

### 5.6 The version page ("1.0 Prepare for Submission")

| Field | What to enter |
| --- | --- |
| Screenshots | Drag in the **iPhone 6.9-inch** set and the **iPad 13-inch** set from `store/screenshots/`. If App Store Connect also shows the 6.3-inch iPhone slot as required, add the `iphone-6.3` set |
| Promotional Text, Description, Keywords | From `store/listing.md` |
| Support URL | A page that shows how to contact you (Part 2.4) |
| Marketing URL | Leave empty |
| Version | 1.0.0 |
| Copyright | `2026 Your Legal Name` (Apple adds the © sign) |
| Build | Press **+** and choose the build you tested in TestFlight |
| App Review Information | Your name, phone number (starting with +1...) and email. **Sign-in required: untick.** Notes: paste the review notes from `store/listing.md` and edit the "devices tested" line |
| Version Release | **Manually release this version** (so you choose the moment it goes live) |

### 5.7 Submit

1. Press **Add for Review** (top right). App Store Connect lists anything that is still missing.
2. Press **Submit for Review**.

Apple reviews half of all submissions within 24 hours and 90% within 48 hours; a first app can take a little
longer. The status moves from *Waiting for Review* to *In Review* and then:

- **Pending Developer Release**: approved. Press **Release This Version**; the app appears in the App Store
  within 24 hours.
- **Rejected** or **Metadata Rejected**: Apple explains why in App Store Connect, naming a rule. Reply there,
  or fix the text and resubmit. A new build is needed only if the app itself must change. The usual first-time
  causes are a support or privacy link that does not open, placeholder text left in a field, and questions
  about what the camera is for (scanning a paper roster and QR team codes) or about children's data (none is
  collected; everything stays on the device).

Rules worth knowing for the texts and screenshots: use invented player names only, no league or team logos or
trademarked league names, no mention of Android or Google Play, and do not describe the app as "for kids"
(it is for coaches and team parents).

---

## Part 6. Android: publish on Google Play

Everything here happens at <https://play.google.com/console>. Google moves its menus around from time to
time; the **Dashboard > Set up your app** checklist inside Play Console always links to each form below.

Plan on **about four weeks** from creating a personal account to a public listing: a few days for account
checks, a few days for Google's first review, the 14-day test, then up to a week each for Google's two final
reviews. Do the steps below while you are working on the iPhone version.

### 6.1 Create the app

**Home > Create app** > name `MinPlay: Minimum Play Tracker` > language English (United States) > **App**
(not game) > **Free** > accept the declarations. If the form asks for a package name, type exactly the app ID
you chose in Part 2.1. Free cannot be changed to paid later.

### 6.2 Enter the privacy policy first

**Policy and programs > App content > Privacy policy**: paste your address from Part 2.4 and save. Do this
before uploading anything: because the app uses the camera, Google refuses the upload when no privacy policy
is on file.

### 6.3 Build the store version and upload it to internal testing

```bash
npx eas-cli@latest build --platform android --profile production
```

Answer **Yes** to "Generate a new Android Keystore?" the first time. When the build finishes, open its page
on expo.dev and **download the `.aab` file**. Then, in Play Console:

1. **Test and release > Testing > Internal testing**.
2. **Testers** tab > **Create email list** > add your own Google address (and any helpers) > Save.
3. **Create new release**. When asked about app signing, choose **Choose signing key > Google-generated key**.
4. **Upload** the `.aab`, wait until its version number appears, type a release name such as `1.0.0 (1)` and a
   line of release notes > **Next** > **Save and publish**. (A warning about a "deobfuscation file" can be
   ignored.)
5. **Testers** tab > **Copy link**. Open the link on an Android phone, accept, and install MinPlay from Google
   Play. Until Google has reviewed the app once, Play shows a temporary name there.

After this first upload look at two things in Play Console:

- the **pre-launch report** (Google runs the app on several real phones and tablets and reports crashes);
- any warning on the release about **16 KB page size**. None is expected. If one appears, pass it to whoever
  maintains the code: from February 2027 Google refuses updates that have it.

(You can let EAS upload for you instead with `npx eas-cli@latest submit --platform android --latest`. That
needs a Google "service account key", set up once: <https://expo.fyi/creating-google-service-account>.
Uploading by hand works just as well and needs no extra setup.)

### 6.4 Fill in "App content" (Policy and programs > App content)

| Section | Answer |
| --- | --- |
| Privacy policy | Done in 6.2 |
| App access | All functionality is available without any access restrictions (there is no login) |
| Ads | No, my app does not contain ads |
| Content rating | Start the questionnaire, category **All other app types**, answer **No** to every question. Result: Everyone |
| Target audience and content | Tick **18 and over** only. MinPlay is a tool for adult coaches. Ticking any age group under 13 puts the app under Google's rules for children's apps. "Could your store listing unintentionally appeal to children?" **No**. Leave "Restrict minor access" off |
| Data safety | See 6.5 |
| Advertising ID | No, the app does not use an advertising ID |
| Government apps, Financial features, Health apps, News apps | No / none |

### 6.5 Data safety form

MinPlay itself collects nothing: teams, players and games stay on the phone. But the Android version includes
Google's ML Kit (it reads the text in a roster photo and scans QR codes, on the device), and ML Kit sends
Google some technical diagnostics about itself. Google checks this form against what the app contains, so
do **not** answer "no data collected":

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** |
| Account creation | The app does not let users create an account |
| Do you provide a way for users to request that their data is deleted? | **No** (you hold no data about anyone) |
| Data types | **App info and performance > Diagnostics** and **Device or other IDs** |
| For each of those two | Collected (not shared) · not processed ephemerally · required (users cannot turn it off) · purpose: **Analytics** and **App functionality** |
| Everything else (names, photos, files, contacts, location, messages, app activity) | Not collected. Rosters and photos never leave the phone unless the coach shares a file |

Google's description of what ML Kit sends: <https://developers.google.com/ml-kit/android-data-disclosure>.

### 6.6 Store listing (Grow users > Store presence > Store listings)

- App name, short description, full description: from `store/listing.md`.
- App icon: `store/play-store-icon-512.png`.
- Feature graphic: `store/play-feature-graphic-1024x500.png`.
- Phone screenshots: the `android-phone` set from `store/screenshots/` (Google needs at least 2; upload them
  all). Tablet screenshots: the `android-tablet` set, for both the 7-inch and 10-inch slots.
- Foldable screenshots: the `android-foldable` set. Optional today, **required from April 2027**.
- Under **Store settings**: category **Sports**, your support email.

No league names or logos, no words like "free", "best" or "#1", and no emoji in the name or short description.

### 6.7 The closed test (new personal accounts only)

Google requires new personal developer accounts to prove an app has been tried by real people. Only a
**closed** test counts; the internal test from 6.3 does not.

1. Finish everything in 6.4-6.6 first. Google reviews a closed-test release like a real one.
2. **Test and release > Testing > Closed testing** > **Manage track** (the default track is called Alpha).
3. **Countries / regions**: add the United States. **Testers**: an email list of your testers' Google Account
   addresses (or a Google Group, so you can add people later). Add a feedback email address.
4. **Create new release** > **Add from library** (the file you uploaded in 6.3) > Next > Save, then
   **Publishing overview > Send for review**. The first review can take several days.
5. When it is approved, copy the opt-in link from the **Testers** tab and send it. Each tester opens it while
   signed in to their Google Account, taps **Become a tester**, and installs MinPlay from Google Play.
6. **At least 12 testers must stay opted in for 14 days in a row.** The Dashboard shows the count.

Advice that makes this painless:

- Recruit **15 to 20** people, not 12: other head coaches, assistant coaches, team parents and league board
  members are exactly who the app is for. Anyone who leaves restarts their own 14 days.
- Ask them to really use it at a practice or game, and keep a simple list of what they told you and what you
  changed. Google asks about this afterwards.
- If you fix something during the two weeks, upload the new build to the closed track; it shows the test was real.
- Do not pay for "tester" services. Google looks at whether testers actually used the app.

Then press **Apply for production** on the Dashboard. Google asks, in three short parts, how you found your
testers and what they did, who the app is for, and what you changed because of the test. Plain honest answers
are what is wanted, for example: "Coaches and team parents from my youth football league, invited by email.
They used it at practices and games to count plays for their own teams. Feedback came by email and in person;
I fixed ...". Google usually answers within about a week.

If you registered as an organization, skip this section.

### 6.8 Go live

1. **Test and release > Production** > **Countries / regions**: add the United States (and any others).
2. **Create new release** > **Add from library** > release notes > Next > Save.
3. **Publishing overview > Send for review**. Review of a brand-new app can take up to a week.

For later updates you can release to part of your users first (a "staged rollout", for example 20%) and
raise it to 100% a couple of days later.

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
4. iPhone: App Store Connect > **+** next to "iOS App" > type the new version number > fill in **What's New
   in This Version** > choose the new build > Add for Review > Submit for Review. Android: promote the release
   to Production.

Whenever an update adds a feature, a permission or an outside service, re-check Apple's App Privacy answers
and Google's Data safety form and content rating.

### Dates for your calendar

Both stores raise their technical requirements every year. The app meets today's rules (checked December
2026). These are already announced:

| When | What | What to do |
| --- | --- | --- |
| Every year | Apple membership renewal (US$99) | Renews by itself if you enrolled in the Apple Developer app |
| February 2027 | Google: updates must support "16 KB page sizes" | Nothing, if the first upload showed no warning (6.3) |
| April 2027 | Apple: screenshots for the folding iPhone's two screens are required with every update | Make them when you prepare your first update after that date |
| April 2027 | Google: apps must work properly on tablets and foldables in any orientation, and the listing needs three foldable screenshots | MinPlay's screens already adapt to wide and landscape windows; the screenshots are in `store/screenshots/android-foldable/` |
| August 2027 | Google: updates must target Android 17 | Upgrade the app to the then-current Expo version and rebuild. Plan one such maintenance update every year |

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
  the Expo project; without those keys you cannot update the app. For a backup of the Android key, run
  `npx eas-cli@latest credentials`, choose Android > production > "Download credentials from EAS", and move the
  two files it creates **out of the project folder** into a password manager. Never put them on GitHub.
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
