export const SETTINGS_KEY = "yamaplan.settings.v1";
export const HISTORY_KEY = "yamaplan.history.v1";
export const HISTORY_LIMIT = 30;
export const VERIFICATION_NOTE = "Googleマップ等で要確認";

export const DEFAULT_SETTINGS = Object.freeze({
  people: "3",
  fuelEfficiency: "15",
  fuelPrice: "175",
  model: "gemini-2.5-flash",
  apiKey: "",
});

export function readSettings(storage) {
  const raw = storage.getItem(SETTINGS_KEY);
  if (raw === null) return { ...DEFAULT_SETTINGS };
  const settings = JSON.parse(raw);
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError("保存された設定の形式が正しくありません。");
  }
  return { ...DEFAULT_SETTINGS, ...settings };
}

export function writeSettings(storage, settings) {
  const record = {
    people: String(settings.people),
    fuelEfficiency: String(settings.fuelEfficiency),
    fuelPrice: String(settings.fuelPrice),
    model: String(settings.model),
    apiKey: String(settings.apiKey),
  };
  storage.setItem(SETTINGS_KEY, JSON.stringify(record));
}

export function readHistory(storage) {
  const raw = storage.getItem(HISTORY_KEY);
  if (raw === null) return [];
  const history = JSON.parse(raw);
  if (!Array.isArray(history)) throw new TypeError("保存された履歴の形式が正しくありません。");
  return history;
}

export function writeHistory(storage, history) {
  storage.setItem(
    HISTORY_KEY,
    JSON.stringify(history.slice(0, HISTORY_LIMIT), (key, value) => key === "apiKey" ? undefined : value),
  );
}

export function createHistoryEntry({ id, createdAt, inputs, articles, routeUrl, parkingUrl }) {
  return {
    id,
    createdAt,
    inputs: {
      station: String(inputs.station),
      mountain: String(inputs.mountain),
      date: String(inputs.date),
      people: String(inputs.people),
      fuelEfficiency: String(inputs.fuelEfficiency),
      fuelPrice: String(inputs.fuelPrice),
      model: String(inputs.model),
    },
    articles: {
      yamap: String(articles.yamap),
      line: String(articles.line),
      yamarii: String(articles.yamarii),
    },
    routeUrl: String(routeUrl),
    parkingUrl: String(parkingUrl),
  };
}

export function buildMapUrls(station, mountain) {
  const destination = `${mountain} 登山口 駐車場`;
  const route = new URL("https://www.google.com/maps/dir/");
  route.search = new URLSearchParams({
    api: "1",
    origin: station,
    destination,
    travelmode: "driving",
  }).toString();

  const parking = new URL("https://www.google.com/maps/search/");
  parking.search = new URLSearchParams({ api: "1", query: destination }).toString();
  return { routeUrl: route.toString(), parkingUrl: parking.toString() };
}

export function safeMapUrl(value, fallback) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "www.google.com" && url.pathname.startsWith("/maps/")) {
      return url.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function validateSettings(settings) {
  if (!settings.apiKey) {
    return { field: "apiKey", message: "Gemini APIキーが未設定です。「車・Geminiの設定」からキーを入力してください。" };
  }
  if (!/^[A-Za-z0-9._-]+$/.test(settings.model)) {
    return { field: "model", message: "Geminiモデル名に使用できない文字が含まれています。" };
  }
  if (!Number.isInteger(Number(settings.people)) || Number(settings.people) < 1 ||
      !Number.isFinite(Number(settings.fuelEfficiency)) || Number(settings.fuelEfficiency) <= 0 ||
      !Number.isFinite(Number(settings.fuelPrice)) || Number(settings.fuelPrice) <= 0) {
    return { field: null, message: "人数・燃費・ガソリン単価を正しく入力してください。" };
  }
  return null;
}

export async function copyText(text, clipboard) {
  if (typeof clipboard?.writeText !== "function") throw new TypeError("クリップボードを利用できません。");
  await clipboard.writeText(text);
}

export function redactSecret(text, secret) {
  if (!secret) return text;
  return text.split(secret).join("[APIキー保護]");
}

export function appendVerificationNote(text) {
  const withoutTrailingNote = text.trim().replace(new RegExp(`(?:\\r?\\n)*${VERIFICATION_NOTE}$`), "");
  return `${withoutTrailingNote}\n\n${VERIFICATION_NOTE}`;
}

export function parseArticles(rawText) {
  const normalized = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(normalized);
  for (const key of ["yamap", "line", "yamarii"]) {
    if (typeof parsed?.[key] !== "string" || parsed[key].trim() === "") {
      throw new TypeError("生成結果に必要な記事がありません。");
    }
  }
  return {
    yamap: parsed.yamap,
    line: parsed.line,
    yamarii: parsed.yamarii,
  };
}
