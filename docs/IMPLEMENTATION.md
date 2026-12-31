# Argent upgrade guide

Open **Library hub** from the account menu. From a film or show, **Franchise** starts a list with that title. The build identifier and date appear in Profile and in the diagnostic report.

## Try it with an existing library

1. Open **Library health** and choose **Check library**. Vault keeps the last successful scan. A sudden loss of five or more titles needs a matching second scan before Argent marks them unavailable. Administrators can see grouped storage paths. A missing number between episodes is a prompt to check the numbering. A previously observed episode that disappeared is reported separately. An unknown final episode is never inferred.
2. Open **Franchises** to explore groups from your library or start a watch order with a single title. Existing orders keep their saved sequence. Expand an episode count to inspect one season at a time. The Walking Dead guide marks unmatched shows separately from library entries. Use **Search AniList** on a selected anime to inspect related works. Verify uncertain matches, mark optional entries, split the starting series into individual seasons and move them into your preferred order. Recommended order uses known prerequisites and release dates. Curate exceptions in **My watch order**.
3. Open **Discover** for personalized suggestions. Save a title with **+ To Be Added** and revisit it in **To Be Added**. This list is separate from requests and your watchlist. Use **More options** for feedback, matching or calendar tracking. AniList receives the search, theme or catalogue ID. As you scroll, Argent loads additional pages and ranks each batch locally with ratings, viewing signals and feedback. For you skips matches and uncertain suggestions, including unwatched library titles. Saved entries stay accessible even if they later join your library. A related work can help with navigation but cannot stand in for an exact match.
4. Save a release to **Calendar**. Browse by month and select a day to see its shows and episodes. This combines Coming Up, reminders, dated franchise entries and saved or requested titles. Request controls use your configured Jellyseerr account. A matched title can be played from the calendar. Dates and coverage depend on the catalogue and server.
5. Try **anime rated 10/10**, **anime I rated 9+ community 8+**, **anime like GATE under 30 minutes**, or **unstarted isekai complete seasons English subtitles**. The Anime filter can combine libraries. Complete seasons means no known gaps in the scan. A series matches a language when at least one episode has the track. Track filters can take time on a large library.
6. Choose **Pin on Home** for a smart search. The Home editor can rename, hide, move or remove saved rows. **Play Next** adds a title to a temporary queue independent of permanent playlists.
7. Turn on **Spoiler protection** in the hub. Unstarted episodes keep identifying numbers while previews are concealed. The player pauses for confirmation before skipping a numbering gap. Watch Together stops its automatic queue at a gap.
8. Open **Feedback** to undo individual actions, including timed snoozes, and review matches. A local sample compares the first ten personalized library picks with the top community-rated eligible titles against later scores of nine or higher. Results accumulate after a sample has been saved. **Viewing history** keeps the latest 2,000 observed sessions on this device. Correct minutes or export the filtered sessions with ratings. Year in Review labels estimates from server activity.

## Recovery and privacy

- The account menu shows waiting writes and offers retry. Queues are separated by server and user. A profile change gives the departing account time to finish and retains unsent jobs for its next activation. Local storage must be available. Preferences are read and merged before a write. Jellyfin can still accept simultaneous writes from two different clients between a read and a save.
- Downloads compares the server checkpoint with local progress before sending changes. Resolve ambiguous checkpoints in Downloads. Connection failures and temporary gateway failures allow access to completed downloads for the saved account. An expired login requires authentication. Missing text tracks can be repaired separately when the video source still matches.
- Confirmed reimports can reconnect notes, ratings, watchlist entries, reminders and skips in **Library health**. Uncertain season matches remain separate. This does not rewrite server playback history. Conflicting provider IDs are shown for review. Review CSV matches before importing.
- Automatic episode artwork filling is opt-in and preserves existing images. Edit images previews a remote replacement and keeps up to six originals per title in local browser storage. Clearing site data removes those backups. The explicit server-wide replace-images refresh is separate and has no local rollback.
- Group voting works on one shared screen or through controllable Argent sessions. Sharing a vote discloses the choice and which nominated titles are visible to the sender. A participant's confirmation is advisory. Jellyfin decides group access at playback. Cast recovery uses reported playback progress as a readiness signal. A stalled transfer offers local resume.

## Verification and release

Run these commands from the source directory with Node 22.12 or later and npm.

~~~sh
npm ci
node node_modules/playwright-core/cli.js install chromium
npm run verify
~~~

The verification script runs the unit suite, TypeScript, the production web build and Chromium checks using intercepted requests. The browser fixtures cover 18 routes at five viewport sizes, five startup scenarios and interactive desktop and narrow-phone workflows. Logs include request counts, first card timing, TV interaction timing and focus on return. Timings are fixture measurements. GitHub Actions also runs verification before Docker publication.

Use the same source revision across clients. Set ARGENT_REVISION to the source commit when building the web, desktop and Android packages from the same clean checkout. For development builds the default is a local source fingerprint. This release is version 0.8.47.

Before distributing a release, use a test account to verify simultaneous device edits, a real AniList lookup, Jellyseerr request status, direct video and HLS fallback, a second audio track, styled and picture subtitles, offline file repair, Cast recovery and two-client SyncPlay buffering and end-of-queue behavior. Repeat playback on Windows and Android TV. The fixture suite cannot validate hardware decoders, network reachability from a receiver or live server authorization.

## Performance checks for 0.8.47

After the production build, run `node scripts/verify-performance.cjs` with Chromium installed. It exercises deep TV grids, shared language searches, migration of an existing Vault, and a repeat scan. The timing samples are diagnostic. The checks assert focus, page counts, persisted inventory, and write counts.

Run `node scripts/verify-windows.cjs` to check static delivery with a disposable copy of the build. The Windows home-network server in `server/windows.cjs` expects a sibling site directory with the built files. Keep the existing deployment configuration and Cast helpers. Back up the current server and restart it to enable gzip. Keep old hashed assets available for open tabs.
