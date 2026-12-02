/**
 * Usage stats for the "ScreenTime Real Usage" dashboard: how many families,
 * parents and TVs really use the app. Reads Firestore + Firebase Auth with the
 * admin SDK (read-only: it never writes to Firebase) and writes anonymized,
 * aggregated JSON files, one per dashboard section, as {rows, meta}.
 *
 *   gcloud auth application-default login
 *   GCLOUD_PROJECT=<project-id> [DEV_EMAIL=<your-google-email>] node scripts/usageStats.js [outDir]
 *
 * Optional DEV_EMAIL leaves out the family that address owns (e.g. your own
 * test family); unset, every family counts. No address is written to the output. outDir defaults to
 * scripts/usage-stats/ (gitignored). Upload the files to the dashboard's
 * sources to refresh it. AS_OF=<ISO time> pins "now" for reproducible windows.
 *
 * Not deployed (firebase.json ignores functions/scripts).
 */
const fs = require("fs");
const path = require("path");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const OUT_DIR = path.resolve(process.argv[2] || path.join(__dirname, "usage-stats"));
initializeApp();
const db = getFirestore();
const plain = (o) => JSON.parse(JSON.stringify(o, (k, v) => (v && v._seconds !== undefined ? v._seconds * 1000 : v)));

// Everything the stats need, kept in memory only (it includes emails).
async function load() {
  const out = {};
  out.families = (await db.collection("families").get()).docs.map((d) => ({ id: d.id, ...plain(d.data()) }));
  out.devices = (await db.collection("devices").get()).docs.map((d) => ({ id: d.id, ...plain(d.data()) }));
  out.users = (await db.collection("users").get()).docs.map((d) => ({ id: d.id, ...plain(d.data()) }));
  for (const g of ["usage", "requests", "bonusLog", "limits", "settings", "apps"]) {
    out[g] = (await db.collectionGroup(g).get()).docs
      .filter((d) => d.ref.path.startsWith("families/"))
      .map((d) => ({ path: d.ref.path, fam: d.ref.path.split("/")[1], id: d.id, ...plain(d.data()) }));
  }
  const tvApps = (await db.collectionGroup("tvApps").get()).docs;
  out.tvAppsPerFamily = {};
  tvApps.forEach((d) => { const f = d.ref.path.split("/")[1]; out.tvAppsPerFamily[f] = (out.tvAppsPerFamily[f] || 0) + 1; });
  let auth = [], tok;
  do { const r = await getAuth().listUsers(1000, tok); auth = auth.concat(r.users); tok = r.pageToken; } while (tok);
  out.auth = auth.map((u) => ({
    uid: u.uid, email: u.email || null, anon: u.providerData.length === 0,
    providers: u.providerData.map((p) => p.providerId),
    created: Date.parse(u.metadata.creationTime), lastSignIn: u.metadata.lastSignInTime ? Date.parse(u.metadata.lastSignInTime) : null,
    lastRefresh: u.metadata.lastRefreshTime ? Date.parse(u.metadata.lastRefreshTime) : null,
  }));
  return out;
}

function analyze(r) {
  const NOW = Date.parse(process.env.AS_OF || new Date().toISOString());
  const DAY = 864e5;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const monday = (ms) => {
    const d = new Date(ms);
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.getTime();
  };
  const auth = Object.fromEntries(r.auth.map((a) => [a.uid, a]));
  const dev = (process.env.DEV_EMAIL || "").toLowerCase();
  const isDev = (f) => dev && (auth[f.ownerUid]?.email || "").toLowerCase() === dev;
  // Families that never connected a TV are also left out when they are
  //  - a duplicate: the same owner has another family that did connect one, or
  //  - pre-launch: created before the public launch (likely testers).
  // Pre-launch owners are left out of the parent count too.
  const LAUNCH = Date.parse("2026-08-31T00:00:00Z");
  const everConnected = new Set([...r.usage.map((u) => u.fam), ...r.devices.map((d) => d.familyId)]);
  const isDuplicate = (f) =>
    !everConnected.has(f.id) &&
    r.families.some((o) => o.id !== f.id && o.ownerUid === f.ownerUid && everConnected.has(o.id));
  const isPreLaunch = (f) => !everConnected.has(f.id) && (auth[f.ownerUid]?.created ?? Infinity) < LAUNCH;
  const fams = r.families.filter((f) => !isDev(f) && !isDuplicate(f) && !isPreLaunch(f));
  const famIds = new Set(fams.map((f) => f.id));
  const devUids = new Set([
    ...r.families.filter(isDev).flatMap((f) => Object.keys(f.roles || {})),
    ...r.families.filter(isPreLaunch).map((f) => f.ownerUid),
  ]);
  console.log(`Excluded: ${r.families.filter(isDuplicate).length} duplicate, ${r.families.filter(isPreLaunch).length} pre-launch families`);
  const usage = r.usage.filter((u) => famIds.has(u.fam) && /^\d{4}-\d\d-\d\d$/.test(u.id));
  const hoursOf = (u) =>
    Object.values(u.perAppMillis || {}).reduce((s, v) => s + (typeof v === "number" ? v : 0), 0) / 36e5;

  // Per-family facts. A "TV day" is one usage doc: one local day the TV tracked.
  // Activity time is the doc's updatedAt, or a paired TV's heartbeat / sign-in refresh.
  const per = fams.map((f) => {
    const u = usage.filter((x) => x.fam === f.id);
    const devs = r.devices.filter((d) => d.familyId === f.id);
    const tvActivity = devs.map((d) => Math.max(d.lastSeen || 0, auth[d.id]?.lastRefresh || 0));
    const last = Math.max(0, ...u.map((x) => x.updatedAt), ...tvActivity);
    const first = u.length ? Math.min(...u.map((x) => x.updatedAt)) : null;
    const lim = (id) => r.limits.find((l) => l.fam === f.id && l.id === id);
    const overall = lim("overall");
    const tf = lim("timeFrame");
    return {
      id: f.id,
      created: auth[f.ownerUid]?.created ?? null,
      parents: Object.keys(f.roles || {}).length,
      tvs: devs.length,
      tvDays: u.length,
      first,
      last: last || null,
      hours: u.reduce((s, x) => s + hoursOf(x), 0),
      dailyLimit: !!(overall && overall.overallDailyMinutes > 0),
      timeWindow: !!(tf && tf.enabled),
      perApp: r.apps.filter((a) => a.fam === f.id).length,
      requests: r.requests.filter((x) => x.fam === f.id).length,
      bonus: r.bonusLog.filter((x) => x.fam === f.id).length,
    };
  });
  const active = (p, days) => p.last && p.last > NOW - days * DAY;
  const connected = (p) => p.tvDays > 0 || p.tvs > 0;
  const status = (p) =>
    !connected(p) ? "Never connected a TV"
    : active(p, 7) ? "Active this week"
    : active(p, 30) ? "Active this month"
    : "Stopped";
  const real = per.filter((p) => p.tvDays >= 3);
  const google = r.auth.filter((a) => !a.anon && !devUids.has(a.uid));
  const tvSignins = r.auth.filter((a) => a.anon);
  const allTvs = r.devices.filter((d) => famIds.has(d.familyId));
  const tvActive = (d) => Math.max(d.lastSeen || 0, auth[d.id]?.lastRefresh || 0) > NOW - 7 * DAY;
  const act7 = per.filter((p) => connected(p) && active(p, 7));
  const act30 = per.filter((p) => connected(p) && active(p, 30));
  const act7Ids = new Set(act7.map((p) => p.id));
  const recent = usage.filter((u) => u.updatedAt > NOW - 7 * DAY && act7Ids.has(u.fam));

  const out = {};
  out.summary = [
    { metric: "parents", label: "Parent accounts", value: google.length },
    { metric: "families", label: "Families created", value: fams.length },
    { metric: "tv_signins", label: "TV app sign-ins", value: tvSignins.length },
    { metric: "families_tv", label: "Families that connected a TV", value: per.filter(connected).length },
    { metric: "families_real", label: "Families with 3+ days of TV use", value: real.length },
    { metric: "families_active_30", label: "Families active in last 30 days", value: act30.length },
    { metric: "families_active_7", label: "Families active in last 7 days", value: act7.length },
    { metric: "tvs_paired", label: "TVs paired now", value: allTvs.length },
    { metric: "tvs_active_7", label: "TVs online in last 7 days", value: allTvs.filter(tvActive).length },
    {
      metric: "hours_per_family_day",
      label: "Avg tracked TV hours per family per day, last 7 days",
      value: recent.length ? +(recent.reduce((s, u) => s + hoursOf(u), 0) / recent.length).toFixed(1) : 0,
    },
    { metric: "multi_parent", label: "Families with 2+ parents", value: per.filter((p) => p.parents > 1).length },
    { metric: "multi_tv", label: "Families with 2+ TVs", value: per.filter((p) => p.tvs > 1).length },
  ];

  out.funnel = [
    { step: "Signed in with Google", count: google.length },
    { step: "Created a family", count: fams.length },
    { step: "Connected a TV", count: per.filter(connected).length },
    { step: "Used it 3+ days", count: real.length },
    { step: "Active last 30 days", count: act30.length },
    { step: "Active last 7 days", count: act7.length },
  ];

  // Weekly: families whose TV tracked any time that week (by server update time).
  out.weekly = [];
  for (let a = monday(Date.parse("2026-09-01")); a <= NOW; a += 7 * DAY) {
    const b = a + 7 * DAY;
    const inWeek = usage.filter((u) => u.updatedAt >= a && u.updatedAt < b);
    out.weekly.push({
      week: iso(a),
      active_families: new Set(inWeek.map((u) => u.fam)).size,
      new_families: per.filter((p) => p.created >= a && p.created < b).length,
      first_tv_use: per.filter((p) => p.first >= a && p.first < b).length,
      tracked_hours: +inWeek.reduce((s, u) => s + hoursOf(u), 0).toFixed(1),
    });
  }

  out.daily = [];
  for (let t = Date.parse(iso(NOW - 59 * DAY)); t <= NOW; t += DAY) {
    const day = usage.filter((u) => u.updatedAt >= t && u.updatedAt < t + DAY);
    out.daily.push({
      date: iso(t),
      active_families: new Set(day.map((u) => u.fam)).size,
      tracked_hours: +day.reduce((s, u) => s + hoursOf(u), 0).toFixed(1),
    });
  }

  const ordered = [...per].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  out.families = ordered
    .filter(connected)
    .map((p) => ({
      family: "Family " + String(ordered.indexOf(p) + 1).padStart(2, "0"),
      status: status(p),
      joined: p.created ? iso(p.created) : null,
      last_active: p.last ? iso(p.last) : null,
      tv_days: p.tvDays,
      tv_hours: +p.hours.toFixed(1),
      tvs: p.tvs,
      parents: p.parents,
      daily_limit: p.dailyLimit ? "Yes" : "No",
      time_window: p.timeWindow ? "Yes" : "No",
      app_rules: p.perApp,
      time_requests: p.requests,
    }))
    .sort((a, b) => (b.last_active || "").localeCompare(a.last_active || "") || b.tv_days - a.tv_days);

  out.status = ["Active this week", "Active this month", "Stopped", "Never connected a TV"].map((s) => ({
    status: s,
    families: per.filter((p) => status(p) === s).length,
  }));

  out.features = [
    ["Daily time limit", (p) => p.dailyLimit],
    ["Allowed-hours window", (p) => p.timeWindow],
    ["Per-app rules", (p) => p.perApp > 0],
    ["Kid asked for more time", (p) => p.requests > 0],
    ["Parent gave bonus time", (p) => p.bonus > 0],
    ["2+ parents", (p) => p.parents > 1],
    ["2+ TVs", (p) => p.tvs > 1],
  ].map(([feature, fn]) => ({
    feature,
    families: real.filter(fn).length,
    share: real.length ? +(real.filter(fn).length / real.length).toFixed(3) : 0,
  }));

  const NAMES = {
    "com.google.android.youtube.tv": "YouTube",
    "com.google.android.youtube.tvkids": "YouTube Kids",
    "com.netflix.ninja": "Netflix",
    "com.disney.disneyplus": "Disney+",
    "com.android.tv.settings": "TV Settings",
    "com.android.vending": "Play Store",
    "io.gh.reisxd.tizentube.cobalt": "TizenTube",
    "org.liskovsoft.smarttubetv.beta": "SmartTube",
    "org.liskovsoft.smarttubetv": "SmartTube",
    "com.google.android.tvlauncher": "Google TV Home",
    "com.google.android.apps.tv.launcherx": "Google TV Home",
    "com.amazon.amazonvideo.livingroom": "Prime Video",
    "com.mediatek.wwtv.tvcenter": "Live TV input",
    "com.esaba.downloader": "Downloader",
    "com.spotify.tv.android": "Spotify",
    "com.google.android.katniss": "Google Assistant",
    "com.android.chrome": "Chrome",
    "org.xbmc.kodi": "Kodi",
    "com.google.android.videos": "Google TV",
    "com.spocky.projengmenu": "Projectivy Launcher",
    "ru.kinopoisk.tv": "Kinopoisk",
    "com.vk.tv": "VK Video",
    "app.revanced.android.youtube": "YouTube ReVanced",
    "com.google.android.youtube": "YouTube (phone app)",
    "com.facebook.katana": "Facebook",
    "org.smarttube.stable": "SmartTube",
    "org.videolan.vlc": "VLC",
    "com.playit.videoplayer": "PLAYit",
  };
  // System and utility apps (store, settings, launchers, file tools) are left out,
  // and only apps seen in 2+ families are ranked, so one family can't top the list.
  const SYSTEM = /^(com.android.|com.google.android.(tvlauncher|apps.tv.launcherx|katniss|tv.)|com.mediatek.|com.esaba.downloader|com.spocky.projengmenu|org.localsend|com.cybercat.|com.alphainventor.filemanager|com.rs.explorer|com.neilturner.aerialviews|com.screentime.)/;
  const apps = {};
  for (const u of usage)
    for (const [pkg, ms] of Object.entries(u.perAppMillis || {})) {
      if (SYSTEM.test(pkg)) continue;
      const a = (apps[pkg] ||= { fams: new Set(), hours: 0 });
      a.fams.add(u.fam);
      a.hours += (ms || 0) / 36e5;
    }
  out.apps = Object.entries(apps)
    .map(([pkg, a]) => ({ app: NAMES[pkg] || pkg, package: pkg, families: a.fams.size, hours: +a.hours.toFixed(1) }))
    .filter((a) => a.families >= 2)
    .sort((a, b) => b.hours - a.hours)
    .slice(0, 12);

  const tz = r.settings.filter((s) => s.id === "timezone" && famIds.has(s.fam) && s.zone);
  out.regions = Object.entries(tz.reduce((m, s) => ((m[s.zone] = (m[s.zone] || 0) + 1), m), {}))
    .map(([zone, families]) => ({ zone, families }))
    .sort((a, b) => b.families - a.families);
  const lang = r.settings.filter((s) => s.id === "language" && famIds.has(s.fam) && s.code);
  out.languages = Object.entries(lang.reduce((m, s) => ((m[s.code] = (m[s.code] || 0) + 1), m), {}))
    .map(([code, families]) => ({ code, families }))
    .sort((a, b) => b.families - a.families);

  const meta = [
    { label: "usageStats.js", value: fs.readFileSync(__filename, "utf8"), type: "code", lang: "javascript" },
    { label: "Input", value: `Read-only Firestore + Firebase Auth export of project ${process.env.GCLOUD_PROJECT}; excluded: ${dev ? "the DEV_EMAIL family, " : ""}duplicate families and pre-launch test families` },
    { label: "As of", value: new Date(NOW).toISOString() },
  ];
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [k, rows] of Object.entries(out)) fs.writeFileSync(path.join(OUT_DIR, `${k}.json`), JSON.stringify({ rows, meta }));
  console.log(`Wrote ${Object.keys(out).length} files to ${OUT_DIR}`);
  console.table(out.summary.map(({ label, value }) => ({ label, value })));
}

load().then(analyze).catch((e) => {
  console.error(e);
  process.exit(1);
});
