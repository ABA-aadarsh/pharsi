<p align="center">
  <img src="assets/images/adaptive-icon.png" alt="Pharsi: a smiling orange pumpkin mascot" width="240" />
</p>

<h1 align="center">Pharsi</h1>

<p align="center">
  <strong>A private, offline money journal for one person on Android.</strong><br />
  Log what you spend in seconds, check in once a day, and set budgets that fit your real life.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.1-2B63F0" alt="version 1.0.1" />
  <img src="https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white" alt="Android" />
  <img src="https://img.shields.io/badge/privacy-offline%20only-F97316" alt="offline only" />
</p>

---

**Pharsi** is a money diary that lives on your phone. You record what you spend and what you receive. The app asks once a day if you missed anything. It also helps you choose a monthly budget that fits how you already spend. Pharsi (Nepali for pumpkin) is also the name of the app's mascot.

There is no account and no login. The app works without the internet. Your records stay on your phone unless you export them.

## Screenshots

These are real screens from the Android app. The records shown are sample data.

|                                                         Today                                                         |                                                Add a record                                                 |                                             Budgets                                             |
| :-------------------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------: |
| ![Today screen with spending total, received income, budget progress, and recent records](docs/screenshots/today.png) | ![Add expense screen with Rs 250 entered, category chips, and the keypad](docs/screenshots/add-expense.png) | ![Budgets screen with an overall budget and category budget rows](docs/screenshots/budgets.png) |
|                                          **Today.** See the day at a glance.                                          |                          **Add a record.** Type an amount, pick a category, save.                           |                     **Budgets.** One overall limit and per-category limits.                     |

|                                            History                                            |                                         Categories                                          |                                                 Backup & restore                                                  |
| :-------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------: |
| ![History screen with month summary and records grouped by day](docs/screenshots/history.png) | ![Categories screen with coloured category rows and icons](docs/screenshots/categories.png) | ![Backup and restore screen showing last backup details and restore options](docs/screenshots/backup-restore.png) |
|                           **History.** Filter by type or category.                            |                      **Categories.** Add, rename, restyle, or archive.                      |                               **Backup & restore.** Save or restore on your terms.                                |

|                                                         First open                                                         |                                                   Settings                                                   |                             Dark mode                             |
| :------------------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------: |
| ![First-open Today screen with the Pharsi mascot and buttons to add an expense or income](docs/screenshots/first-open.png) | ![Settings screen with reminder controls, appearance options, and data links](docs/screenshots/settings.png) | ![Today screen in the dark theme](docs/screenshots/dark-mode.png) |
|                                **First open.** Nothing logged yet; add a record in one tap.                                |                               **Settings.** Reminders, theme, and data tools.                                |         **Dark mode.** Light, dark, or match your phone.          |

## What you can do

- **Record money fast.** Type the amount on the keypad. Pick a category. Tap save. Add a note or change the date if you like.
- **See where the day stands.** Today shows what you spent and what you received. It also shows how this month's budget is going.
- **Look back.** History groups records by day. You can filter them by type or category.
- **Set budgets your way.** Set one budget for all spending. Or set a budget for a single category. Changes start from the current month and apply to later months. Past months keep their own history.
- **Get a second opinion.** Pharsi looks at up to your last three full months. It labels a new budget as Tight, Usual, or Roomy. It only advises. It never blocks you.
- **Keep your own categories.** Start with preset categories for spending and income. Add, rename, restyle, archive, or delete unused ones.
- **Check in each day.** Turn on one daily reminder. Tapping it opens a short check-in for the day. There are no streaks and no guilt.
- **Back up on your terms.** Save a backup file whenever you want. Restore it on a new phone. You can also export records for a spreadsheet. A backup reminder appears only in Settings.
- **Choose light or dark.** Pick a theme or follow your phone. Pharsi the mascot waves along the way.

## What it is not

- **Not a bank app.** It does not connect to a bank and does not track account balances.
- **Not a cloud service.** There is no account, no automatic upload, and no remote storage.
- **Not a strict coach.** It never stops you from setting the budget you choose.
- **Not for iPhone or the web.** Pharsi is built for Android phones only.

## Getting started

Pharsi needs Node.js 22 Long Term Support (LTS) and npm.

```bash
npm ci
npm run verify
```

`npm run verify` runs every check on your computer. These include formatting, linting, type checking, and tests. You do not need Android tools for this.

### Run the Android app

Most Android builds happen on GitHub Actions, not on a local computer. Use this step only if you want to see the app on your own device.

You need Android Studio or the Android Software Development Kit (SDK), plus a phone or emulator. Then run:

```bash
npm start
npm run android
```

`npm run android` runs `expo run:android`. `npm run prebuild` regenerates the native `android/` project if needed.

## For developers

### Technology stack

- React Native 0.88, Expo SDK 58, React 19.3, and TypeScript in strict mode.
- Expo Router for file-based navigation.
- Expo SQLite with the Drizzle object-relational mapper (ORM) for the local database.
- TanStack Query for database queries and cache updates.
- Zod for runtime checks of backup files, diagnostics, logs, and route parameters.
- Jest with jest-expo and Testing Library for React Native for unit and component tests. Node with sql.js for data tests.
- Maestro for Android flow tests.
- GitHub Actions for automated checks and releases.

Pharsi supports Android 7.0 and newer. iOS, the web, login, cloud backup, telemetry, and over-the-air updates are intentionally absent.

### Project structure

```
app/                  Expo Router routes (tabs, add, entry edit, onboarding, settings)
src/
  copy/               English text, display formatting, and presenters
  core/               Backup codec, spreadsheet export, logger, operations
  db/                 Drizzle schema, migrations, repositories
  design/             Theme tokens, theme provider, background
  domain/             Money, dates, entries, categories, budgets, validation
  features/           Screen-level features (today, history, budgets, add-entry, ...)
  platform/           Expo platform adapters (SQLite, files, notifications, clock)
  providers/          App providers, error boundary, incident and toast state
  services/           Application services (entries, budgets, backup, diagnostics, ...)
  ui/                 Shared components
  testing/            Test fakes and helpers
drizzle/              Generated database migrations mirroring src/db/schema.ts
plugins/              Configuration plugin enforcing Android privacy settings
scripts/              Guard, release metadata, manifest and artifact checks
tests/                Unit, component, and data tests
e2e/                  Maestro Android flows, fixtures, and runner scripts
.github/workflows/    Check, Android flow, and release workflows
```

## Testing and quality

- **Unit and component tests** live in `tests/unit/`. They use jest-expo and Testing Library for React Native.
- **Data tests** live in `tests/data/`. They run in Node against sql.js and check migrations, repositories, and the database schema.
- **Coverage floors** are set per area in `jest.config.js`. For example, `src/domain` needs 95% of statements and 90% of branches covered.
- **End-to-End (E2E) flows** live in `e2e/flows/`. They use Maestro and cover onboarding, records, history filters, budgets, categories, backup and restore, diagnostics export, and settings.
- The E2E workflow is manual for now. Run it from GitHub Actions when you need it. Set the repository variable `PHARSI_E2E_ENABLED` to `true` to turn on E2E flows and signed-app smoke tests for version tags.
- **Continuous Integration (CI)** runs on every push to `main` and on every pull request.
- `scripts/verify-android-manifest.mjs` checks the merged Android manifest for disabled backups and blocked permissions. `scripts/verify-diagnostics-artifact.mjs` checks that an exported diagnostics file contains no money data.

| Workflow      | Trigger                       | What it runs                                                                                  |
| ------------- | ----------------------------- | --------------------------------------------------------------------------------------------- |
| `CI`          | Push to `main`, pull requests | Spec guard, formatting, lint, type checking, release metadata check, and tests with coverage. |
| `E2E Android` | Manual run                    | Builds the test app and runs the Maestro flows on an Android emulator.                        |
| `Release`     | Version tags `v*`, manual run | Builds and checks the signed app, then publishes it with its checksum on GitHub Releases.     |

## Releases

Pharsi ships as an Android Package Kit (APK) file. You install it directly from the private GitHub Release page.

Three files must agree on the version and build number: `app.json` (`expo.version` and `expo.android.versionCode`), `package.json` (`version`), and `package-lock.json` (`version` and `packages[""].version`). `npm run release:check` checks them.

1. Update the version and build number:

   ```bash
   npm run release:prepare -- 1.0.2 3
   ```

2. Commit the three changed files and push to `main`. Wait for the checks to pass.

3. Create and push a matching tag:

   ```bash
   git tag v1.0.2
   git push origin v1.0.2
   ```

The Release workflow checks the tag and the build number. It builds a signed app with the owner's key stored in GitHub Actions secrets. It checks the signature, version, and embedded JavaScript bundle. Then it publishes the app with its Secure Hash Algorithm 256-bit (SHA-256) checksum. A tag with a hyphen, such as `v1.0.2-beta.1`, is published as a prerelease.

Signing needs four repository secrets: `PHARSI_KEYSTORE_BASE64`, `PHARSI_KEYSTORE_PASSWORD`, `PHARSI_KEY_ALIAS`, and `PHARSI_KEY_PASSWORD`. Never commit the key file or passwords to the repository.

## Data and privacy guarantees

- **Offline only.** The app makes no network requests. It has no analytics, crash uploads, ads, or over-the-air updates.
- **No login.** Data is protected by the Android app sandbox and your phone lock screen.
- **Nothing half saved.** A failed write leaves earlier data unchanged. A failed restore leaves the old database unchanged and able to open again.
- **Exact money.** Amounts are whole paisa from input to storage to maths. The app never uses decimals for money. Nepali rupees only, shown with the `Rs` prefix.
- **Local dates.** "Today", record dates, and budget months use the phone's local date. They do not shift when the time zone changes.
- **Readable files.** Backups use JavaScript Object Notation (JSON), a plain text format you can open in any text editor. Spreadsheet exports use Comma-Separated Values (CSV). Diagnostics exports use JSON and never include money data.
- **Clean diagnostics.** Incident logs never store amounts, notes, category names, dates, budgets, or counts of money records.
- **Specs never ship.** The local `specs/` folder is ignored by Git. No planning note is committed or bundled with the app.
