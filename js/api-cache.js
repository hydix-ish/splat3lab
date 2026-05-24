/**
 * 外部APIの二度目以降の読み込みを速くするためのキャッシュ。
 * - localStorage: 一覧ページ用の「結合済み rows」（TTL 付き）
 * - sessionStorage: 同一タブ内で stat.ink + Leanny Main を共有（武器ページ向け）
 */

const MAIN_BUNDLE_KEY = "spl3lab:mainBundle:v1";
/** データ版（mush のフォルダ名）が同じでも、古すぎると再取得 */
export const MAIN_BUNDLE_TTL_MS = 1000 * 60 * 60 * 6; // 6 時間

const SESS_API_KEY = (ver) => `spl3lab:sessApi:v1:${ver}`;

export function loadMainBundle(ver) {
  try {
    const raw = localStorage.getItem(MAIN_BUNDLE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.ver !== ver) return null;
    if (typeof data.ts !== "number" || Date.now() - data.ts > MAIN_BUNDLE_TTL_MS) return null;
    if (!Array.isArray(data.rows) || !data.rows.length) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveMainBundle(ver, rows) {
  try {
    localStorage.setItem(
      MAIN_BUNDLE_KEY,
      JSON.stringify({ ver, ts: Date.now(), rows }),
    );
  } catch (e) {
    console.warn("api-cache: 一覧キャッシュを保存できませんでした（容量など）", e);
  }
}

export function loadSessionStatLeanny(ver) {
  try {
    const raw = sessionStorage.getItem(SESS_API_KEY(ver));
    if (!raw) return null;
    const { statInk, leanny } = JSON.parse(raw);
    if (!Array.isArray(statInk) || !Array.isArray(leanny)) return null;
    return { statInk, leanny };
  } catch {
    return null;
  }
}

export function saveSessionStatLeanny(ver, statInk, leanny) {
  try {
    sessionStorage.setItem(
      SESS_API_KEY(ver),
      JSON.stringify({ statInk, leanny }),
    );
  } catch (e) {
    console.warn("api-cache: セッションキャッシュを保存できませんでした", e);
  }
}

/** 一覧キャッシュの各行から射程比較用の配列を作る */
export function rowsToRangeList(rows) {
  return rows
    .filter((r) => r.range != null)
    .map((r) => ({
      key: r.key,
      mainImageStems: r.mainImageStems,
      name: r.name,
      category: r.category,
      range: r.range,
    }));
}
