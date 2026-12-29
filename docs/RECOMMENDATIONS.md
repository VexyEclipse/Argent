# Recommendation engine

`src/features/recommendations/engine` is pure TypeScript with no React and no network access. `data.ts` collects its inputs from Jellyfin and `useRecommendations.ts` connects it to the UI. Every user gets their own profile, built only from their own history, and only titles they can access are ever scored.

## Inputs (per user)

| Signal                                                                      | Source                                                           |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Watched films, with play count and last-played date                         | `/Items?isPlayed=true&includeItemTypes=Movie`                    |
| Partly watched films (progress, abandoned or not)                           | `/Items?filters=IsResumable`                                     |
| Watched episodes, aggregated per series (episodes seen, rewatches, recency) | `/Items?isPlayed=true&includeItemTypes=Episode`                  |
| Favourites, likes and user ratings                                          | `UserData`                                                       |
| Your own scores                                                             | rated in Argent, over any `UserData` rating                      |
| Genres, tags, studios, people, year, ratings, runtime, date added           | item metadata (`People` only for history items)                  |
| Film series and release dates                                               | `ProviderIds.TmdbCollection`, `PremiereDate`                     |
| Other work by favoured actors, directors and writers                        | `/Items?personIds=` for the top people                           |
| Dismissals ("Not interested") and impressions                               | local, with dismissals mirrored to the user's DisplayPreferences |

Nothing is invented. Missing metadata contributes nothing; it is never guessed.

`input.ts` puts these together. The library is fetched far less often than the history, so what you've watched, started or rated since is laid over it, and a film kept in two versions counts as one, in the library and in your history.

## Profile

Each history title gets an **engagement weight** (`engagementWeight`) built from:

- completion (finished = 1; partial scales; a series ramps up with episodes watched)
- recency (half-life of about four months, floored so old favourites still count)
- rewatching (×1.25 per extra play, capped)
- favourite ×1.6
- your score: from ×1 at 6 up to ×1.4 at 10, falling away below 6 and **negative** from 4 down. Jellyfin turns every score into a like (6.5 and up) or a dislike, so its likes (×1.4) and dislikes (negative) only count for titles without a score
- **negative** weight for films given up on (under a quarter watched, more than 30 days ago) and not scored since

Feature affinities (genres, genre pairs, tags, studios, people, decades) are the weighted share of history. They are then adjusted:

- **Lift over the library baseline.** A genre that makes up half your library (Drama) says little; a rare one you keep choosing says a lot.
- **Support.** `1 − e^(−titles/2.2)`. One film with an actor is weak evidence; four films is a pattern. This stops the engine from assuming that liking one title means liking everything similar to it.

**What you turn down** is kept apart (`turnedDown`): the genres and tags that dismissed, low-rated and abandoned titles have in common, beyond what you'd expect from how common they are in the library or in what you like. Turning down five animated comedies in a library full of animation lowers comedies, not animation, and turning down other things later doesn't take that back. One title is only about itself, however strongly you disliked it; it takes a second to be about its kind. A dismissal fades: two of a kind count for about four months, ten for about a year.

## Similarity

`similarity.ts` works out how alike two titles are from their tags (half of it), genres (a third) and studios, with rare ones counting for more than common ones. Genre names that differ between films and shows ("Science Fiction", "Sci-Fi & Fantasy") are matched up, and tags about production ("sequel", "aftercreditsstinger") are left out. It feeds the score below, the "Because you watched" rows, "More Like This" on a title's page and searches like "like Arrival".

Jellyfin's own `/Items/{id}/Similar` isn't used: 10.11 answers with random titles that share a genre and a tag, different ones on each request.

## Scoring

Each eligible candidate gets components in the range 0–1, combined with `DEFAULT_WEIGHTS`:

| Component | Weight | Meaning                                                                                                                     |
| --------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| genre     | 0.24   | best genre affinity, mean across its genres, plus a bonus for favoured genre pairs (Jellyfin's closest thing to sub-genres) |
| similar   | 0.20   | likeness to the titles that say most about your taste (up to 40); the closest leads, two more add a little                  |
| people    | 0.17   | top matched actors, directors and writers (diminishing: 1, ½, ¼)                                                            |
| quality   | 0.11   | community and critic score, steeper for users who watch well-rated titles                                                   |
| tags      | 0.07   | tag affinity                                                                                                                |
| era       | 0.07   | decade affinity relative to the library, smoothed into neighbouring decades                                                 |
| type      | 0.05   | your film/series balance                                                                                                    |
| studio    | 0.04   | studio affinity                                                                                                             |
| runtime   | 0.03   | closeness to your typical film length                                                                                       |
| freshness | 0.02   | recently added                                                                                                              |

The score is then adjusted:

- **Penalties.** Sharing what you turn down (above), and having been on screen in Recommended For You for more than two days without being opened (decays over a week; opening a title pauses it for three days). A card there counts as shown once at least half of it has been visible for a second, once a day. The other rows aren't counted.
- **Film series.** Of each series in the library only the film to watch next stays in, in the place its best film earned: the one after the last you've seen, or the first. A later one you turned down is skipped, and once you've seen the last, it's an earlier one you missed. Nothing is offered while you're part-way through a later one, after turning down the first, or if you disliked the last one you saw (4 or less). A theatrical and an extended cut count as one film, series or not. Being shown counts against the film itself, not its place in the series.
- **Daily rotation.** A small, deterministic per-day jitter, so near-ties swap places day to day without the list becoming random.

**The same all day.** Rows change overnight, or when you watch or rate something, not while you're using them. Impressions and dismissals count from the next day (by the viewer's own clock); a title turned down today only leaves its rows, and the rest closes up.

**Eligibility.** Watched titles, titles in progress (those belong in Continue Watching), series you have started (those belong in Next Up) and dismissed titles are never recommended.

**Strength.** Strong means top 10% of films or of shows _and_ backed by a specific signal (similarity, a person or a strong genre match). Good means top 35%. Everything else is exploratory. Each pick carries its strongest reason ("Because you watched Arrival", "Directed by Denis Villeneuve", "Matches your taste in Thriller").

**Films and shows.** The row holds as many films as your own balance of the two calls for, starting out from the library's (`mix.ts`). Films are ranked against films and shows against shows, then dealt out evenly along the row.

**Diversity.** Each of the two is picked by maximal marginal relevance (λ = 0.22), so the row isn't ten near-identical titles.

## Outputs

- **Recommended For You**: the diversified top 20.
- **Personalised sections**: "Because you watched X" (the two strongest seeds with at least four similar titles not shown above; closeness leads, and your taste in general settles the rest), a recurring director, writer or actor, your favourite genre pairing, and a favoured decade. The three that overlap least with the main row are shown.
- **Discover**: the long tail. Well-rated titles that have sat unwatched for a while, chosen by a daily seeded shuffle and excluding what is already shown above.
- **Cold start**: with no history, ranking falls back to quality, freshness and a daily seed, and everything is labelled exploratory.

## Updating

History is refetched when its two-minute cache expires, and immediately after playback stops. What you just finished or started leaves the rows as soon as the history is back, without waiting for the library. The lookups by person are repeated when your viewing, the size of the library or the day changes, and otherwise at most every ten minutes; the rows stay up meanwhile. With Home left open, the rows move on at midnight.

## Tests

`npm test` runs the tests next to the code, which cover:

- engagement ordering, and scores against Jellyfin's likes
- negative signals, and what a run of dismissals does and doesn't lower
- support thresholds
- library-baseline discounting
- preference matching
- eligibility exclusions
- similarity and people signals with reasons
- how alike titles are (`similarity.test.ts`)
- impression fatigue by day (`impressions.test.ts`), and the same rows all day
- film series in order (`collections.test.ts`)
- the share of films and shows
- watching something since the library was fetched, and films kept twice (`input.test.ts`)
- what's asked of the server, and titles like another (`data.test.ts`, `similar.test.ts`)
- keeping count of what was shown (`feedback.test.ts`)
- user separation
- cold start
