// Run from the repository root against dist. All API traffic is intercepted in Chromium.
const { chromium } = require("playwright-core");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const origin = "https://argent.test";
    const shows = [
      "GATE",
      "Steins;Gate",
      "Steins;Gate 0",
      "Overgeared",
      "That Time I Got Reincarnated as a Slime",
      "Skyline",
      "Amber Road",
      "Driftwood",
      "Autumn Rising",
      "Snowfall",
      "The Lost Castle",
      "Pine Island",
      "Blue Echo",
      "The Long Way",
      "Dragon Ball",
      "Dragon Ball Z",
      "The Walking Dead",
      "Fear the Walking Dead",
      "The Walking Dead: Dead City",
    ].map((Name, i) => ({
      Id: "a" + i,
      Name,
      Type: "Series",
      ProductionYear: 2010 + i,
      CommunityRating: i % 3 === 0 ? 10 : 8,
      Genres: ["Fantasy", "Adventure"],
      Tags: ["Isekai"],
      Studios: [{ Name: "Studio" }],
      ImageTags: {},
      ProviderIds: { Tmdb: String(9000 + i) },
      Status: "Continuing",
      UserData: { Played: false, IsFavorite: false, UnplayedItemCount: 12 },
      ChildCount: 1,
      RecursiveItemCount: 12,
      Overview: "A long journey across the mountains changes everything for a reluctant group of adventurers.",
    }));
    const eps = [1, 2, 3, 5].map((i) => ({
      Id: "ep" + i,
      Name: "Chapter " + i,
      Type: "Episode",
      ParentIndexNumber: 1,
      SeriesId: "a0",
      SeriesName: "GATE",
      SeasonId: "S1",
      IndexNumber: i,
      RunTimeTicks: 14400000000,
      UserData: { Played: i === 1 },
      ImageTags: {},
      Overview: "A new challenge.",
    }));
    const season = { Id: "S1", Name: "Season 1", Type: "Season", SeriesId: "a0", IndexNumber: 1, ChildCount: 4, UserData: { Played: false } };
    const views = [
      { Id: "anime", Name: "Anime", Type: "CollectionFolder", CollectionType: "tvshows" },
      { Id: "films", Name: "Movies", Type: "CollectionFolder", CollectionType: "movies" },
      { Id: "tv", Name: "Series", Type: "CollectionFolder", CollectionType: "tvshows" },
    ];
    const wrap = (Items) => ({ Items, TotalRecordCount: Items.length, StartIndex: 0 });
    const account = { serverUrl: origin + "/mock", userId: "audit", serverId: "demo", serverName: "Demo", userName: "Demo", accessToken: "fixture" };
    const all = [...shows, ...eps, season];
    const ui = process.argv.includes("--ui") ? require("./verify-ui.cjs") : null;
    if (ui) ui.prepare({ all, shows, eps });
    let count = 0;
    for (const [platform, width, height, mode = "routes"] of ui ? ui.sizes : [
      ["desktop", 1366, 768],
      ["mobile", 390, 844],
      ["mobile", 320, 760],
      ["tv", 1600, 900],
      ["desktop", 768, 1024],
      ...["network", "proxy502", "proxy503", "401", "hidden"].map((mode) => ["desktop", 1366, 768, mode]),
    ]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: platform === "mobile" });
      await context.addInitScript((a) => {
        localStorage.setItem("argent.accounts", JSON.stringify([a]));
        localStorage.setItem("argent.activeAccount", "demo:audit");
      }, account);
      await context.addInitScript((mode) => {
        if (mode === "hidden")
          localStorage.setItem(
            "argent.homeRows.audit",
            JSON.stringify({
              rows: {
                hidden: [
                  "recommended",
                  "personal-1",
                  "personal-2",
                  "personal-3",
                  "discover",
                  "genres",
                  "watchlist",
                  "coming-up",
                  "anime",
                  "series",
                  "movies",
                  "collections",
                  "recent",
                ],
                at: 1,
                order: [],
              },
            }),
          );
        if (["network", "proxy502", "proxy503", "401"].includes(mode))
          localStorage.setItem(
            "argent.downloads.demo-audit",
            JSON.stringify([
              {
                id: "m",
                state: "done",
                item: { Id: "m", Name: "Saved offline", Type: "Movie" },
                files: { subtitles: [] },
                segments: [],
                bytes: 1048576,
                total: 1048576,
                position: 0,
                addedAt: Date.now(),
                quality: "high",
              },
            ]),
          );
      }, mode);
      // Measure the first reachable card and the longest key-to-paint delay on the same fixtures each run.
      await context.addInitScript(() => {
        window.timings = { firstCard: null, keyDelay: 0 };
        const observer = new MutationObserver(() => {
          const card = document.querySelector('main a[href^="/details/"], main a[href^="/play/"]');
          if (card && card.getBoundingClientRect().width) {
            window.timings.firstCard = Math.round(performance.now());
            observer.disconnect();
          }
        });
        observer.observe(document, { childList: true, subtree: true });
        document.addEventListener(
          "keydown",
          () => {
            const at = performance.now();
            requestAnimationFrame(() => {
              window.timings.keyDelay = Math.max(window.timings.keyDelay, Math.round(performance.now() - at));
            });
          },
          true,
        );
      });
      const page = await context.newPage();
      let errors = [],
        requests = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await context.routeWebSocket("**/*", (ws) => {});
      await context.route("**/*", async (r) => {
        const req = r.request(),
          url = new URL(req.url()),
          p = url.pathname,
          q = url.searchParams;
        if (url.origin === "https://graphql.anilist.co") {
          const node = (id, title) => ({
            id,
            type: "ANIME",
            format: "TV",
            isAdult: false,
            title: { english: title },
            episodes: 3,
            averageScore: 90,
            genres: ["Fantasy"],
            status: "FINISHED",
            startDate: { year: 2010, month: 12, day: 11 },
          });
          const vars = req.postDataJSON().variables;
          const media = [{ ...node(1, "GATE"), relations: { edges: [{ relationType: "SEQUEL", node: node(3, "Future World") }] } }, node(2, "First World")];
          const data = {
            data: {
              Page: {
                pageInfo: { hasNextPage: vars.page === 1 },
                media: vars.n
                  ? [
                      ...media,
                      { ...node(5, "Ambiguous Pick"), relations: { edges: [{ relationType: "PREQUEL", node: node(1, "GATE") }] } },
                      ...Array.from({ length: 28 }, (_, i) =>
                        node(40 + i, (i % 2 ? "Short " : "An especially long title to test wrapping across multiple lines ") + i),
                      ),
                    ]
                  : vars.page && !vars.text && !vars.id
                    ? [node(2, "First World"), node(200 + vars.page, "More ideas " + vars.page)]
                    : media,
              },
            },
          };
          return r.fulfill({ json: data });
        }
        if (url.origin !== origin) return r.abort();
        if (p.startsWith("/assets/") || p === "/jellyfin-silver.svg") {
          return r.fulfill({ path: path.resolve("dist" + p) });
        }
        if (p === "/argent.config.json") return r.fulfill({ json: { defaultServerUrl: "/mock" } });
        if (req.resourceType() === "document") return r.fulfill({ path: path.resolve("dist/index.html") });
        if (!p.startsWith("/mock")) return r.abort();
        const k = p.slice(5);
        requests.push(k + url.search);
        if (k === "/Users/Me" && mode === "network") return r.abort();
        if (k === "/Users/Me" && ["proxy502", "proxy503", "401"].includes(mode)) return r.fulfill({ status: Number(mode.slice(-3)), body: "" });
        let data = wrap([]);
        if (k === "/Users/Me") data = { Id: "audit", Name: "Demo", ServerId: "demo", Configuration: {}, Policy: { IsAdministrator: false } };
        else if (k === "/UserViews") data = wrap(views);
        else if (k === "/Items") {
          let picks = all.slice();
          const f = (name) => (q.get(name) || "").split(",");
          if (q.get("includeItemTypes")) picks = picks.filter((i) => f("includeItemTypes").includes(i.Type));
          if (q.get("ids")) picks = picks.filter((i) => f("ids").includes(i.Id));
          if (q.get("parentId") === "tv" || q.get("parentId") === "films" || q.get("isFavorite") === "true" || q.get("filters") === "IsResumable") picks = [];
          if (q.has("searchTerm")) picks = picks.filter((i) => i.Name.toLowerCase().includes(q.get("searchTerm").toLowerCase()));
          if (q.has("isPlayed")) picks = picks.filter((i) => i.UserData.Played === (q.get("isPlayed") === "true"));
          if (q.has("minCommunityRating")) picks = picks.filter((i) => i.CommunityRating >= Number(q.get("minCommunityRating")));
          data = wrap(picks);
          data.Items = picks.slice(+(q.get("startIndex") || 0), +(q.get("startIndex") || 0) + +(q.get("limit") || 999));
        } else if (k === "/Items/Latest") data = shows.slice(3, 10);
        else if (k === "/Items/Filters2")
          data = { Genres: ["Adventure", "Fantasy"].map((Name, i) => ({ Id: String(i), Name })), Years: [2020], Tags: [], OfficialRatings: [] };
        else if (k === "/Items/Filters") data = { Genres: ["Adventure", "Fantasy"], Years: [2020], Tags: [], OfficialRatings: [] };
        else if (k === "/Genres")
          data = wrap([
            { Id: "fantasy", Name: "Fantasy" },
            { Id: "adventure", Name: "Adventure" },
          ]);
        else if (k === "/Shows/NextUp") data = wrap([eps[1]]);
        else if (k.endsWith("/Seasons")) data = wrap([season]);
        else if (k.endsWith("/Episodes")) data = wrap(eps);
        else if (k.endsWith("/Similar")) data = wrap(shows.slice(1, 6));
        else if (k.includes("/Images/")) return r.abort();
        else if (k.startsWith("/Items/") && all.find((i) => i.Id === k.slice(7))) data = all.find((i) => i.Id === k.slice(7));
        else if (k.startsWith("/DisplayPreferences")) data = { CustomPrefs: {} };
        else if (k.includes("LocalTrailers") || k.includes("SpecialFeatures") || k.includes("Sessions") || k.includes("SyncPlay")) data = [];
        return r.fulfill({ json: data });
      });

      page.setDefaultTimeout(7500);
      if (ui) {
        const passed = await ui.check({ page, width, height, platform, origin, errors, mode });
        await context.close();
        if (passed) count++;
        continue;
      }
      const routes = [
        "/",
        "/anime",
        "/search?q=anime%20rated%2010",
        "/search?q=GATE",
        "/details/a0",
        "/vault",
        "/watchlist",
        "/profile",
        "/downloads",
        "/hub",
        "/hub?id=a0",
        "/hub/queue",
        "/hub/history",
        "/hub/health",
        "/hub/calendar",
        "/hub/discover",
        "/hub/feedback",
        "/search?q=anime%20unstarted%20isekai",
      ];
      for (const route of mode === "routes" ? routes : ["/"]) {
        requests = [];
        await page.goto(origin + route + (route.includes("?") ? "&" : "?") + "platform=" + platform, { waitUntil: "domcontentloaded" });
        await page
          .locator("body")
          .filter({ hasText: /Demo|Argent|Home|Search/ })
          .waitFor();
        if (route === "/details/a0") await page.getByText("GATE", { exact: true }).first().waitFor();
        if (route === "/search?q=anime%20rated%2010") await page.getByText("Community 10+", { exact: false }).first().waitFor();
        if (route === "/hub") await page.getByText("Saved franchises", { exact: false }).first().waitFor();
        await page.waitForTimeout(route === "/" ? 1250 : 450);
        const label = mode + " " + platform + " " + width + " " + route;
        const info = await page.evaluate(() => ({
          text: document.body.innerText,
          overflow: document.documentElement.scrollWidth - innerWidth,
          unnamed: [...document.querySelectorAll("button,a,input,select")]
            .filter(
              (e) =>
                e.getBoundingClientRect().width &&
                !e.innerText &&
                !e.title &&
                !e.getAttribute("aria-label") &&
                !e.getAttribute("aria-labelledby") &&
                !e.getAttribute("placeholder") &&
                !e.labels?.length &&
                !e.querySelector("img[alt]"),
            )
            .map((e) => e.outerHTML.slice(0, 100)),
        }));
        if (route === "/" && mode === "routes") {
          assert.equal(requests.filter(p => p.startsWith("/UserViews?")).length, 1, label + " duplicate views");
        }
        if (["/hub/queue", "/hub/health", "/hub/history"].includes(route)) {
          assert.ok(!requests.some(p => p.includes("limit=1500")), label + " unnecessary library scan");
        }
        assert.deepEqual(errors, [], label);
        assert.equal(info.overflow, 0, label);
        assert.deepEqual(info.unnamed, [], label);
        if (route === "/hub/discover" && platform === "tv") {
          const menu = page.locator(".more-actions > summary").first();
          await menu.focus();
          await page.keyboard.press("Enter");
          await page.getByRole("button", { name: "+ Calendar", exact: true }).first().waitFor();
        }
        if (mode === "401") {
          assert.match(info.text, /Sign in again/);
          assert.doesNotMatch(info.text, /Saved offline/);
        }
        if (["network", "proxy502", "proxy503"].includes(mode)) assert.match(info.text, /Saved offline/);
        if (mode === "hidden")
          assert.equal(
            requests.some((p) => p.includes("limit=4000")),
            false,
          );
        if (platform === "tv" && route === "/search?q=GATE") {
          await page.keyboard.press("ArrowDown");
          await page.waitForTimeout(170);
          await page.keyboard.press("ArrowDown");
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("href")), "/details/a0");
        }
        count++;
        const timing = await page.evaluate(() => window.timings);
        console.log(
          label,
          requests.length,
          "requests",
          timing.firstCard == null ? "" : timing.firstCard + " ms to card",
          timing.keyDelay ? timing.keyDelay + " ms key delay" : "",
        );
        if (platform === "tv" && route === "/search?q=GATE") {
          await page.keyboard.press("Enter");
          await page.waitForURL("**/details/a0*");
          await page.goBack();
          await page.waitForTimeout(500);
          console.log("TV focus on return", await page.evaluate(() => document.activeElement?.getAttribute("href") || document.activeElement?.tagName));
          assert.deepEqual(errors, [], label);
        }
      }
      if (mode === "routes" && [1366, 320].includes(width)) {
        const btn = (name) => page.getByRole("button", { name, exact: true });
        const go = async (path) => {
          await page.goto(origin + path + (path.includes("?") ? "&" : "?") + "platform=" + platform);
          await page.waitForTimeout(500);
        };
        const check = async (word) => {
          await page.getByText(word, { exact: false }).first().waitFor();
          console.log(platform, "OK", word);
        };
        try {
          await go("/hub?id=a16");
          await check("3 of 7 shows in library");
          assert.equal(await page.locator(".story-grid .story").count(), 7);
          await go("/hub?id=a14");
          await check("Dragon Ball Z");
          await go("/hub?id=a0");
          await page.locator(".season-toggle").first().click();
          await check("Season 1 · 4 episodes");
          await check("Check numbering · S1 E04");
          await btn("Save franchise").click();
          await check("Saved");
          await btn("Search AniList").click();
          await check("Related titles");
          await btn("Related titles").first().click();
          await check("Future World");
          await btn("Add these 3 entries").click();
          await check("1 of 3 matched");
          await btn("Spoiler protection · Off").click();
          await check("Spoiler protection · On");
          await go("/details/a0");
          await check("Unwatched episode");
          await btn("Add to queue").click();
          await go("/hub/queue");
          await check("Play queue");
          await go("/hub/discover");

          await check("First World");
          const list = await page.locator(".discovery").innerText();
          if (list.includes("GATE") || list.includes("Ambiguous Pick")) throw Error("owned or uncertain work shown");
          assert.equal(await page.getByText("Check matches", { exact: true }).count(), 0);
          const offsets = await page.locator(".suggestion").evaluateAll((cards) => {
            const rows = new Map();
            for (const card of cards) {
              const y = card.getBoundingClientRect().top;
              const pos = card.querySelector(".add-choice").getBoundingClientRect().top;
              if (!rows.has(y)) rows.set(y, []);
              rows.get(y).push(pos);
            }
            return Array.from(rows.values(), (positions) => Math.max(...positions) - Math.min(...positions));
          });
          assert.ok(offsets.length > 1 && offsets.every((diff) => diff < 1));
          for (const n of [1, 2]) {
            await page.locator(".feed-end").evaluate((el) => el.scrollIntoView());
            await check("More ideas " + n);
          }
          await check("You’ve reached the end");
          assert.equal(await page.locator(".discovery .poster-link").getByText("First World", { exact: true }).count(), 1);
          console.log("Owned title filtered, aligned buttons and pagination verified");
          await btn("Save suggestion").first().click();
          await go("/hub/discover");
          await btn("Saved suggestions · 1").click();
          await check("First World");
          await page.locator(".more-actions > summary").first().click();
          await btn("+ Calendar").first().click();
          await btn("Remove suggestion").first().click();
          await check("No saved suggestions");
          await go("/hub/calendar");
          await check("First World");
          await btn("Show date").first().click();
          await check("December 2010");
          await btn("Next month").click();
          await check("January 2011");
          await btn("Today").click();
          await go("/search?q=anime%20rated%2010");
          await check("Community 10+");
          await btn("+ Pin on Home").click();
          await check("Unpin from Home");
          await go("/");
          await check("anime rated 10");
          assert.equal(await page.locator(".home__rows > .studio-actions").count(), 0);
          if (errors.length) throw Error(errors.join(" "));
        } catch (e) {
          console.log((await page.locator("body").innerText()).slice(0, 1200), errors);
          throw e;
        }
      }
      await context.close();
    }
    console.log(count + (ui ? " UI configurations passed" : " route and outage checks passed"));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
