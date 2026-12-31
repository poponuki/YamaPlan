import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  HISTORY_KEY,
  HISTORY_LIMIT,
  SETTINGS_KEY,
  appendVerificationNote,
  buildMapUrls,
  copyText,
  createHistoryEntry,
  extractSuggestedModelId,
  fetchAvailableModels,
  getGeminiApiError,
  normalizeModelName,
  parseArticles,
  placeSectionMarkersOnNewLines,
  readHistory,
  readSettings,
  redactSecret,
  safeMapUrl,
  validateSettings,
  writeHistory,
  writeSettings,
} from "../core.mjs";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

test("settings persist in local storage and use documented defaults", () => {
  const storage = memoryStorage();
  assert.deepEqual(readSettings(storage), { ...DEFAULT_SETTINGS });
  writeSettings(storage, { ...DEFAULT_SETTINGS, apiKey: "secret-key", people: 4 });
  assert.equal(SETTINGS_KEY, "yamaplan.settings.v1");
  assert.equal(readSettings(storage).apiKey, "secret-key");
  assert.equal(readSettings(storage).people, "4");
});

test("history entries whitelist fields and never retain the API key", () => {
  const entry = createHistoryEntry({
    id: "one",
    createdAt: "2026-12-30T00:00:00.000Z",
    inputs: { station: "新宿", mountain: "大菩薩嶺", date: "2027-01-01", people: 3, fuelEfficiency: 15, fuelPrice: 175, model: "gemini-test", apiKey: "secret-key" },
    articles: { yamap: "plan", line: "short plan", yamarii: "event plan" },
    routeUrl: "https://maps.example/route",
    parkingUrl: "https://maps.example/parking",
    apiKey: "secret-key",
  });
  assert.equal("apiKey" in entry, false);
  assert.equal("apiKey" in entry.inputs, false);
  assert.equal(JSON.stringify(entry).includes("secret-key"), false);
});

test("history writes cap the saved list at the newest 30 entries", () => {
  const storage = memoryStorage();
  const entries = Array.from({ length: 35 }, (_, index) => ({ id: String(index), apiKey: "secret-key" }));
  writeHistory(storage, entries);
  const saved = readHistory(storage);
  assert.equal(HISTORY_KEY, "yamaplan.history.v1");
  assert.equal(HISTORY_LIMIT, 30);
  assert.equal(saved.length, 30);
  assert.equal(saved[0].id, "0");
  assert.equal(saved.at(-1).id, "29");
  assert.equal(JSON.stringify(saved).includes("secret-key"), false);
});

test("map URLs encode station and parking search terms", () => {
  const urls = buildMapUrls("新宿駅", "大菩薩嶺");
  const route = new URL(urls.routeUrl);
  const parking = new URL(urls.parkingUrl);
  assert.equal(route.searchParams.get("origin"), "新宿駅");
  assert.equal(route.searchParams.get("destination"), "大菩薩嶺 登山口 駐車場");
  assert.equal(route.searchParams.get("travelmode"), "driving");
  assert.equal(parking.searchParams.get("query"), "大菩薩嶺 登山口 駐車場");
});

test("restored links reject non-Google Maps URL schemes and hosts", () => {
  const fallback = "https://www.google.com/maps/dir/?api=1";
  assert.equal(safeMapUrl("javascript:alert(1)", fallback), fallback);
  assert.equal(safeMapUrl("https://attacker.example/maps/search/", fallback), fallback);
  assert.equal(safeMapUrl("https://www.google.com/maps/search/?api=1", fallback), "https://www.google.com/maps/search/?api=1");
});

test("generated articles redact the key and always end with the verification note", () => {
  assert.equal(redactSecret("Text secret-key elsewhere", "secret-key"), "Text [APIキー保護] elsewhere");
  assert.equal(appendVerificationNote("本文\n\nGoogleマップ等で要確認"), "本文\n\nGoogleマップ等で要確認");
  assert.equal(appendVerificationNote("本文").endsWith("Googleマップ等で要確認"), true);
});

test("article response requires all three non-empty platform texts", () => {
  assert.deepEqual(parseArticles('{"yamap":"a","line":"b","yamarii":"c"}'), { yamap: "a", line: "b", yamarii: "c" });
  assert.throws(() => parseArticles('{"yamap":"a","line":"b"}'), /記事がありません/);
});

test("YAMAP and LINE section markers start new lines without duplicate blank lines", () => {
  for (const [article, expected] of [
    ["YAMAP本文■集合\n■装備", "YAMAP本文\n■集合\n■装備"],
    ["LINE本文■集合\n■装備", "LINE本文\n■集合\n■装備"],
  ]) {
    assert.equal(placeSectionMarkersOnNewLines(article), expected);
  }
  assert.equal(placeSectionMarkersOnNewLines("本文  ■集合\n\n  ■装備"), "本文\n■集合\n\n■装備");
  assert.equal(placeSectionMarkersOnNewLines("■集合\n■装備"), "■集合\n■装備");
});

test("settings validation rejects missing keys, unsafe model names, and invalid trip settings", () => {
  const valid = { apiKey: "test-key", model: "gemini-current-model", people: "3", fuelEfficiency: "15", fuelPrice: "175" };
  assert.equal(DEFAULT_SETTINGS.model, "");
  assert.equal(validateSettings(valid), null);
  assert.equal(validateSettings({ ...valid, apiKey: "" }).field, "apiKey");
  assert.equal(validateSettings({ ...valid, model: "" }).field, "model");
  assert.equal(validateSettings({ ...valid, model: "gemini/test" }).field, "model");
  assert.equal(validateSettings({ ...valid, model: "models/gemini-current-model" }), null);
  assert.equal(validateSettings({ ...valid, people: "0" }).field, null);
  assert.equal(validateSettings({ ...valid, fuelEfficiency: "NaN" }).field, null);
  assert.equal(normalizeModelName(" models/gemini-current-model "), "gemini-current-model");
});

test("model discovery paginates, keeps generateContent IDs, and sends API keys only in headers", async () => {
  const calls = [];
  const pages = [
    {
      models: [
        { name: "models/gemini-current-v1", baseModelId: "gemini-current", displayName: "<img>Current", supportedGenerationMethods: ["generateContent"] },
        { name: "models/embedding-current", baseModelId: "embedding-current", supportedGenerationMethods: ["embedContent"] },
      ],
      nextPageToken: "page-two",
    },
    {
      models: [
        { name: "models/gemini-current-v1", baseModelId: "gemini-current", displayName: "Duplicate", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-other", displayName: "Fallback model ID", supportedGenerationMethods: ["generateContent"] },
        { name: "models/not-a-safe-id", baseModelId: "models/../unsafe", supportedGenerationMethods: ["generateContent"] },
      ],
    },
  ];
  const models = await fetchAvailableModels("secret-key", async (url, options) => {
    calls.push({ url: new URL(url), options });
    return { ok: true, json: async () => pages[calls.length - 1] };
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("pageSize"), "1000");
  assert.equal(calls[1].url.searchParams.get("pageToken"), "page-two");
  for (const call of calls) {
    assert.equal(call.url.searchParams.has("key"), false);
    assert.equal(call.url.href.includes("secret-key"), false);
    assert.equal(call.options.headers["x-goog-api-key"], "secret-key");
  }
  assert.deepEqual(models, [
    { id: "gemini-current", displayName: "<img>Current" },
    { id: "gemini-other", displayName: "Fallback model ID" },
  ]);
});

test("model 404 guidance directs users to a fresh per-key model list without echoing secrets", () => {
  const message = getGeminiApiError(404);
  assert.match(message, /利用可能なモデルを取得/);
  assert.match(message, /models\//);
  assert.doesNotMatch(message, /secret-key|AIza/);
});

test("legacy-model 404 extracts only a well-formed successor ID from the API message", () => {
  const payload = {
    error: {
      message: "This model models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite. Sensitive detail must not be shown.",
    },
  };
  assert.equal(extractSuggestedModelId(payload), "gemini-3.5-flash-lite");
  assert.equal(extractSuggestedModelId({ error: { message: "Please update your code to use models/gemini/unsafe" } }), "");
  assert.equal(extractSuggestedModelId({ error: { message: "Please update your code to use models/test-secret." } }, "test-secret"), "");
  assert.equal(extractSuggestedModelId({ error: { message: "test-secret" } }), "");
  assert.equal(extractSuggestedModelId(null), "");
});

test("copy helper forwards the exact editable article to the clipboard", async () => {
  let copied;
  await copyText("edited plan", { writeText: async (value) => { copied = value; } });
  assert.equal(copied, "edited plan");
  await assert.rejects(() => copyText("plan", {}), /クリップボード/);
});
