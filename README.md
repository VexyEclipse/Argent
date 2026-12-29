# Argent

Argent is an app for watching your [Jellyfin](https://jellyfin.org) library. It gives Jellyfin a new look and adds extras such as recommendations, ratings, offline downloads and skip buttons.

Jellyfin still does the work behind the scenes: it stores your films and shows, your accounts and your watch history. Argent only replaces the screens you browse and watch on, so you can use it alongside any other Jellyfin app.

## Preview

**Home.** A featured header, then Continue Watching with your next episodes.

![Argent's home screen: a featured show with artwork, above a Continue Watching row](docs/screenshots/home.webp)

**Details.** A show's page with its seasons, episodes and your score.

![A series details page with the season tabs and episode list](docs/screenshots/details.webp)

**Top 10 and Coming Up.** This week's trending titles, and new episodes and seasons of the shows you follow.

![The Top 10 row with large rank numbers, above the Coming Up row](docs/screenshots/top10-coming-up.webp)

**Ratings and profile.** Your highest-rated titles, the genres and people you score best, and where you disagree with everyone else.

![The profile page: a top 10 of rated titles, taste breakdown and the list of ratings](docs/screenshots/profile-ratings.webp)

## Contents

- [Preview](#preview)
- [Before you start](#before-you-start)
- [Install](#install)
- [Sign in](#sign-in)
- [Features](#features)
- [Hosting the web version](#hosting-the-web-version)
- [Privacy](#privacy)
- [Building from source](#building-from-source)
- [Credits and licences](#credits-and-licences)

## Before you start

You need two things:

1. **A Jellyfin server, version 10.10 or newer.** If you don't have one yet, set it up first with [Jellyfin's guide](https://jellyfin.org/docs/general/installation/).
2. **The server's address**, for example `http://192.168.1.20:8096`. If someone else runs the server, ask them for it.

## Install

Pick your device. Downloads are on the [Releases page](https://github.com/VexyEclipse/Argent/releases/latest).

| Device                                   | What to use                            | Needs                                        |
| ---------------------------------------- | -------------------------------------- | -------------------------------------------- |
| Windows PC                               | `Argent-Setup-<version>.exe`           | Windows 10 or 11, 64-bit                     |
| Android TV, Google TV, Fire TV           | `Argent-<version>.apk`                 | Android 7.0 or newer                         |
| Android phone or tablet                  | `Argent-<version>.apk`                 | Android 7.0 or newer                         |
| Linux PC                                 | A web browser, hosted on the PC itself | [Node.js](https://nodejs.org) 20.19 or newer |
| iPhone, iPad, Mac                        | A web browser                          | A hosted web version (below)                 |
| Samsung (Tizen) and LG (webOS) smart TVs | The TV's web browser                   | A hosted web version (below)                 |

### Windows

1. Download `Argent-Setup-<version>.exe` from the Releases page.
2. Open the file.
3. If Windows warns about an unknown publisher, choose **More info**, then **Run anyway**. The warning appears because the installer isn't code-signed.
4. Argent installs and opens. You'll find it in the Start menu and on the desktop.

Argent updates itself from then on.

### Android TV, Google TV and Fire TV

Argent isn't in the Play Store, so you install it with the free **Downloader** app by AFTVnews.

1. On the TV, install **Downloader** from the Play Store (on Fire TV, from the Amazon Appstore).
2. Allow Downloader to install apps:
   - **Google TV:** Settings → Apps → Security & restrictions → Unknown sources → Downloader.
   - **Older Android TV:** Settings → Device Preferences → Security & restrictions → Unknown sources → Downloader.
   - **Fire TV:** Settings → My Fire TV → Developer options → Install unknown apps → Downloader. If Developer options is hidden, open Settings → My Fire TV → About and press OK on the device name seven times.
3. Open Downloader and type the APK's link into the address box, then choose **Go**. The link has this form, with the version number of the newest release in both places:

   ```
   https://github.com/VexyEclipse/Argent/releases/download/v0.8.38/Argent-0.8.38.apk
   ```

   The [Releases page](https://github.com/VexyEclipse/Argent/releases/latest) shows the newest version number. For version 0.9.0, for example, you would replace both `0.8.38` with `0.9.0`.

4. When the download finishes, choose **Install**.
5. Open Argent from the home screen. On Google TV it's under **Apps**, or **Your apps → See all**.

The remote works everywhere: the arrows move, OK selects and Back goes back. On the home screen, Back closes Argent.

Argent needs an up-to-date **Android System WebView**. Google TV and Android TV update it through the Play Store.

<details>
<summary>Installing from a computer with adb instead</summary>

1. On the TV, turn on **Developer options → USB debugging** (or network debugging).
2. On the computer, with [adb](https://developer.android.com/tools/adb) installed, run:

   ```bash
   adb connect <tv-ip>
   adb install Argent-<version>.apk
   ```

</details>

### Android phones and tablets

1. On the phone, open the Releases page and download `Argent-<version>.apk`.
2. Open the downloaded file.
3. Android asks once to allow installs from your browser. Allow it.
4. Tap **Install**.

Argent checks for new versions itself and offers to install them.

### Linux

There's no Linux app yet. Instead, you run Argent's web version on the PC and open it in a browser. If you use Docker, the [Docker command](#with-docker) does the same job as steps 1 to 4 below. This also suits a Linux box that is both your Jellyfin server and your player, connected to a TV.

1. Install [Node.js](https://nodejs.org) 20.19 or newer. Check with `node --version`; the version in your distribution's package manager may be older.
2. Download **Source code (tar.gz)** from the Releases page and extract it, or run:

   ```bash
   git clone https://github.com/VexyEclipse/Argent.git
   ```

3. Open a terminal in the Argent folder and build it:

   ```bash
   npm install
   npm run build
   ```

4. Start it:

   ```bash
   npx serve -s dist -l 8090
   ```

5. Open `http://localhost:8090` in Chrome or Firefox.

Argent runs for as long as that terminal stays open. To start it again later, repeat step 4.

**On a TV.** Open `http://localhost:8090/?platform=tv` once, and press **F11** for full screen. Argent remembers the TV layout, which works with the arrow keys, Enter and Escape, so a keyboard or a remote that sends those keys can drive it. To go back, open `http://localhost:8090/?platform=auto`.

Things to know:

- **Playback goes through the browser.** There's no HDR or surround passthrough, and the server converts anything the browser can't play, which on Linux often includes HEVC video.
- **Updating.** Argent doesn't update itself here. Download the new source and repeat steps 3 and 4.
- **Other devices.** Phones and computers on your network can open `http://<this-pc's-ip>:8090` too.

### In a browser (iPhone, iPad, Mac, smart TVs)

There's no app to install on these devices. Instead, someone hosts Argent's web version, usually whoever runs the Jellyfin server: see [Hosting the web version](#hosting-the-web-version).

1. Get the address of your Argent web version, for example `http://192.168.1.20:8090`.
2. Open it in Chrome, Edge, Firefox or Safari.
3. Optional, on an iPhone or iPad: choose **Share → Add to Home Screen** to get an app icon.

Samsung and LG TVs switch to the remote-friendly TV layout by themselves.

## Sign in

1. Enter your server address.
2. Enter your Jellyfin username and password.

Or use **Quick Connect**, which is easier with a TV remote:

1. Choose **Quick Connect**. Argent shows a code.
2. On a device where you're already signed in to Jellyfin, open your user menu → **Quick Connect** and enter the code.

You can save several accounts and servers and switch between them in **Profile → Switch user**.

## Features

This is the short list. [docs/FEATURES.md](docs/FEATURES.md) explains each one in full.

**Home and discovery**

- A featured header with artwork and trailers, then rows such as Continue Watching, Recently Added and Collections.
- Home rows you can hide and put in your own order.
- Recommendations based on what you've watched, drawn only from your own library.
- Top 10: this week's trending anime, plus trending films and series with a free [TMDB](https://www.themoviedb.org/settings/api) key.
- Requests: ask for titles you don't have through [Jellyseerr](https://github.com/seerr-team/seerr), if your server has one.
- Coming Up: new episodes and announced seasons of the shows you follow, with optional reminders.
- Search that understands requests like "90s comedies under 2 hours" and forgives typos. Press `/` or Ctrl+K to open it.
- Previews: a muted trailer and details when you rest on a poster.

**Library**

- Separate Movies, Series and Anime views with sorting, filters and an A–Z jump.
- Details pages with cast, trailers, extras and a version picker (for example 4K or 1080p).
- A watchlist that follows your account to every device, and your Jellyfin playlists.
- A **Go to episode** box in long shows.
- NEW badges on shows with fresh episodes, and Filler badges on anime episodes.
- Shuffle play, and **Play something** to have a title picked for you.

**Playback**

- Plays most files directly, and asks the server to convert the rest.
- Audio and subtitle selection, including styled anime (ASS) subtitles.
- Skip buttons for intros, recaps and credits, with optional automatic skipping.
- Up Next and autoplay of the next episode.
- Dialogue boost and volume levelling.
- Native players for best quality: HDR and surround passthrough on Android, optional [mpv](https://mpv.io) on Windows.

**Your ratings and profile**

- Rate anything 1–10 with an optional note.
- Import from and export to Letterboxd.
- A profile with your stats, favourites and a Year in Review.

**Devices and sharing**

- Layouts for desktop, phone and TV, chosen automatically.
- Downloads for offline viewing, in the Windows and Android apps or the web version over https.
- Send playback to another device and use Argent as the remote.
- Chromecast, from the Windows and Android apps, and from an iPhone, iPad or any browser when the web version's host is [set up for it](#casting-from-a-browser).
- Watch Together: play in sync with other people (Jellyfin's SyncPlay).

**For server administrators**

- Edit metadata, images and subtitles, fix wrong matches and delete titles from a right-click menu.
- A list of what needs attention: wrong or missing matches, missing posters, duplicates and stray clips.
- Choose which users can see each title or library.
- Vault: a record of everything you've had, which flags titles that go missing from the library.

## Hosting the web version

This section is for people who run a Jellyfin server and want others to open Argent in a browser. The web version is a folder of static files. It needs no database, and it runs alongside Jellyfin's own web app without changing it.

There are two ways to do it: with Docker, which is one command, or by building it yourself.

### With Docker

You need [Docker](https://docs.docker.com/engine/install/). Run:

```bash
docker run -d --name argent --restart unless-stopped -p 8090:8080 ghcr.io/vexyeclipse/argent:latest
```

Then open `http://<server-ip>:8090` in a browser. That's the address to give your users.

Three optional settings fill things in for your users. Add them to the command before the image name:

| Setting                                      | What it does                                                    |
| -------------------------------------------- | --------------------------------------------------------------- |
| `-e JELLYFIN_URL=http://192.168.1.20:8096`   | Fills in the server address on the sign-in page                 |
| `-e TMDB_API_KEY=<key>`                      | Gives everyone trending films and series in Top 10              |
| `-e JELLYSEERR_URL=http://192.168.1.20:5055` | Lets everyone request titles you don't have, through Jellyseerr |

The TMDB key is sent to every browser that opens Argent, so only use a key you're happy to share. For Jellyseerr, give the address this container reaches it at: Argent passes requests on to it, and everyone signs in to it with their own Jellyfin account.

With Docker Compose, the same thing is:

```yaml
services:
  argent:
    image: ghcr.io/vexyeclipse/argent:latest
    restart: unless-stopped
    ports:
      - "8090:8080"
    environment:
      JELLYFIN_URL: http://192.168.1.20:8096
```

To update, pull the new image and start it again:

```bash
docker pull ghcr.io/vexyeclipse/argent:latest
docker rm -f argent
```

Then repeat the `docker run` command. The image runs on 64-bit Intel/AMD and ARM machines, including a Raspberry Pi 4 or 5 with a 64-bit system.

### Without Docker

You need [Node.js](https://nodejs.org) 20.19 or newer. The current LTS release is fine.

1. Download the source: **Source code (zip)** on the Releases page, or `git clone`.
2. Open a terminal in that folder and build it:

   ```bash
   npm install
   npm run build
   ```

3. Serve the `dist/` folder. The simplest way, on the Jellyfin machine:

   ```bash
   npx serve -s dist -l 8090
   ```

4. Open `http://<server-ip>:8090` in a browser. That's the address to give your users.

**Optional: fill in the server address for your users.** Edit `dist/argent.config.json` (no rebuild needed):

```json
{ "defaultServerUrl": "http://192.168.1.20:8096", "mediaBar": { "lock": [] }, "tmdbApiKey": "" }
```

`tmdbApiKey` gives everyone trending films and series in Top 10. It's sent to every browser that opens Argent, so only use a key you're happy to share.

**Optional: requests through Jellyseerr.** Add `"jellyseerrUrl": "http://192.168.1.20:5055"` to that file, and titles you don't have get a button that opens them in Jellyseerr. To request them without leaving Argent, have your web server pass `/seerr/api/v1/` on to Jellyseerr's `/api/v1/` and add `"jellyseerrProxy": true` instead. With nginx:

```nginx
location /seerr/api/v1/ {
    proxy_pass http://192.168.1.20:5055/api/v1/;
}
```

### Casting from a browser

Browsers can't reach a Chromecast themselves, so the computer hosting the web version can do it for them, iPhones and iPads included. It needs Node.js, and has to be on the same network as the Chromecast. The Docker image can't do this by itself.

1. In the source folder, start the casting service with your Jellyfin address. It listens on port 8091, for this computer only:

   ```bash
   node server/cast-proxy.cjs http://127.0.0.1:8096
   ```

2. Have your web server pass `/cast/` on to it. With nginx:

   ```nginx
   location /cast/ {
       proxy_pass http://127.0.0.1:8091;
       proxy_read_timeout 60s;
   }
   ```

3. Add `"castProxy": true` to `dist/argent.config.json`.

Chromecasts then show up under **Devices** and in the player. Only people signed in to your Jellyfin server can use it.

### Things to know

- **Your own web server.** Copy `dist/` to it and send unknown paths to `index.html`. With nginx that's `try_files $uri /index.html;`, and with Caddy it's `try_files {path} /index.html`.
- **HTTPS.** If Argent is served over `https://`, the Jellyfin address must be `https://` too. Browsers block plain-http requests from secure pages.
- **Another host or port.** Argent can be on a different host or port than Jellyfin.
- **A sub-path.** To serve it under a path such as `/argent/`, build with `npx vite build --base=/argent/`.
- **Updating.** Download the new source, build again and replace `dist/`. Keep your `argent.config.json`.

## Privacy

Argent has no account system or analytics of its own. It talks to your Jellyfin server, and to these outside services for specific features:

| Service                                                                | Used for                                                     | What is sent                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------- |
| [AniList](https://anilist.co), [TMDB](https://www.themoviedb.org)      | Top 10 lists and their posters                               | A request for the lists, with your TMDB key if you set one |
| [TVmaze](https://www.tvmaze.com/api)                                   | Coming Up                                                    | Each followed show's TVDB or IMDb id                       |
| [jikan-edge](https://jikan.lucashdo.com), [Tenrai](https://tenrai.org) | Filler badges, episode titles                                | Anime ids and titles                                       |
| YouTube                                                                | Trailers the server doesn't have                             | A request for the trailer                                  |
| [SponsorBlock](https://sponsor.ajay.app)                               | Skipping the intro of YouTube trailers (off until turned on) | The trailer's YouTube id                                   |
| Google Fonts                                                           | The app's fonts                                              | A request for the font files                               |
| GitHub                                                                 | App updates (Windows, Android)                               | A check for the latest release                             |

**Profile → Settings** has switches for the Top 10 lists and Coming Up.

## Building from source

For developers: [docs/BUILDING.md](docs/BUILDING.md) covers the development server, tests, and packaging the Windows and Android apps.

More documentation:

- [docs/FEATURES.md](docs/FEATURES.md): every feature in detail, and playback notes.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design decisions.
- [docs/RECOMMENDATIONS.md](docs/RECOMMENDATIONS.md): how recommendations are scored.

## Credits and licences

- Jellyfin logo: © Jellyfin contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), from [jellyfin-ux](https://github.com/jellyfin/jellyfin-ux). Argent's silver version (`public/jellyfin-silver.svg`, `src/components/JellyfinLogo.tsx`) is an adaptation under the same licence.
- Fonts: Inter and Inter Tight (SIL OFL), loaded from Google Fonts.
- Subtitle rendering: [JASSUB](https://github.com/ThaUnknown/jassub) and libass (LGPL-2.1+ and others; see the package's licence), used unmodified as a separate, dynamically loaded module.
