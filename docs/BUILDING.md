# Building Argent from source

For developers. To just install Argent, see the [README](../README.md).

## Development

Requirements: [Node.js](https://nodejs.org) 20.19 or newer (on the 22 line, 22.12 or newer) and a Jellyfin 10.10+ server (developed against 10.11.6).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # recommendation engine, MediaBar, ratings, watchlist and other logic
npm run build      # type-check and build to dist/
```

## Desktop app (Windows)

Argent also runs as its own desktop app: an Electron shell around the same build, with the silver mark as its icon, a dark integrated title bar and a modern engine that plays H.264, HEVC and AV1.

```bash
npm run desktop        # build and open the app
npm run desktop:dev    # open the app against the running dev server (npm run dev)
npm run desktop:pack   # build release/Argent-Setup-<version>.exe (per-user installer)
npm run icons          # regenerate the desktop and Android icons from the logo
```

The installer adds Start menu and desktop shortcuts named Argent. Keys: F11 toggles full screen, Ctrl+R reloads, Ctrl+Shift+I opens developer tools.

Desktop-only features, set in Profile → Settings → Desktop app:

- **Automatic updates.** The installed app checks the GitHub releases of `VexyEclipse/Argent` every six hours, downloads new versions in the background and installs them on quit (or straight away with "Restart now"). Publish a release with `GH_TOKEN=<token> npm run desktop:release`, which uploads the installer and the `latest.yml` the updater reads. The repository's releases must be public for installed apps to see them.
- **mpv.** Play in mpv instead of the app's own player, when mpv is installed (Argent looks in the usual places, or choose mpv.exe).
- **System tray.** What's playing, play/pause and next/previous episode, and "Check for updates". Optionally keep Argent running in the tray when the window is closed (playback pauses).

The web libraries are bundled into `dist/` by Vite, so they're listed as dev dependencies; `dependencies` holds only what the Electron shell needs at runtime (`electron-updater`), which keeps the installer small.

## Android app (TV and phone)

`android/` is a small native app: the built `dist/` is bundled into the APK and shown in a full-screen WebView, served as `http://localhost` straight from the APK. Being plain http (but still a secure context) lets it show images and video from http servers on the home network, which an https page could not. One APK covers Android TV, Google TV, Fire TV, phones and tablets. On a TV it adds `ArgentTV` to the user agent so the web app picks the TV interface. The remote's Back button is passed to the page as Escape, which closes whatever is open and otherwise goes back a page; on the home screen it closes the app (`window.argentAndroid.exit()`, see `src/platform/android.ts`).

Requirements: [Android Studio](https://developer.android.com/studio), or JDK 17–24 with the Android SDK command-line tools (with `platforms;android-36` and `build-tools;35.0.0` installed, and `ANDROID_HOME` or `android/local.properties` pointing at the SDK). Gradle downloads itself on the first build.

```bash
npm run android:pack   # build dist/, then release/Argent-<version>.apk
```

Or open `android/` in Android Studio and run it on a TV emulator or device (run `npm run build` first, since the app bundles `dist/`). The version comes from `package.json`.

**Signing.** Android only installs an update signed with the same key as the installed version. To sign releases with your own key, create one once:

```bash
keytool -genkeypair -v -keystore android/argent.jks -alias argent -keyalg RSA -keysize 4096 -validity 10000
```

and add `android/keystore.properties` (both files are ignored by git, so keep a backup):

```properties
storeFile=argent.jks
storePassword=<password>
keyAlias=argent
keyPassword=<password>
```

Without it, release builds are signed with your machine's debug key, which is fine for trying it on your own TV.

Attach the APK to the same GitHub release as the desktop installer. The Android app checks the latest release every six hours and offers the new APK; it downloads it and hands it to Android's installer, which asks to confirm (and, the first time, for permission to install apps). Updates must be signed with the same key as the installed version.

## Project layout

```
src/
  api/            Typed Jellyfin client, endpoints, image + format helpers
  auth/           Sign-in (password, Quick Connect), saved accounts, user switching
  design/         Tokens (colour, type, spacing, sizing, motion), base, components, layout
  components/     Artwork, MediaCard, Row (carousel), Button, Icon, Jellyfin logo, states
  platform/       Desktop/mobile/TV detection, D-pad spatial navigation, app bridges
  layouts/        Shell with per-platform navigation
  features/
    mediabar/         MediaBar: config model, pure logic, data loading, trailers, UI
    recommendations/  engine/ (pure, tested), data loading, feedback, React hook
    home/ library/ details/ search/ player/ profile/
docs/             Architecture and recommendation engine notes
electron/         Windows desktop app shell (window, tray, updates)
android/          Android TV and phone app shell (WebView)
scripts/          Icon rendering, Android packaging
```

See [docs/ARCHITECTURE.md](ARCHITECTURE.md) for design decisions.
