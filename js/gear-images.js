/** stat.ink のキーに対応するローカル画像: images/{main|sub|special}/{stem}.{webp|png} … 複数 stem は順に試行 */

const EXTS = ["webp", "png"];

/** ファイル名に使えない文字を除去・置換（stat.ink 日本語武器名用） */
export function sanitizeStatInkWeaponFilename(name) {
  if (name == null || name === "") return "";
  return String(name)
    .replace(/\u0000/g, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * メイン武器画像: stat.ink の key（例: 96gal.png）→ main → ja_JP 表記の順で試す
 * @param {object} sw stat.ink weapon オブジェクト
 */
export function statInkMainImageStems(sw) {
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (s == null || s === "" || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  if (sw.key) push(sw.key);
  if (sw.main && sw.main !== sw.key) push(sw.main);
  push(sanitizeStatInkWeaponFilename(sw.name?.ja_JP));
  return out;
}

/**
 * サブ武器画像: key → ja_JP 表記
 * @param {object} sw stat.ink weapon オブジェクト
 */
export function statInkSubImageStems(sw) {
  const sub = sw.sub;
  if (!sub) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (s == null || s === "" || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  if (sub.key) push(sub.key);
  push(sanitizeStatInkWeaponFilename(sub.name?.ja_JP));
  return out;
}

/**
 * スペシャル画像: key → ja_JP 表記
 * @param {object} sw stat.ink weapon オブジェクト
 */
export function statInkSpecialImageStems(sw) {
  const sp = sw.special;
  if (!sp) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (s == null || s === "" || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  if (sp.key) push(sp.key);
  push(sanitizeStatInkWeaponFilename(sp.name?.ja_JP));
  return out;
}

/**
 * @param {HTMLImageElement} img
 * @param {"main" | "sub" | "special"} kind
 * @param {string | string[] | null | undefined} stemOrStems
 */
export function applyGearSrc(img, kind, stemOrStems) {
  img.classList.add("gear-icon");
  img.alt = "";
  img.decoding = "async";
  const stems = Array.isArray(stemOrStems)
    ? stemOrStems.filter((s) => s != null && String(s).trim() !== "")
    : stemOrStems != null && String(stemOrStems).trim() !== ""
      ? [stemOrStems]
      : [];
  if (!stems.length) {
    img.style.display = "none";
    return;
  }
  const urls = [];
  for (const stem of stems) {
    for (const ext of EXTS) {
      urls.push(`images/${kind}/${stem}.${ext}`);
    }
  }
  let urlIdx = 0;
  img.style.display = "";
  img.onload = () => {
    img.onerror = null;
  };
  img.onerror = () => {
    urlIdx += 1;
    if (urlIdx < urls.length) {
      img.src = urls[urlIdx];
    } else {
      img.style.display = "none";
      img.onerror = null;
    }
  };
  img.src = urls[0];
}
