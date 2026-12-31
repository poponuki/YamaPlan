export const SETTINGS_KEY = "yamaplan.settings.v1";
export const HISTORY_KEY = "yamaplan.history.v1";
export const HISTORY_LIMIT = 30;
export const VERIFICATION_NOTE = "Googleマップ等で要確認";

export const DEFAULT_SETTINGS = Object.freeze({
  people: "3",
  fuelEfficiency: "15",
  fuelPrice: "175",
  model: "",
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
  const model = normalizeModelName(settings.model);
  if (!model) {
    return { field: "model", message: "モデル名が未設定です。APIキーを設定して利用可能なモデルを取得し、このキーで使えるモデルを選択してください。" };
  }
  if (!/^[A-Za-z0-9._-]+$/.test(model)) {
    return { field: "model", message: "Geminiモデル名に使用できない文字が含まれています。" };
  }
  if (!Number.isInteger(Number(settings.people)) || Number(settings.people) < 1 ||
      !Number.isFinite(Number(settings.fuelEfficiency)) || Number(settings.fuelEfficiency) <= 0 ||
      !Number.isFinite(Number(settings.fuelPrice)) || Number(settings.fuelPrice) <= 0) {
    return { field: null, message: "人数・燃費・ガソリン単価を正しく入力してください。" };
  }
  return null;
}

export function normalizeModelName(value) {
  const model = String(value ?? "").trim();
  return model.startsWith("models/") ? model.slice("models/".length) : model;
}

export function extractSuggestedModelId(payload, secret = "") {
  const message = payload?.error?.message;
  if (typeof message !== "string") return "";
  const match = message.match(/please\s+update\s+your\s+code\s+to\s+use\s+models\/([A-Za-z0-9._-]*[A-Za-z0-9_-])(?=[\s.,;:!?'"<>)]|$)/i);
  const modelId = match?.[1] ?? "";
  if (secret && modelId.includes(secret)) return "";
  return /^[A-Za-z0-9._-]+$/.test(modelId) ? modelId : "";
}

export function getGeminiApiError(statusCode, operation = "generate") {
  if (statusCode === 400) return "Gemini APIがリクエストを拒否しました (HTTP 400)。モデルの機能と入力内容を確認してください。";
  if (statusCode === 401) return "Gemini APIの認証に失敗しました (HTTP 401)。APIキーが有効か、作成直後なら有効化を待って再試行してください。";
  if (statusCode === 403) return "Gemini APIへのアクセスが拒否されました (HTTP 403)。APIキー、APIの有効化、キー制限を確認してください。";
  if (statusCode === 404 && operation === "models") {
    return "利用可能なモデル一覧を取得できません (HTTP 404)。APIキーがGemini API用か確認し、Google AI Studioの現行案内を確認してください。";
  }
  if (statusCode === 404) {
    return "指定モデルが利用できないか、generateContentに対応していません (HTTP 404)。APIキーで「利用可能なモデルを取得」し、一覧にあるモデルIDを選択してください。手入力の場合は「models/」を付けず、モデルIDだけを入力してください。";
  }
  if (statusCode === 429) return "Gemini APIの利用上限に達しました (HTTP 429)。無料枠のクォータを確認して時間をおいて再試行してください。";
  if (statusCode >= 500) return `Gemini APIで一時的な障害が発生しました (HTTP ${statusCode})。時間をおいて再試行してください。`;
  return `Gemini APIリクエストに失敗しました (HTTP ${statusCode})。設定とネットワークを確認してください。`;
}

export function parseAvailableModels(payload) {
  if (!payload || !Array.isArray(payload.models)) {
    throw new TypeError("Geminiのモデル一覧を読み取れませんでした。");
  }
  const seen = new Set();
  const models = [];
  for (const model of payload.models) {
    if (!Array.isArray(model?.supportedGenerationMethods) ||
        !model.supportedGenerationMethods.includes("generateContent")) continue;
    const id = normalizeModelName(model.baseModelId || model.name);
    if (!/^[A-Za-z0-9._-]+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, displayName: String(model.displayName || id) });
  }
  return models;
}

export async function fetchAvailableModels(apiKey, fetcher = fetch) {
  if (!apiKey) throw new Error("Gemini APIキーが未設定です。「利用可能なモデルを取得」する前にキーを入力してください。");

  const models = [];
  const seenIds = new Set();
  const seenPageTokens = new Set();
  let pageToken = "";
  do {
    const endpoint = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    endpoint.searchParams.set("pageSize", "1000");
    if (pageToken) endpoint.searchParams.set("pageToken", pageToken);

    let response;
    try {
      response = await fetcher(endpoint, {
        headers: { "x-goog-api-key": apiKey },
      });
    } catch {
      throw new Error("Gemini APIに接続できません。ネットワークや通信制限を確認してください。");
    }
    if (!response.ok) throw new Error(getGeminiApiError(response.status, "models"));

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Gemini APIのモデル一覧を読み取れませんでした。時間をおいて再試行してください。");
    }
    for (const model of parseAvailableModels(payload)) {
      if (seenIds.has(model.id)) continue;
      seenIds.add(model.id);
      models.push(model);
    }
    pageToken = typeof payload.nextPageToken === "string" ? payload.nextPageToken : "";
    if (pageToken && seenPageTokens.has(pageToken)) {
      throw new Error("Gemini APIのモデル一覧ページが重複しています。時間をおいて再試行してください。");
    }
    if (pageToken) seenPageTokens.add(pageToken);
  } while (pageToken);

  return models;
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

export function placeSectionMarkersOnNewLines(text) {
  const source = String(text);
  return source.replace(/[ \t]*■/g, (marker, offset) => {
    const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
    const prefix = source.slice(lineStart, offset);
    return /^[ \t]*$/.test(prefix) ? "■" : "\n■";
  });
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
