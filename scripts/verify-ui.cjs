// Run with node scripts/verify-workflows.cjs --ui after a production build.
// Reuse the intercepted Jellyfin fixture. No accounts, media files or network required.
const sizes = [
  ["mobile", 320, 680], ["mobile", 360, 740], ["mobile", 390, 844], ["mobile", 430, 932],
  ["mobile", 812, 375], ["mobile", 768, 1024], ["desktop", 768, 768], ["desktop", 1024, 768],
  ["desktop", 1366, 768], ["desktop", 1920, 1080], ["tv", 1600, 900],
  ...[["mobile", 320, 680], ["mobile", 812, 375], ["desktop", 768, 1024], ["desktop", 1366, 768], ["tv", 1600, 900]].map(s => [...s, "network"]),
];
function prepare({ all, shows, eps }) {
  all.push({ ...shows[3], Id: "m0", Type: "Movie", RunTimeTicks: 75600000000 },
    { Id: "pl", Type: "Playlist", Name: "Weekend", ChildCount: 0, UserData: {} });
  for (const item of all) {
    item.ImageTags = { Primary: "p", Logo: "logo" };
    item.BackdropImageTags = ["art"];
  }
  eps[1].Trickplay = { ep2: { 320: { ThumbnailCount: 120, Interval: 10000, TileWidth: 10, TileHeight: 12, Width: 320, Height: 180 } } };
}

async function check({ page, width, height, platform, origin, errors, mode }) {
  const size = platform + " " + width + "x" + height + " " + mode;
  const mobile = platform === "mobile";
  const tv = platform === "tv";
  const problems = [];
  const test = (ok, msg) => { if (!ok) problems.push(msg); };
  const el = (s) => page.locator(s).first();
  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  const go = async (path, selector) => {
    await page.goto(origin + path + (path.includes("?") ? "&" : "?") + "platform=" + platform);
    await el(selector).waitFor();
    await page.waitForTimeout(100);
    test(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + " horizontal overflow");
  };
  const hit = async (selector) => {
    const node = el(selector);
    await node.waitFor();
    const actual = await node.evaluate(e => {
      const r = e.getBoundingClientRect();
      const p = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return e.contains(p) ? null : (p?.className || "offscreen");
    });
    test(actual === null, selector + " obscured by " + actual);
  };
  const fits = async (selector) => {
    const node = el(selector);
    await node.waitFor();
    test(await node.evaluate(e => e.scrollWidth <= e.clientWidth + 1), selector + " contents exceed width");
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  };
  if (mode === "routes") await page.route("**/Users/Me*", r => r.fulfill({ json: { Id: "audit", Name: "AlexandriaHarrisonSmith", ServerId: "demo", Configuration: {}, Policy: { IsAdministrator: true } } }));
  await page.route("**/Users", r => r.fulfill({ json: [] }));
  await page.route("**/Library/VirtualFolders*", r => r.fulfill({ json: [] }));
  await page.route("**/Items/*/Images/*", r => r.fulfill({ contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140"><rect width="100%" height="100%" fill="#234"/></svg>' }));
  await page.route("**/Items/*/Images", r => r.fulfill({ json: [] }));
  await page.route("**/Items/*/Images?*", r => r.fulfill({ json: [] }));
  await page.route("**/RemoteImages*", r => r.fulfill({ json: { Images: [], TotalRecordCount: 0, Providers: [] } }));
  try {
    if (mode === "network") {
      await go("/", ".offline-bar");
      await fits(".offline-bar");
      await btn("Delete download").click();
      await hit(".dl-dialog__foot button");
      test(await btn("Cancel").evaluate(e => document.activeElement === e), "cancel has initial focus");
      await btn("Cancel").click();
      await btn("Delete download").click();
      await btn("Delete").click();
      await btn("Delete download").waitFor({ state: "hidden" });
    } else await checkRoutes();
  } catch (e) {
    problems.push(e.message.slice(0, 420), page.url(), (await page.locator("body").innerText()).slice(0, 340));
  }
  if (errors.length) problems.push(...errors);
  if (problems.length) {
    console.error(size, problems);
    process.exitCode = 1;
    return false;
  }
  console.log(size, "passed");
  return true;

  async function checkRoutes() {
    await go("/", ".row--solo .card__link");
    test(await el(".row--solo .card").evaluate(e => e.offsetWidth >= Math.min(280, innerWidth - 32)), "single card width");
    if (!tv) {
      await btn("Featured settings").click();
      await hit('[aria-label="Close settings"]');
      await btn("Close settings").click();
      await el(".mb-settings").waitFor({ state: "hidden" });
      await el(".nav__avatar").click();
      await page.keyboard.press("End");
      test(await page.evaluate(() => document.activeElement.innerText.includes("Sign out")), "menu End");
      await hit(".menu__panel .menu__item:last-child");
      await page.keyboard.press("Home");
      test(await page.evaluate(() => document.activeElement.classList.contains("menu__item")), "menu Home");
      await escape();
      test(await el(".nav__avatar").evaluate(e => document.activeElement === e), "menu focus return");
    }
    if (mobile) {
      test(await page.locator(".tabbar__item").count() === 5, "tab count");
      await btn("More").click();
      await el('.mobile-links a[href="/playlists"]').waitFor();
      await escape();
      await btn("Browse").click();
      await el('.mobile-links a[href="/anime"]').click();
      await page.waitForURL("**/anime");
    } else if (!tv) await fits(".nav__links");
    await el('a[href="/hub"]').first().waitFor({state:"attached"});
    await go("/anime", ".letters button, .grid .card");
    await el(".grid .card").waitFor();
    if (!mobile) {
      await page.evaluate(() => scrollBy(0, 560));
      await page.waitForTimeout(120);
      await hit(".letters button");
      test(await page.evaluate(() => document.querySelector(".letters").getBoundingClientRect().top >= document.querySelector(".toolbar").getBoundingClientRect().bottom), "index overlaps toolbar");
      await page.evaluate(() => scrollTo(0, 0));
    }
    await el(".toolbar__filters").click();
    await fits(".toolbar");
    test(await el(".filters__chips button").getAttribute("aria-pressed") === "true", "filter state");
    if (mobile) test((await el(".filters__label").boundingBox()).height < 36, "label space");
    await go("/search?q=GATE&type=genres", '.search__filters [aria-pressed="true"]');
    await hit(".search__filters .is-active");
    if (tv) {
      await page.keyboard.press("Tab");
      await el(".search__filters .is-active").focus();
      test(await el(".search__filters .is-active").evaluate(e => getComputedStyle(e).color === "rgb(11, 11, 12)"), "selected TV contrast");
    }
    await go("/details/a0", '[data-label="Rate"]');
    await el('[data-label="Rate"]').click();
    await el(".rate__star").click();
    await hit(".rate__actions button:last-child");
    await hit(".rate__actions button:first-of-type");
    test(await el("#root").evaluate(e => e.inert), "rating background is interactive");
    if (width <= 520) test(await page.locator(".rate__star").evaluateAll(es => new Set(es.map(e => e.offsetTop)).size === 2), "star rows");
    await page.mouse.move(1,1);
    await page.keyboard.press("9");
    await page.keyboard.press("-");
    await el(".rate__star-part").waitFor();
    await btn("Save").click();
    await el(".rate").waitFor({ state: "hidden" });
    test(await el("#root").evaluate(e => !e.inert), "inert after close");
    await btn("Add to queue").click();
    await btn("Remove from queue").waitFor();
    await go("/details/m0", '[data-label="Download"]');
    await el('[data-label="Download"]').click();
    await hit(".dl-dialog__foot button:last-child");
    await fits(".dl-dialog");
    await btn("Cancel").click();
    await page.locator(".dl-dialog").waitFor({ state: "hidden" });
    await btn("Add to queue").click();
    await btn("Remove from queue").waitFor();
    await btn("Play next").click();
    await el('a[href="/hub/queue"]').click();
    await el(".hub-line a.hub-grow").waitFor();
    test(await el(".hub-line a.hub-grow").getAttribute("href") === "/details/m0", "play next order");
    await go("/details/ep2", ".hero__actions");
    if (mobile) {
      test(await el(".hero__actions").evaluate(e => {
        const icons = Array.from(e.querySelectorAll("[data-label]"));
        return e.offsetWidth > Math.min(innerWidth - 50, 700) && icons.every((a, i) => {
          const b = icons[i - 1];
          return !b || b.offsetTop !== a.offsetTop || a.offsetLeft - b.offsetLeft >= 70;
        });
      }), "episode spacing");
    }
    await go("/details/a0", '[data-label="More"]');
    for (const label of ["Identify", "Edit metadata", "Edit images", "Add to playlist"]) {
      await el('[data-label="More"]').click();
      await el('.cmenu__item:has-text("' + label + '")').click();
      await fits(".mdialog__body");
      await escape();
    }
    await go("/profile", ".profile__avatar");
    test(await el(".profile__avatar").evaluate(e => Math.abs(e.offsetWidth - e.offsetHeight) <= 1), "avatar shape");
    await el('button:text-is("Settings")').click();
    for (const link of await page.locator(".settings__link").all()) {
      await link.click();
      if (await link.getAttribute("data-section") === "display") {
        await fits('[aria-label="Interface"]');
        test(await page.locator('[aria-label="Interface"] [role=radio]').count() === 4, "interface options");
      }
      await page.waitForTimeout(100);
      test(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "settings overflow");
    }
    await go("/vault", ".vstat__value");
    await go("/hub/health", ".health-ring");
    test((await el(".health-ring").innerText()) === "—", "unscanned availability");
    await go("/hub/history", 'text=Nothing watched yet');
    await hit(".hub-tabs .is-active");
    await btn("Export sessions & ratings").waitFor();
    await page.evaluate(() => localStorage.setItem("argent.sessions.audit@" + encodeURIComponent("https://argent.test/mock"),
      JSON.stringify([{ at: Date.now(), seconds: 3600, id: "a0", title: "Gate", genres: [], studios: [], engine: "test" }])));
    await go("/hub/history", ".watch-bars");
    test(await page.locator(".watch-bars [role=img]").count() === 28, "daily chart");
    await el('[aria-label="Viewing year"]').selectOption({ index: 1 });
    test(await page.locator(".watch-bars [role=img]").count() === 12, "monthly chart");
    await go("/hub/feedback", ".hub-tabs");
    await hit(".hub-tabs .is-active");
    await go("/playlists", "text=Weekend");
    await el("text=Empty · Add titles").waitFor();
    test(await page.locator(".playlists__grid .card__play").count() === 0, "play on empty playlist");
    await el(".playlists__grid .card__link").click({ button: "right" });
    await el(".cmenu").waitFor();
    test(await page.getByRole("menuitem", { name: "Play", exact: true }).count() === 0, "play in empty playlist menu");
    await escape();
    await go("/watchlist", ".state, .card");
    await page.route("**/Sessions*", r => r.fulfill({ json: [{
      Id: "s", DeviceId: "browser", DeviceName: "Living Room TV", Client: "Argent", SupportsRemoteControl: true,
      NowPlayingItem: { Id: "ep2", Type: "Episode", SeriesName: "A long journey across the mountains", Name: "Chapter Two",
        RunTimeTicks: 14400000000, IndexNumber: 2, ParentIndexNumber: 1 },
      PlayState: { IsPaused: true, PositionTicks: 920000000, VolumeLevel: 67 },
    }] }));
    await go("/together", 'button:has-text("Living Room TV")');
    await el('button:has-text("Living Room TV")').click();
    await fits(".remote__buttons");
    test(await el(".remote__buttons").evaluate(e => {
      const b = e.querySelectorAll("button");
      return b.length === 6 && b[2].offsetLeft === b[5].offsetLeft && b[5].offsetTop > b[2].offsetTop;
    }), "remote control grouping");
  }
}
module.exports = { sizes, prepare, check };
