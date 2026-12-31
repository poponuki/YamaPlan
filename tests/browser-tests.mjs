import * as core from "../core.mjs";

const summary = document.getElementById("summary");
const results = document.getElementById("results");
let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  assert(actual === expected, `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function contrastRatio(foreground, background) {
  const luminance = (color) => {
    const channels = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    assert(channels?.length === 3, `unable to parse rendered color ${color}`);
    const linear = channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

async function test(name, callback) {
  const item = document.createElement("li");
  try {
    await callback();
    passed += 1;
    item.className = "pass";
    item.textContent = `PASS ${name}`;
  } catch (error) {
    failed += 1;
    item.className = "fail";
    item.textContent = `FAIL ${name}: ${error.message}`;
  }
  results.append(item);
  summary.textContent = `${passed} passed, ${failed} failed`;
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

async function waitFor(condition, label, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function candidateModelIds(doc) {
  return [...doc.querySelectorAll("#model-candidate option")]
    .map((option) => option.value)
    .filter(Boolean);
}

function candidateIds(doc, selector) {
  return [...doc.querySelectorAll(`${selector} option`)]
    .map((option) => option.value)
    .filter(Boolean);
}

async function selectMockPlace(doc, win, mountainName) {
  doc.getElementById("mountain").value = mountainName;
  doc.getElementById("mountain").dispatchEvent(new win.Event("input", { bubbles: true }));
  win.fetch = async (_url, init) => {
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    const payload = prompt.includes("選択された山")
      ? { trailheads: [{ name: "テスト登山口", location: "テスト地域", parkingInfo: "未確認", distinguishingInfo: "テスト候補" }] }
      : { mountains: [{ name: mountainName, prefecture: "テスト県", region: "テスト地域", elevation: "不明", distinguishingInfo: "テスト候補" }] };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }) };
  };
  doc.getElementById("find-mountain-candidates").click();
  await waitFor(() => candidateIds(doc, "#mountain-candidate").length === 1, "mock mountain candidate");
  doc.getElementById("mountain-candidate").value = "mountain-1";
  doc.getElementById("mountain-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
  doc.getElementById("find-trailhead-candidates").click();
  await waitFor(() => candidateIds(doc, "#trailhead-candidate").length === 1, "mock trailhead candidate");
  doc.getElementById("trailhead-candidate").value = "trailhead-1";
  doc.getElementById("trailhead-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
}

async function runCoreTests() {
  await test("settings defaults and localStorage persistence", () => {
    const storage = memoryStorage();
    equal(core.readSettings(storage).people, "3", "default people");
    core.writeSettings(storage, { ...core.DEFAULT_SETTINGS, people: 4, apiKey: "test-secret" });
    equal(core.readSettings(storage).apiKey, "test-secret", "stored API key");
    equal(core.readSettings(storage).people, "4", "stored participant count");
  });

  await test("history whitelist excludes API keys and limit is 30", () => {
    const storage = memoryStorage();
    const savedMountain = { id: "mountain-1", name: "金峰山", prefecture: "山梨県", region: "甲信", elevation: "2,599m", distinguishingInfo: "Mock" };
    const entry = core.createHistoryEntry({
      id: "history-one",
      createdAt: new Date().toISOString(),
      inputs: {
        station: "新宿駅",
        mountain: "金峰山",
        date: "2027-01-15",
        people: 3,
        fuelEfficiency: 15,
        fuelPrice: 175,
        model: "gemini-2.5-flash",
        selectedMountain: savedMountain,
        selectedTrailhead: { id: "trailhead-2", mountainKey: core.mountainSelectionKey(savedMountain), name: "登山口B", location: "地域B", parkingInfo: "要確認", distinguishingInfo: "Mock" },
        yamapJournalUrl: "https://yamap.com/activities/12345",
        courseUrl: "https://example.test/course/567",
        apiKey: "test-secret",
      },
      articles: { yamap: "A", line: "B", yamarii: "C" },
      routeUrl: "https://www.google.com/maps/dir/",
      parkingUrl: "https://www.google.com/maps/search/",
      apiKey: "test-secret",
    });
    assert(!JSON.stringify(entry).includes("test-secret"), "history entry contains a secret");
    equal("apiKey" in entry.inputs, false, "history input key exclusion");
    equal(entry.inputs.selectedMountain.name, "金峰山", "selected mountain history");
    equal(entry.inputs.selectedTrailhead.name, "登山口B", "selected trailhead history");
    equal(entry.inputs.yamapJournalUrl, "https://yamap.com/activities/12345", "YAMAP URL history");
    equal(entry.inputs.courseUrl, "https://example.test/course/567", "course URL history");
    const secretLinkEntry = core.createHistoryEntry({
      id: "history-secret-link",
      createdAt: new Date().toISOString(),
      inputs: { station: "駅", mountain: "山", date: "2027-01-15", people: 3, fuelEfficiency: 15, fuelPrice: 175, model: "model", yamapJournalUrl: "https://yamap.com/activities/test-secret" },
      articles: { yamap: "A", line: "B", yamarii: "C" },
      routeUrl: "https://www.google.com/maps/dir/",
      parkingUrl: "https://www.google.com/maps/search/",
      apiKey: "test-secret",
    });
    equal(secretLinkEntry.inputs.yamapJournalUrl, "", "secret-bearing URL retained in history");
    core.writeHistory(storage, [...Array.from({ length: 35 }, (_, i) => ({ id: String(i), apiKey: "test-secret" }))]);
    const saved = core.readHistory(storage);
    equal(saved.length, core.HISTORY_LIMIT, "history count limit");
    assert(!JSON.stringify(saved).includes("test-secret"), "serialized history contains a secret");
  });

  await test("required input validation and Gemini settings validation", () => {
    const form = document.createElement("form");
    for (const id of ["station", "mountain", "hike-date"]) {
      const input = document.createElement("input");
      input.required = true;
      input.id = id;
      form.append(input);
    }
    assert(!form.checkValidity(), "empty required fields were accepted");
    for (const input of form.elements) input.value = "valid";
    assert(form.checkValidity(), "filled required fields were rejected");

    const valid = { apiKey: "test-key", model: "gemini-2.5-flash", people: "3", fuelEfficiency: "15", fuelPrice: "175" };
    equal(core.validateSettings(valid), null, "valid settings");
    equal(core.validateSettings({ ...valid, apiKey: "" }).field, "apiKey", "missing API key");
    equal(core.validateSettings({ ...valid, model: "gemini/unsafe" }).field, "model", "invalid model");
    assert(core.validateSettings({ ...valid, people: "0" }), "zero participant count was accepted");
    assert(core.validateSettings({ ...valid, fuelEfficiency: "NaN" }), "invalid fuel efficiency was accepted");
    assert(core.validateSettings({ ...valid, fuelPrice: "0" }), "invalid fuel price was accepted");
    equal(core.DEFAULT_SETTINGS.model, "", "default must not pin a stale model");
    equal(core.normalizeModelName("models/gemini-current"), "gemini-current", "API resource name normalization");
    assert(core.getGeminiApiError(404).includes("利用可能なモデルを取得"), "404 did not guide users to refresh models");
  });

  await test("per-key model discovery paginates and exposes only generateContent model IDs", async () => {
    const urls = [];
    const models = await core.fetchAvailableModels("test-secret", async (url, init) => {
      urls.push({ url: new URL(url), init });
      return {
        ok: true,
        json: async () => urls.length === 1
          ? {
            models: [
              { name: "models/gemini-model-v1", baseModelId: "gemini-model", supportedGenerationMethods: ["generateContent"] },
              { name: "models/embed-model", baseModelId: "embed-model", supportedGenerationMethods: ["embedContent"] },
            ],
            nextPageToken: "next-page",
          }
          : { models: [{ name: "models/gemini-next", supportedGenerationMethods: ["generateContent"] }] },
      };
    });
    equal(urls.length, 2, "model list page count");
    equal(urls[1].url.searchParams.get("pageToken"), "next-page", "model list pagination token");
    for (const request of urls) {
      equal(request.url.searchParams.has("key"), false, "API key query parameter");
      assert(!request.url.href.includes("test-secret"), "API key leaked into model list URL");
      equal(request.init.headers["x-goog-api-key"], "test-secret", "model list API key header");
    }
    equal(models.map(({ id }) => id).join(","), "gemini-model,gemini-next", "filtered model IDs");
  });

  await test("Google Maps URL construction and unsafe URL rejection", () => {
    const urls = core.buildMapUrls("新宿駅", "大菩薩嶺");
    const route = new URL(urls.routeUrl);
    equal(route.searchParams.get("origin"), "新宿駅", "route origin");
    equal(route.searchParams.get("destination"), "大菩薩嶺 登山口 駐車場", "route destination");
    equal(new URL(urls.parkingUrl).searchParams.get("query"), "大菩薩嶺 登山口 駐車場", "parking query");
    const fallback = "https://www.google.com/maps/dir/";
    equal(core.safeMapUrl("javascript:alert(1)", fallback), fallback, "javascript URL rejection");
    equal(core.safeMapUrl("https://attacker.example/maps/search/", fallback), fallback, "foreign host rejection");
  });

  await test("generated article note, key redaction, and JSON response validation", () => {
    equal(core.appendVerificationNote("計画文").endsWith(core.VERIFICATION_NOTE), true, "required article suffix");
    equal(core.redactSecret("計画文 test-secret", "test-secret"), "計画文 [APIキー保護]", "secret redaction");
    const parsed = core.parseArticles('{"yamap":"A","line":"B","yamarii":"C"}');
    equal(parsed.yamarii, "C", "platform JSON parsing");
    let rejected = false;
    try { core.parseArticles('{"yamap":"A","line":"B"}'); } catch { rejected = true; }
    assert(rejected, "incomplete response was accepted");
  });

  await test("YAMAP and LINE markers use new lines without disturbing existing breaks", () => {
    equal(core.placeSectionMarkersOnNewLines("YAMAP本文■集合\n■装備"), "YAMAP本文\n■集合\n■装備", "YAMAP marker formatting");
    equal(core.placeSectionMarkersOnNewLines("LINE本文■集合\n■装備"), "LINE本文\n■集合\n■装備", "LINE marker formatting");
    equal(core.placeSectionMarkersOnNewLines("本文  ■集合\n\n  ■装備"), "本文\n■集合\n\n■装備", "existing line breaks");
    equal(core.placeSectionMarkersOnNewLines("■集合\n■装備"), "■集合\n■装備", "already-started headings");
  });

  await test("mountain and trailhead candidates are explicit safe choices", () => {
    const mountains = core.parseMountainCandidates({
      mountains: [
        { name: "金峰山", prefecture: "山梨県", region: "甲信", elevation: "2,599m", distinguishingInfo: "第1候補" },
        { name: "金峰山", prefecture: "長野県", region: "甲信", elevation: "別標高", distinguishingInfo: "<img src=x onerror=alert(1)>" },
      ],
    });
    equal(mountains.length, 2, "same-name mountain candidates");
    equal(mountains[0].id === mountains[1].id, false, "mountain candidate identifiers");
    const mountainSelect = document.createElement("select");
    mountainSelect.append(new Option(mountains[1].distinguishingInfo, mountains[1].id));
    equal(mountainSelect.querySelector("img"), null, "candidate injected executable markup");
    equal(mountainSelect.options[0].textContent, "<img src=x onerror=alert(1)>", "candidate text content");
    const trailheads = core.parseTrailheadCandidates({
      trailheads: [{ name: "登山口", location: "候補地点", parkingInfo: "不明", distinguishingInfo: "識別情報" }],
    }, mountains[0]);
    equal(trailheads[0].id, "trailhead-1", "trailhead candidate identifier");
    equal(core.normalizeMountainSelection({ name: "曖昧な山名" }), null, "unconfirmed mountain accepted");
    equal(core.normalizeTrailheadSelection({ name: "未選択登山口" }), null, "unconfirmed trailhead accepted");
  });

  await test("optional references are validated and appended without fetching pages", () => {
    equal(core.validatePlanReferences({ yamapJournalUrl: "", courseUrl: "" }), null, "optional URL fields");
    equal(core.validatePlanReferences({ yamapJournalUrl: "http://yamap.com/activities/1", courseUrl: "" }).field, "yamapJournalUrl", "insecure YAMAP URL");
    equal(core.validatePlanReferences({ yamapJournalUrl: "https://yamap.com.attacker.test/x", courseUrl: "" }).field, "yamapJournalUrl", "spoofed YAMAP host");
    const text = core.appendReferenceLinks("Generated text", {
      yamapJournalUrl: "https://yamap.com/activities/123",
      courseUrl: "https://example.test/course/456",
    });
    assert(text.includes("参考YAMAP活動日記: https://yamap.com/activities/123"), "YAMAP URL was not appended");
    assert(text.includes("参考モデルコース: https://example.test/course/456"), "course URL was not appended");
  });

  await test("copy handler helper forwards editable text and rejects unavailable clipboard", async () => {
    let copied = "";
    await core.copyText("edited plan", { writeText: async (value) => { copied = value; } });
    equal(copied, "edited plan", "copied text");
    let rejected = false;
    try { await core.copyText("plan", {}); } catch { rejected = true; }
    assert(rejected, "missing clipboard was accepted");
  });
}

async function runStaticSecurityTests() {
  const appUrl = new URL("../index.html", location.href);
  const [htmlResponse, appResponse, coreResponse, swResponse, readmeResponse, manifestResponse, styleResponse] = await Promise.all([
    fetch(appUrl),
    fetch(new URL("../app.mjs", location.href)),
    fetch(new URL("../core.mjs", location.href)),
    fetch(new URL("../sw.js", location.href)),
    fetch(new URL("../README.md", location.href)),
    fetch(new URL("../manifest.json", location.href)),
    fetch(new URL("../styles.css", location.href)),
  ]);
  const [html, appSource, coreSource, swSource, readme, manifestText, styleText] = await Promise.all([
    htmlResponse.text(), appResponse.text(), coreResponse.text(), swResponse.text(), readmeResponse.text(), manifestResponse.text(), styleResponse.text(),
  ]);

  await test("no unsafe HTML injection sinks or console logging", () => {
    const combined = `${appSource}\n${coreSource}`;
    assert(!/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(combined), "unsafe HTML sink found");
    assert(!/\beval\s*\(|\bdocument\.write\s*\(/.test(combined), "dynamic code/HTML execution found");
    assert(!/\bconsole\.(?:log|debug)\s*\(/.test(combined), "console logging found");
    assert(appSource.includes("textContent") && appSource.includes(".value"), "safe DOM text/value rendering not found");
  });

  await test("no external scripts, CDNs, or remote runtime assets", () => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const localRefs = [
      ...doc.querySelectorAll("script[src], link[rel='stylesheet'], link[rel='manifest'], link[rel='icon'], link[rel='apple-touch-icon'], img[src]"),
    ];
    assert(localRefs.length > 0, "no local script/assets discovered");
    assert(!doc.querySelector("script:not([src])"), "inline script found");
    for (const id of ["station", "mountain", "hike-date"]) {
      assert(doc.querySelector(`#${id}[required]`), `required input ${id} is missing`);
    }
    for (const id of ["mountain-candidate", "trailhead-candidate", "yamap-journal-url", "course-url"]) {
      assert(doc.getElementById(id), `${id} control is missing`);
    }
    equal(doc.getElementById("yamap-journal-url").required, false, "YAMAP URL should be optional");
    equal(doc.getElementById("course-url").required, false, "course URL should be optional");
    for (const element of localRefs) {
      const attr = element.tagName === "LINK" ? "href" : "src";
      const url = new URL(element.getAttribute(attr), appUrl);
      equal(url.origin, location.origin, `remote asset ${url.href}`);
    }
    assert(!/https?:\/\/(?:cdnjs|unpkg|jsdelivr|ajax\.googleapis)\./i.test(html), "CDN reference found");
    assert(!/from\s+["']https?:\/\//.test(`${appSource}\n${coreSource}`), "remote module import found");
    assert(html.includes("Content-Security-Policy"), "content security policy is missing");
  });

  await test("PWA assets and privacy/operations guidance are present", () => {
    const manifest = JSON.parse(manifestText);
    equal(manifest.display, "standalone", "PWA display mode");
    assert(manifest.icons.some((icon) => icon.src.endsWith(".png")), "iOS PNG icon missing from manifest");
    assert(swSource.includes("CACHE_NAME") && swSource.includes("event.respondWith"), "offline service worker missing");
    equal(swSource.match(/const CACHE_NAME = "([^"]+)"/)?.[1], "yamaplan-static-v10", "service worker cache version");
    const appDocument = new DOMParser().parseFromString(html, "text/html");
    assert(appDocument.querySelector("#model-candidate"), "independent model candidate selector is missing");
    assert(!appDocument.querySelector("input[list='model-candidates']"), "filtering model datalist is still present");
    assert(readme.includes("Cloudflare Access") && readme.includes("HTTPリファラー制限"), "deployment/security guidance missing");
    assert(readme.includes("JSONバックアップ") && readme.includes("サイトデータ消去"), "local data-loss guidance missing");
  });

  await test("place-selection actions have prominent touch and keyboard styles", () => {
    const appDocument = new DOMParser().parseFromString(html, "text/html");
    for (const id of ["mountain-step", "trailhead-step", "mountain-progress", "trailhead-progress"]) {
      assert(appDocument.getElementById(id), `${id} workflow indicator is missing`);
    }
    for (const id of ["find-mountain-candidates", "find-trailhead-candidates"]) {
      const button = appDocument.getElementById(id);
      assert(button?.classList.contains("button-place-action"), `${id} lacks primary action styling`);
      assert(button.hasAttribute("aria-busy"), `${id} lacks loading state semantics`);
    }
    assert(/\.button-place-action\s*\{[^}]*min-height:\s*52px/s.test(styleText), "large touch target style missing");
    assert(/\.button-place-action:focus-visible\s*\{[^}]*outline/s.test(styleText), "keyboard focus style missing");
    assert(/\.button-place-action:disabled\s*\{[^}]*background:[^;}]+/s.test(styleText), "disabled state style missing");
    assert(/\.button-place-action\[aria-busy="true"\]/.test(styleText), "loading state style missing");
  });
}

async function runApplicationTests() {
  const oldSettings = localStorage.getItem(core.SETTINGS_KEY);
  const oldHistory = localStorage.getItem(core.HISTORY_KEY);
  let frame;
  try {
    for (const version of ["v7", "v8"]) {
      const staleCache = await caches.open(`yamaplan-static-${version}`);
      await staleCache.put(
        new URL("../index.html", location.href).toString(),
        new Response('<!doctype html><input list="model-candidates">', { headers: { "Content-Type": "text/html" } }),
      );
    }
    const hostileEntry = {
      id: "hostile-test",
      createdAt: new Date().toISOString(),
      inputs: { station: "<script>alert(1)</script>", mountain: "<img src=x onerror=alert(1)>", date: "2027-01-15", people: "3", fuelEfficiency: "15", fuelPrice: "175", model: "gemini-2.5-flash" },
      articles: { yamap: "<svg onload=alert(1)>", line: "LINE", yamarii: "EVENT" },
      routeUrl: "javascript:alert(1)",
      parkingUrl: "https://attacker.example/maps/search/",
    };
    localStorage.setItem(core.HISTORY_KEY, JSON.stringify([hostileEntry]));
    localStorage.removeItem(core.SETTINGS_KEY);
    frame = document.createElement("iframe");
    frame.id = "test-app";
    frame.src = `${appUrlForTest()}?security-test=${Date.now()}`;
    document.body.append(frame);
    await new Promise((resolve, reject) => {
      frame.addEventListener("load", resolve, { once: true });
      frame.addEventListener("error", reject, { once: true });
    });
    const win = frame.contentWindow;
    const doc = frame.contentDocument;

    await test("place steps expose current progress and prominent accessible actions", () => {
      const mountainAction = doc.getElementById("find-mountain-candidates");
      const trailheadAction = doc.getElementById("find-trailhead-candidates");
      assert(mountainAction, "mountain action missing");
      assert(trailheadAction.disabled, "trailhead action should be disabled before mountain selection");
      assert(doc.getElementById("mountain-progress").getAttribute("aria-current") === "step", "first step is not marked current");
      assert(!doc.getElementById("trailhead-progress").hasAttribute("aria-current"), "blocked step is marked current");
      const style = win.getComputedStyle(mountainAction);
      assert(Number.parseFloat(style.minHeight) >= 52, `touch target too small: ${style.minHeight}`);
      assert(style.backgroundColor !== "rgba(0, 0, 0, 0)", "primary action has no visible background");
      assert(style.color !== "rgba(0, 0, 0, 0)", "primary action has no visible text");
      mountainAction.focus();
      equal(doc.activeElement, mountainAction, "mountain action keyboard focus");
      const disabledStyle = win.getComputedStyle(trailheadAction);
      equal(disabledStyle.opacity, "1", "disabled action opacity");
      assert(disabledStyle.cursor === "not-allowed", "disabled action affordance is missing");
      assert(disabledStyle.backgroundColor !== style.backgroundColor, "disabled action does not look distinct");
      assert(contrastRatio(disabledStyle.color, disabledStyle.backgroundColor) >= 4.5, "disabled action label contrast is below 4.5:1");
    });

    await test("hostile history renders as text and restored links stay trusted", () => {
      assert(!doc.querySelector("#history-list img, #history-list script"), "history created executable markup");
      equal(doc.querySelector(".history-title").textContent, hostileEntry.inputs.mountain, "history title text");
      doc.querySelector(".history-load").click();
      equal(doc.getElementById("yamap-text").value, `${hostileEntry.articles.yamap}\n\n${core.VERIFICATION_NOTE}`, "restored article text");
      assert(doc.getElementById("route-link").href.startsWith("https://www.google.com/maps/"), "unsafe route link was restored");
      assert(doc.getElementById("parking-link").href.startsWith("https://www.google.com/maps/"), "unsafe parking link was restored");
      equal(win.localStorage.getItem(core.HISTORY_KEY).includes("apiKey"), false, "history unexpectedly gained API key field");
    });

    win.localStorage.removeItem(core.HISTORY_KEY);
    win.localStorage.removeItem(core.SETTINGS_KEY);
    let fetchCalls = 0;
    win.fetch = async () => { fetchCalls += 1; throw new Error("unexpected network call"); };
    for (const [id, value] of [["station", "新宿駅"], ["mountain", "大菩薩嶺"], ["hike-date", "2027-01-15"]]) {
      const input = doc.getElementById(id);
      input.value = value;
      input.dispatchEvent(new win.Event("change", { bubbles: true }));
    }

    await test("missing API key is explicit and sends no request", async () => {
      doc.getElementById("generate-button").click();
      equal(doc.getElementById("app-status").textContent.includes("APIキーが未設定"), true, "missing-key message");
      equal(fetchCalls, 0, "request sent without API key");
    });

    await test("model validation rejects unsafe endpoint path characters", async () => {
      doc.getElementById("api-key").value = "test-secret";
      doc.getElementById("model").value = "gemini/unsafe";
      doc.getElementById("generate-button").click();
      assert(doc.getElementById("app-status").textContent.includes("モデル名"), "invalid model message missing");
      equal(fetchCalls, 0, "request sent with invalid model");
    });

    await test("place actions announce loading and advance selection in order", async () => {
      doc.getElementById("api-key").value = "test-secret";
      doc.getElementById("api-key").dispatchEvent(new win.Event("input", { bubbles: true }));
      doc.getElementById("model").value = "gemini-3.5-flash-lite";
      doc.getElementById("model").dispatchEvent(new win.Event("input", { bubbles: true }));
      doc.getElementById("mountain").value = "テスト山";
      doc.getElementById("mountain").dispatchEvent(new win.Event("input", { bubbles: true }));
      const mountainAction = doc.getElementById("find-mountain-candidates");
      let resolveMountain;
      win.fetch = () => new Promise((resolve) => { resolveMountain = resolve; });
      mountainAction.click();
      await waitFor(() => Boolean(resolveMountain) && mountainAction.getAttribute("aria-busy") === "true", "mountain candidate loading state");
      assert(mountainAction.disabled, "mountain action remained enabled while loading");
      equal(doc.getElementById("mountain-step").dataset.state, "loading", "mountain step loading state");
      resolveMountain({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ mountains: [{ name: "テスト山", prefecture: "テスト県", region: "テスト地域", elevation: "不明", distinguishingInfo: "テスト候補" }] }) }] } }] }),
      });
      await waitFor(() => candidateIds(doc, "#mountain-candidate").length === 1, "mountain candidate");
      equal(mountainAction.getAttribute("aria-busy"), "false", "mountain action loading state cleared");
      doc.getElementById("mountain-candidate").value = "mountain-1";
      doc.getElementById("mountain-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("mountain-step").dataset.state, "selected", "mountain step selection state");
      equal(doc.getElementById("trailhead-progress").getAttribute("aria-current"), "step", "trailhead step becomes current");
      assert(!doc.getElementById("find-trailhead-candidates").disabled, "trailhead action did not unlock");

      const trailheadAction = doc.getElementById("find-trailhead-candidates");
      let resolveTrailhead;
      win.fetch = () => new Promise((resolve) => { resolveTrailhead = resolve; });
      trailheadAction.click();
      await waitFor(() => Boolean(resolveTrailhead) && trailheadAction.getAttribute("aria-busy") === "true", "trailhead candidate loading state");
      assert(trailheadAction.disabled, "trailhead action remained enabled while loading");
      resolveTrailhead({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ trailheads: [{ name: "テスト登山口", location: "テスト地域", parkingInfo: "未確認", distinguishingInfo: "テスト候補" }] }) }] } }] }),
      });
      await waitFor(() => candidateIds(doc, "#trailhead-candidate").length === 1, "trailhead candidate");
      doc.getElementById("trailhead-candidate").value = "trailhead-1";
      doc.getElementById("trailhead-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("trailhead-step").dataset.state, "selected", "trailhead step selection state");
    });

    await test("current model discovery uses the saved API key and flags retired saved IDs", async () => {
      const requests = [];
      win.fetch = async (url, init) => {
        requests.push({ url: new URL(url), init });
        return {
          ok: true,
          json: async () => ({
            models: [
              { name: "models/gemini-3.5-flash-lite", baseModelId: "gemini-3.5-flash-lite", displayName: "Gemini Flash Lite", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemma-4-26b-a4b-it", baseModelId: "gemma-4-26b-a4b-it", displayName: "Gemma 4 26B", supportedGenerationMethods: ["generateContent"] },
              { name: "models/embedding-001", baseModelId: "embedding-001", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
            ],
          }),
        };
      };
      doc.getElementById("api-key").value = "test-secret";
      doc.getElementById("api-key").dispatchEvent(new win.Event("change", { bubbles: true }));
      doc.getElementById("model").value = "gemini-2.5-flash";
      doc.getElementById("load-models").click();
      await waitFor(() => candidateModelIds(doc).length > 0, "dynamic model suggestions");
      equal(requests.length, 1, "model discovery requests");
      equal(requests[0].url.pathname, "/v1beta/models", "ListModels endpoint");
      equal(requests[0].url.searchParams.has("key"), false, "model API key URL parameter");
      equal(requests[0].init.headers["x-goog-api-key"], "test-secret", "model API key header");
      equal(candidateModelIds(doc).length, 2, "only generateContent models offered");
      assert(!doc.getElementById("model-candidate").disabled, "candidate selector stayed disabled");
      equal(doc.getElementById("model").value, "gemini-2.5-flash", "candidate fetch overwrote manual model input");
      equal(doc.getElementById("model-candidate").value, "", "unavailable manual model was selected as a candidate");
      assert(doc.getElementById("app-status").textContent.includes("一覧に"), "unavailable legacy model was not flagged");
      const candidateSelect = doc.getElementById("model-candidate");
      candidateSelect.value = "gemini-3.5-flash-lite";
      candidateSelect.dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("model").value, "gemini-3.5-flash-lite", "selecting model A updates model input");
      candidateSelect.value = "gemma-4-26b-a4b-it";
      candidateSelect.dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("model").value, "gemma-4-26b-a4b-it", "switching from model A to model B updates model input");
      doc.getElementById("model").value = "models/gemini-3.5-flash-lite";
      doc.getElementById("model").dispatchEvent(new win.Event("input", { bubbles: true }));
      doc.getElementById("model").dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("model").value, "gemini-3.5-flash-lite", "resource name normalized to model ID");
      equal(candidateSelect.value, "gemini-3.5-flash-lite", "manual model input syncs to matching candidate");
    });

    await test("legacy-model 404 then candidate refresh keeps the successor action available", async () => {
      const errorPayload = {
        error: {
          message: "This model models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite. test-secret must not be displayed.",
        },
      };
      let requestCount = 0;
      let responseHeaderReads = 0;
      win.fetch = async () => {
        requestCount += 1;
        return {
          ok: false,
          status: 404,
          headers: { get: () => { responseHeaderReads += 1; return "header-secret-must-not-be-read"; } },
          json: async () => errorPayload,
        };
      };
      doc.getElementById("model").value = "gemini-2.5-flash-lite";
      doc.getElementById("model").dispatchEvent(new win.Event("input", { bubbles: true }));
      await selectMockPlace(doc, win, "テスト山");
      win.fetch = async () => {
        requestCount += 1;
        return {
          ok: false,
          status: 404,
          headers: { get: () => { responseHeaderReads += 1; return "header-secret-must-not-be-read"; } },
          json: async () => errorPayload,
        };
      };
      doc.getElementById("generate-button").click();
      await waitFor(() => doc.getElementById("model-recommendation").textContent.includes("gemini-3.5-flash-lite"), "successor model recommendation");
      const message = doc.getElementById("app-status").textContent + doc.getElementById("model-recommendation").textContent;
      assert(message.includes("gemini-3.5-flash-lite"), "successor model was not surfaced");
      assert(!message.includes("test-secret"), "404 response body leaked a secret");
      assert(!message.includes("header-secret"), "response header was exposed");
      equal(responseHeaderReads, 0, "response headers were accessed");
      assert(!message.includes("Sensitive detail"), "raw API error message was displayed");
      equal(candidateModelIds(doc).includes("gemini-2.5-flash-lite"), false, "failed legacy candidate remained selectable");
      assert(candidateModelIds(doc).includes("gemini-3.5-flash-lite"), "listed successor candidate was lost");

      let refreshRequests = 0;
      win.fetch = async (url, init) => {
        refreshRequests += 1;
        equal(new URL(url).pathname, "/v1beta/models", "candidate refresh endpoint");
        equal(init.headers["x-goog-api-key"], "test-secret", "candidate refresh uses the configured key");
        return {
          ok: true,
          json: async () => ({
            models: [
              { name: "models/gemini-2.5-flash-lite", baseModelId: "gemini-2.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-3.5-flash-lite", baseModelId: "gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemma-4-26b-a4b-it", baseModelId: "gemma-4-26b-a4b-it", supportedGenerationMethods: ["generateContent"] },
            ],
          }),
        };
      };
      doc.getElementById("load-models").click();
      await waitFor(() => doc.getElementById("app-status").textContent.includes("候補から選び直"), "retired model refresh warning");
      equal(refreshRequests, 1, "candidate list refresh count");
      equal(doc.getElementById("model").value, "gemini-2.5-flash-lite", "old model text should remain until the user chooses");
      assert(doc.getElementById("model-recommendation").textContent.includes("gemini-3.5-flash-lite"), "successor recommendation disappeared after refresh");
      equal(candidateModelIds(doc).includes("gemini-2.5-flash-lite"), false, "retired model returned to the refreshed candidates");
      assert(candidateModelIds(doc).includes("gemini-3.5-flash-lite"), "successor missing after refresh");
      const selectButton = doc.querySelector("#model-recommendation button");
      assert(selectButton, "listed successor did not get an explicit select action after refresh");
      selectButton.click();
      equal(doc.getElementById("model").value, "gemini-3.5-flash-lite", "successor model selection");
      equal(doc.getElementById("model-candidate").value, "gemini-3.5-flash-lite", "successor recommendation syncs candidate selector");
      equal(requestCount, 1, "selecting successor unexpectedly generated another request");
      equal(JSON.parse(win.localStorage.getItem(core.SETTINGS_KEY)).model, "gemini-3.5-flash-lite", "successor selection persistence");
      doc.getElementById("load-models").click();
      await waitFor(() => doc.getElementById("app-status").textContent.includes("2件取得"), "second candidate refresh");
      equal(refreshRequests, 2, "second candidate list refresh count");
      equal(doc.getElementById("model-candidate").value, "gemini-3.5-flash-lite", "refresh did not preserve the current candidate selection");
      doc.getElementById("model-candidate").value = "gemma-4-26b-a4b-it";
      doc.getElementById("model-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(doc.getElementById("model").value, "gemma-4-26b-a4b-it", "candidate reselection after refresh did not update model input");
    });

    await test("successor not in current candidates is identified without offering an unsafe action", async () => {
      doc.getElementById("api-key").value = "test-other-key";
      doc.getElementById("api-key").dispatchEvent(new win.Event("input", { bubbles: true }));
      equal(doc.getElementById("model-candidate").disabled, true, "API-key change did not disable stale model candidates");
      equal(candidateModelIds(doc).length, 0, "API-key change retained stale model candidates");
      equal(doc.getElementById("model-recommendation").hidden, true, "API-key change retained stale successor recommendation");
      win.fetch = async (url) => new URL(url).pathname.endsWith("/models")
        ? { ok: true, json: async () => ({ models: [{ name: "models/gemini-other", supportedGenerationMethods: ["generateContent"] }] }) }
        : {
          ok: false,
          status: 404,
          json: async () => ({ error: { message: "Please update your code to use models/gemini-3.5-flash-lite." } }),
        };
      doc.getElementById("load-models").click();
        await waitFor(() => candidateModelIds(doc).length > 0, "replacement-key model list");
      doc.getElementById("model").value = "gemini-2.5-flash-lite";
        doc.getElementById("model").dispatchEvent(new win.Event("input", { bubbles: true }));
      await selectMockPlace(doc, win, "テスト山");
      win.fetch = async () => ({
        ok: false,
        status: 404,
        json: async () => ({ error: { message: "Please update your code to use models/gemini-3.5-flash-lite." } }),
      });
      doc.getElementById("generate-button").click();
      await waitFor(() => doc.getElementById("model-recommendation").textContent.includes("gemini-3.5-flash-lite"), "unlisted successor explanation");
      assert(doc.getElementById("model-recommendation").textContent.includes("候補一覧にない"), "unlisted successor was not distinguished");
      equal(doc.querySelector("#model-recommendation button"), null, "unlisted successor was offered without candidate verification");
      assert(!doc.getElementById("model-recommendation").textContent.includes("test-other-key"), "API key leaked into recommendation");
    });

    await test("ambiguous mountain and trailhead require explicit Gemini candidate choices", async () => {
      doc.getElementById("api-key").value = "test-secret";
      doc.getElementById("api-key").dispatchEvent(new win.Event("input", { bubbles: true }));
      doc.getElementById("model").value = "gemini-3.5-flash-lite";
      doc.getElementById("model").dispatchEvent(new win.Event("change", { bubbles: true }));
      doc.getElementById("mountain").value = "金峰山";
      doc.getElementById("mountain").dispatchEvent(new win.Event("input", { bubbles: true }));
      const requestBodies = [];
      win.fetch = async (url, init) => {
        requestBodies.push({ url: new URL(url), init });
        const prompt = JSON.parse(init.body).contents[0].parts[0].text;
        const payload = prompt.includes("選択された山")
          ? {
            trailheads: [
              { name: "登山口A", location: "地域A", parkingInfo: "未確認", distinguishingInfo: "候補A" },
              { name: "登山口B", location: "地域B", parkingInfo: "未確認", distinguishingInfo: "候補B" },
            ],
          }
          : {
            mountains: [
              { name: "金峰山", prefecture: "山梨県", region: "甲信", elevation: "候補標高A", distinguishingInfo: "地域Aの候補" },
              { name: "金峰山", prefecture: "長野県", region: "甲信", elevation: "候補標高B", distinguishingInfo: "<img src=x onerror=alert(1)>" },
              { name: "金峰山", prefecture: "機密県", region: "機密地域", elevation: "機密標高", distinguishingInfo: "test-secret" },
            ],
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
        };
      };

      doc.getElementById("generate-button").click();
      assert(doc.getElementById("app-status").textContent.includes("同名の山候補"), "generation was not blocked without a confirmed mountain");
      equal(requestBodies.length, 0, "generation requested before choices");

      doc.getElementById("find-mountain-candidates").click();
      await waitFor(() => candidateIds(doc, "#mountain-candidate").length === 2, "same-name mountain candidates");
      const mountainSelect = doc.getElementById("mountain-candidate");
      assert(mountainSelect.options[1].textContent.includes("山梨県"), "mountain prefecture missing");
      assert(mountainSelect.options[2].textContent.includes("長野県"), "same-name mountain not distinguished by location");
      assert(!mountainSelect.querySelector("img"), "mountain candidate created executable markup");
      equal(mountainSelect.options[2].textContent.includes("<img"), true, "untrusted candidate text was not rendered as plain text");
      assert(!mountainSelect.textContent.includes("test-secret"), "mountain candidate leaked the API key");
      mountainSelect.value = "mountain-2";
      mountainSelect.dispatchEvent(new win.Event("change", { bubbles: true }));
      assert(!doc.getElementById("find-trailhead-candidates").disabled, "trailhead lookup did not enable after mountain selection");
      doc.getElementById("generate-button").click();
      assert(doc.getElementById("app-status").textContent.includes("登山口候補"), "generation was not blocked without a confirmed trailhead");
      equal(requestBodies.length, 1, "generation requested before a trailhead was selected");

      doc.getElementById("find-trailhead-candidates").click();
      await waitFor(() => candidateIds(doc, "#trailhead-candidate").length === 2, "trailhead candidates");
      doc.getElementById("trailhead-candidate").value = "trailhead-2";
      doc.getElementById("trailhead-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
      equal(requestBodies.length, 2, "Gemini candidate request count");
      for (const request of requestBodies) {
        equal(request.url.hostname, "generativelanguage.googleapis.com", "candidate request host");
        equal(request.init.headers["x-goog-api-key"], "test-secret", "candidate request API key header");
        assert(!request.init.body.includes("test-secret"), "candidate prompt contains API key");
        assert(!request.url.href.includes("test-secret"), "candidate URL contains API key");
      }

      doc.getElementById("yamap-journal-url").value = "http://yamap.com/activities/12345";
      doc.getElementById("generate-button").click();
      assert(doc.getElementById("app-status").textContent.includes("HTTPS"), "insecure reference URL was not rejected");
      equal(requestBodies.length, 2, "generation request sent with invalid reference URL");
      doc.getElementById("yamap-journal-url").value = "https://yamap.com/activities/12345";
      doc.getElementById("course-url").value = "https://example.test/course?token=test-secret";
      doc.getElementById("generate-button").click();
      assert(doc.getElementById("app-status").textContent.includes("APIキー"), "API-key-bearing reference URL was not rejected");
      equal(requestBodies.length, 2, "generation request sent with secret-bearing reference URL");
      doc.getElementById("course-url").value = "https://example.test/course/567";

      doc.getElementById("mountain").value = "金峰山（入力変更）";
      doc.getElementById("mountain").dispatchEvent(new win.Event("input", { bubbles: true }));
      equal(doc.getElementById("mountain-candidate").disabled, true, "mountain input change kept stale selection");
      equal(doc.getElementById("trailhead-candidate").disabled, true, "mountain input change kept stale trailhead");
    });

    await test("generation redacts keys, adds suffix, stores safe history, and copies edited text", async () => {
      const requests = [];
      doc.getElementById("mountain").value = "金峰山";
      doc.getElementById("mountain").dispatchEvent(new win.Event("change", { bubbles: true }));
      const candidateResponse = (payload) => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
      });
      win.fetch = async (url, init) => {
        requests.push({ url: String(url), headers: init.headers, body: init.body });
        const prompt = JSON.parse(init.body).contents[0].parts[0].text;
        return prompt.includes("選択された山")
          ? candidateResponse({ trailheads: [{ name: "登山口B", location: "地域B", parkingInfo: "未確認", distinguishingInfo: "候補" }] })
          : candidateResponse({ mountains: [{ name: "金峰山", prefecture: "長野県", region: "甲信", elevation: "不明", distinguishingInfo: "候補" }] });
      };
      doc.getElementById("find-mountain-candidates").click();
      await waitFor(() => candidateIds(doc, "#mountain-candidate").length === 1, "mountain candidate before generation");
      doc.getElementById("mountain-candidate").value = "mountain-1";
      doc.getElementById("mountain-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));
      doc.getElementById("find-trailhead-candidates").click();
      await waitFor(() => candidateIds(doc, "#trailhead-candidate").length === 1, "trailhead candidate before generation");
      doc.getElementById("trailhead-candidate").value = "trailhead-1";
      doc.getElementById("trailhead-candidate").dispatchEvent(new win.Event("change", { bubbles: true }));

      requests.length = 0;
      win.fetch = async (url, init) => {
        fetchCalls += 1;
        requests.push({ url: String(url), headers: init.headers, body: init.body });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify({
              yamap: "YAMAP■集合\n■装備 test-secret",
              line: "LINE■集合\n■装備",
              yamarii: "YAMARII■plan",
            }) }] } }],
          }),
        };
      };
      doc.getElementById("model").value = "models/gemini-3.5-flash-lite";
      doc.getElementById("api-key").value = "test-secret";
      doc.getElementById("generate-button").click();
      await waitFor(() => doc.getElementById("app-status").textContent.includes("履歴に保存"), "successful generation");
      equal(fetchCalls, 1, "Gemini request count");
      equal(new URL(requests[0].url).searchParams.has("key"), false, "API key URL parameter");
      equal(new URL(requests[0].url).pathname, "/v1beta/models/gemini-3.5-flash-lite:generateContent", "model endpoint uses bare canonical model ID");
      equal(requests[0].headers["x-goog-api-key"], "test-secret", "API key request header");
      assert(!requests[0].url.includes("test-secret"), "API key leaked into request URL");
      assert(!requests[0].body.includes("test-secret"), "API key leaked into request body/prompt");
      const generationPrompt = JSON.parse(requests[0].body).contents[0].parts[0].text;
      assert(generationPrompt.includes("長野県"), "selected mountain location missing from article context");
      assert(generationPrompt.includes("登山口B"), "selected trailhead missing from article context");
      assert(generationPrompt.includes("ページを取得・閲覧"), "prompt did not disclaim reference URL retrieval");
      assert(generationPrompt.includes("https://yamap.com/activities/12345"), "YAMAP reference missing from model context");
      assert(generationPrompt.includes("https://example.test/course/567"), "course reference missing from model context");
      for (const field of ["yamap-text", "line-text", "yamarii-text"]) {
        const text = doc.getElementById(field).value;
        assert(text.endsWith(core.VERIFICATION_NOTE), `${field} is missing the required suffix`);
        assert(!text.includes("test-secret"), `${field} contains the API key`);
      }
      const yamapText = doc.getElementById("yamap-text").value;
      assert(yamapText.includes("YAMAP\n■集合\n■装備"), "YAMAP inline or existing section marker was not placed on a new line");
      assert(yamapText.includes("参考YAMAP活動日記: https://yamap.com/activities/12345"), "YAMAP article is missing the reference URL");
      assert(!yamapText.includes("\n\n■"), "YAMAP formatting added a duplicate blank line");
      equal(yamapText.split("\n").filter((line) => line.startsWith("■")).length, 2, "YAMAP marker line count");
      const lineText = doc.getElementById("line-text").value;
      assert(lineText.includes("LINE\n■集合\n■装備"), "LINE inline or existing section marker was not placed on a new line");
      assert(lineText.includes("参考モデルコース: https://example.test/course/567"), "LINE article is missing the course URL");
      assert(!lineText.includes("\n\n■"), "LINE formatting added a duplicate blank line");
      equal(lineText.split("\n").filter((line) => line.startsWith("■")).length, 2, "LINE marker line count");
      const yamariiText = doc.getElementById("yamarii-text").value;
      assert(yamariiText.includes("YAMARII■plan"), "YAMARII text was modified by YAMAP/LINE formatting");
      assert(yamariiText.includes("参考YAMAP活動日記: https://yamap.com/activities/12345"), "YAMARII article is missing the reference URL");
      assert(yamariiText.includes("参考モデルコース: https://example.test/course/567"), "YAMARII article is missing the course URL");
      const saved = win.localStorage.getItem(core.HISTORY_KEY);
      assert(saved && !saved.includes("test-secret") && !saved.includes('"apiKey"'), "history contains API key data");
      const savedEntry = JSON.parse(saved)[0];
      equal(savedEntry.inputs.selectedMountain.prefecture, "長野県", "history selected mountain");
      equal(savedEntry.inputs.selectedTrailhead.name, "登山口B", "history selected trailhead");
      equal(savedEntry.inputs.yamapJournalUrl, "https://yamap.com/activities/12345", "history YAMAP URL");
      equal(savedEntry.inputs.courseUrl, "https://example.test/course/567", "history course URL");
      equal(JSON.parse(win.localStorage.getItem(core.SETTINGS_KEY)).apiKey, "test-secret", "API key local setting persistence");
      equal(doc.getElementById("history-count").textContent, "1", "history list count");
      equal(new URL(doc.getElementById("route-link").href).hostname, "www.google.com", "route link host");
      const routeDestination = new URL(doc.getElementById("route-link").href).searchParams.get("destination");
      assert(routeDestination.includes("登山口B") && routeDestination.includes("長野県"), "map route omitted selected location");
      const parkingQuery = new URL(doc.getElementById("parking-link").href).searchParams.get("query");
      assert(parkingQuery.includes("登山口B") && parkingQuery.includes("長野県"), "parking search omitted selected location");
      doc.querySelector(".history-load").click();
      equal(doc.getElementById("mountain-candidate").value, "mountain-1", "history mountain choice restore");
      equal(doc.getElementById("trailhead-candidate").value, "trailhead-1", "history trailhead choice restore");
      equal(doc.getElementById("yamap-journal-url").value, "https://yamap.com/activities/12345", "history YAMAP URL restore");
      equal(doc.getElementById("course-url").value, "https://example.test/course/567", "history course URL restore");
      const validHistory = JSON.parse(saved);
      const mismatchedHistory = JSON.parse(saved);
      mismatchedHistory[0].inputs.selectedTrailhead.mountainKey = "different-mountain";
      win.localStorage.setItem(core.HISTORY_KEY, JSON.stringify(mismatchedHistory));
      doc.querySelector(".history-load").click();
      equal(doc.getElementById("trailhead-candidate").disabled, true, "history restored a trailhead linked to a different mountain");
      win.localStorage.setItem(core.HISTORY_KEY, JSON.stringify(validHistory));
      doc.querySelector(".history-load").click();
      equal(doc.getElementById("trailhead-candidate").value, "trailhead-1", "valid history was not restored after mismatch test");

      let copied = "";
      Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { copied = text; } } });
      doc.getElementById("yamap-text").value = "edited by user";
      doc.querySelector("[data-copy-target='yamap-text']").click();
      await waitFor(() => copied === "edited by user", "clipboard write");
      equal(copied, "edited by user", "edited text copied");
    });

    await test("API errors are clear and never echo the secret", async () => {
      win.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: "test-secret" } }) });
      doc.getElementById("generate-button").click();
      await waitFor(() => doc.getElementById("app-status").textContent.includes("403"), "API error message");
      const message = doc.getElementById("app-status").textContent;
      assert(!message.includes("test-secret"), "API error echoed API key");
      assert(message.includes("アクセスが拒否"), "API error was unclear");
      equal(JSON.parse(win.localStorage.getItem(core.HISTORY_KEY)).length, 1, "failed generation changed history");
    });

    await test("individual history deletion removes the stored plan", () => {
      win.confirm = () => true;
      doc.querySelector(".history-delete").click();
      equal(win.localStorage.getItem(core.HISTORY_KEY), "[]", "history after delete");
      equal(doc.getElementById("history-count").textContent, "0", "history count after delete");
    });

    await test("clear all history removes the history key without clearing settings", async () => {
      win.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ yamap: "A", line: "B", yamarii: "C" }) }] } }] }),
      });
      doc.getElementById("generate-button").click();
      await waitFor(() => doc.getElementById("app-status").textContent.includes("履歴に保存"), "second saved generation");
      doc.getElementById("clear-history").click();
      equal(win.localStorage.getItem(core.HISTORY_KEY), null, "all-history deletion");
      equal(JSON.parse(win.localStorage.getItem(core.SETTINGS_KEY)).apiKey, "test-secret", "settings preserved after deleting history");
    });

    await test("model and API-key changes clear stale mountain and trailhead choices", async () => {
      await selectMockPlace(doc, win, "変更テスト山");
      doc.getElementById("model").value = "gemma-4-26b-a4b-it";
      doc.getElementById("model").dispatchEvent(new win.Event("input", { bubbles: true }));
      equal(doc.getElementById("mountain-candidate").disabled, true, "model change retained mountain candidates");
      equal(doc.getElementById("trailhead-candidate").disabled, true, "model change retained trailhead candidates");
      await selectMockPlace(doc, win, "変更テスト山");
      doc.getElementById("api-key").value = "changed-test-key";
      doc.getElementById("api-key").dispatchEvent(new win.Event("input", { bubbles: true }));
      equal(doc.getElementById("mountain-candidate").disabled, true, "API-key change retained mountain candidates");
      equal(doc.getElementById("trailhead-candidate").disabled, true, "API-key change retained trailhead candidates");
      equal(candidateIds(doc, "#mountain-candidate").length, 0, "API-key change retained selected mountain");
      equal(candidateIds(doc, "#trailhead-candidate").length, 0, "API-key change retained selected trailhead");
    });

    await test("PWA service worker registers on a secure local origin", async () => {
      assert("serviceWorker" in win.navigator, "Service Worker API unavailable");
      await waitFor(async () => (await win.navigator.serviceWorker.getRegistrations()).length > 0, "service worker registration");
      await waitFor(async () => (await caches.keys()).includes("yamaplan-static-v10"), "updated offline app shell cache");
      await waitFor(async () => {
        const keys = await caches.keys();
        return !keys.includes("yamaplan-static-v7") && !keys.includes("yamaplan-static-v8");
      }, "stale v7 and v8 cache cleanup");
      await waitFor(() => Boolean(win.navigator.serviceWorker.controller), "v10 service worker controls the app");
      const cache = await caches.open("yamaplan-static-v10");
      const assets = ["./", "./index.html", "./styles.css", "./app.mjs", "./core.mjs", "./manifest.json", "./icon.svg", "./apple-touch-icon.png"];
      await waitFor(async () => {
        const cached = await Promise.all(assets.map((asset) => cache.match(new URL(asset, win.location.href))));
        return cached.every(Boolean);
      }, "complete offline app shell");
      for (const asset of assets) {
        assert(await cache.match(new URL(asset, win.location.href)), `offline asset missing: ${asset}`);
      }
      const cachedIndex = await cache.match(new URL("./index.html", win.location.href));
      const cachedHtml = await cachedIndex.text();
      assert(cachedHtml.includes('id="model-candidate"'), "v9 cached app shell does not contain the model selector");
      assert(cachedHtml.includes('id="mountain-candidate"'), "v9 cached app shell does not contain mountain selection");
      assert(cachedHtml.includes('id="trailhead-candidate"'), "v9 cached app shell does not contain trailhead selection");
      assert(!cachedHtml.includes('list="model-candidates"'), "v9 cached app shell contains the old filtering datalist");
      assert(doc.getElementById("model-candidate"), "controlled app DOM does not contain the new model selector");
    });
  } finally {
    if (frame) {
      const win = frame.contentWindow;
      if (win && "serviceWorker" in win.navigator) {
        await Promise.all((await win.navigator.serviceWorker.getRegistrations()).map((registration) => registration.unregister()));
      }
      frame.remove();
    }
    await Promise.all((await caches.keys()).filter((name) => name.startsWith("yamaplan-static-")).map((name) => caches.delete(name)));
    if (oldSettings === null) localStorage.removeItem(core.SETTINGS_KEY);
    else localStorage.setItem(core.SETTINGS_KEY, oldSettings);
    if (oldHistory === null) localStorage.removeItem(core.HISTORY_KEY);
    else localStorage.setItem(core.HISTORY_KEY, oldHistory);
  }
}

function appUrlForTest() {
  return new URL("../index.html", location.href).href;
}

await runCoreTests();
await runStaticSecurityTests();
await runApplicationTests();
summary.textContent = `${passed} passed, ${failed} failed`;
summary.dataset.result = failed === 0 ? "pass" : "fail";
