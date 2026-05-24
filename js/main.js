import {
  applyGearSrc,
  statInkMainImageStems,
  statInkSubImageStems,
  statInkSpecialImageStems,
} from "./gear-images.js";
import {
  loadMainBundle,
  saveMainBundle,
  saveSessionStatLeanny,
} from "./api-cache.js";

const STATINK_WEAPONS = "https://stat.ink/api/v3/weapon?full=1";
const LEANNY_LATEST = "https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/latest";
const leannyWeaponMain = (ver) =>
  `https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/${ver}/WeaponInfoMain.json`;
const leannyWeaponParam = (ver, stem) =>
  `https://raw.githubusercontent.com/Leanny/splat3/main/data/parameter/${ver}/weapon/${stem}.game__GameParameterTable.json`;

const ROW_SUFFIX = new Set(["O", "M", "Msn", "H", "Oct"]);

/** Leanny WeaponInfo の __RowId から Weapon*.game__GameParameterTable のベース名へ */
function rowIdToWeaponStem(rowId) {
  const parts = rowId.split("_");
  while (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (/^\d+$/.test(last) || ROW_SUFFIX.has(last)) {
      parts.pop();
      continue;
    }
    break;
  }
  const words = [];
  for (const seg of parts) {
    const m = seg.match(/[A-Z][a-z]*/g);
    if (m && m.length > 1) words.push(...m);
    else words.push(seg);
  }
  const pascal = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
  return `Weapon${pascal}`;
}

/** 敵イカを倒すのに必要なヒット数の目安（内部ダメージ 1000 = 1 撃破想定、最大単発ダメージで割った切り上げ） */
function confirmedKillHits(gp) {
  if (!gp || typeof gp !== "object") return null;

  const blast = gp.BlastParam;
  const dist = blast?.DistanceDamage;
  if (Array.isArray(dist) && dist.length) {
    const mx = Math.max(...dist.map((x) => x.Damage));
    if (mx > 0) return Math.ceil(1000 / mx);
  }

  const dp = gp.DamageParam;
  const t = dp?.$type;
  if (t === "spl__BulletChargerDamageParam") {
    const v = dp.ValueFullCharge ?? dp.ValueMaxCharge;
    return v ? Math.ceil(1000 / v) : null;
  }
  if (t === "spl__BulletShooterDamageParam" && dp.ValueMax) {
    return Math.ceil(1000 / dp.ValueMax);
  }
  if (t === "spl__BulletSpinnerDamageParam") {
    const v = Math.max(dp.ValueMax ?? 0, dp.ValueFullChargeMax ?? 0);
    return v ? Math.ceil(1000 / v) : null;
  }

  const units = gp.UnitGroupParam?.Unit;
  if (Array.isArray(units)) {
    const vals = units.map((u) => u.DamageParam?.ValueMax).filter((x) => typeof x === "number");
    if (vals.length) return Math.ceil(1000 / Math.max(...vals));
  }

  for (const key of ["VerticalSwingUnitGroupParam", "WideSwingUnitGroupParam"]) {
    const vdp = gp[key]?.DamageParam;
    const ins = vdp?.Inside;
    if (ins?.DamageMaxValue != null) {
      const mx = Math.max(ins.DamageMaxValue, vdp.Outside?.DamageMaxValue ?? 0);
      return Math.ceil(1000 / mx);
    }
  }

  const sdp = gp.SwingUnitGroupParam?.DamageParam;
  const sdIn = sdp?.Inside;
  if (sdIn?.DamageMaxValue != null) {
    const mx = Math.max(sdIn.DamageMaxValue, sdp.Outside?.DamageMaxValue ?? 0);
    return Math.ceil(1000 / mx);
  }

  const det = gp.spl__BulletStringerParam?.DetonationParam?.BlastParam?.DistanceDamage;
  if (Array.isArray(det) && det.length) {
    const mx = Math.max(...det.map((x) => x.Damage));
    return Math.ceil(1000 / mx);
  }

  let saberMax = 0;
  for (const k of Object.keys(gp)) {
    if (!k.startsWith("BulletSaber")) continue;
    const h = gp[k]?.DamageParam?.HitDamage;
    if (typeof h === "number") saberMax = Math.max(saberMax, h);
  }
  if (saberMax) return Math.ceil(1000 / saberMax);

  const groups = gp.spl__BulletShelterShotgunParam?.GroupParams;
  if (Array.isArray(groups)) {
    let mx = 0;
    for (const g of groups) {
      const vm = g.DamageParam?.ValueMax;
      if (typeof vm === "number") mx = Math.max(mx, vm);
    }
    if (mx) return Math.ceil(1000 / mx);
  }

  return null;
}

async function mapInBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    const part = await Promise.all(chunk.map(fn));
    out.push(...part);
  }
  return out;
}

/** stat.ink の aliases から Leanny Id に対応する数値を取得 */
function gameIdFromStatInk(w) {
  const nums = w.aliases?.filter((a) => /^\d+$/.test(String(a))).map((a) => Number(a));
  if (!nums?.length) return null;
  return Math.min(...nums);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.text();
}

function mergeRows(statInkList, leannyMainList) {
  const versus = leannyMainList.filter((w) => w.Type === "Versus");
  const byId = new Map(versus.map((w) => [w.Id, w]));

  return statInkList
    .map((sw) => {
      const id = gameIdFromStatInk(sw);
      if (id == null) return null;
      const lw = byId.get(id);
      if (!lw) return null;

      const category = sw.type?.name?.ja_JP ?? sw.type?.name?.en_US ?? "—";
      const name = sw.name?.ja_JP ?? sw.key;
      const sub = sw.sub?.name?.ja_JP ?? "—";
      const special = sw.special?.name?.ja_JP ?? "—";

      return {
        key: sw.key,
        mainImageStems: statInkMainImageStems(sw),
        subImageStems: statInkSubImageStems(sw),
        specialImageStems: statInkSpecialImageStems(sw),
        rowId: lw.__RowId,
        category,
        name,
        sub,
        special,
        sp: lw.SpecialPoint ?? null,
        range: lw.Range ?? null,
        confirmedKill: null,
        sortName: name,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.sortName.localeCompare(b.sortName, "ja"));
}

async function enrichConfirmedKills(rowList, ver) {
  await mapInBatches(rowList, 14, async (r) => {
    const stem = rowIdToWeaponStem(r.rowId);
    const url = leannyWeaponParam(ver, stem);
    try {
      const data = await fetchJson(url);
      r.confirmedKill = confirmedKillHits(data.GameParameters);
    } catch (e) {
      console.warn(stem, e);
      r.confirmedKill = null;
    }
  });
}

let rows = [];
let sortKey = "category";
let sortDir = 1;

function gearNameCell(kind, stemOrStems, inner) {
  const td = document.createElement("td");
  td.className = kind === "main" ? "td-gear td-gear--main" : "td-gear";
  const row = document.createElement("span");
  row.className = "gear-name-row";
  const img = document.createElement("img");
  img.loading = "lazy";
  applyGearSrc(img, kind, stemOrStems);
  if (kind === "main") {
    const thumb = document.createElement("span");
    thumb.className = "gear-thumb";
    thumb.appendChild(img);
    row.appendChild(thumb);
  } else {
    row.appendChild(img);
  }
  row.appendChild(inner);
  td.appendChild(row);
  return td;
}

function renderTbody(data) {
  const tbody = document.getElementById("tbody");
  tbody.replaceChildren();

  for (const r of data) {
    const tr = document.createElement("tr");
    const kill =
      r.confirmedKill != null
        ? `${r.confirmedKill}ヒット`
        : "—";

    const catTd = document.createElement("td");
    catTd.innerHTML = `<span class="category-pill">${escapeHtml(r.category)}</span>`;

    const nameA = document.createElement("a");
    nameA.className = "weapon-link";
    nameA.href = `weapon.html?key=${encodeURIComponent(r.key)}`;
    nameA.textContent = r.name;

    const subSpan = document.createElement("span");
    subSpan.className = "gear-name-text";
    subSpan.textContent = r.sub;

    const spSpan = document.createElement("span");
    spSpan.className = "gear-name-text";
    spSpan.textContent = r.special;

    tr.append(
      catTd,
      gearNameCell("main", r.mainImageStems, nameA),
      gearNameCell("sub", r.subImageStems, subSpan),
      gearNameCell("special", r.specialImageStems, spSpan),
    );

    const tdSp = document.createElement("td");
    tdSp.className = "num";
    tdSp.textContent = r.sp != null ? String(r.sp) : "—";
    const tdRange = document.createElement("td");
    tdRange.className = "num";
    tdRange.textContent = r.range != null ? String(r.range) : "—";
    const tdKill = document.createElement("td");
    tdKill.className = "num";
    tdKill.textContent = kill;

    tr.append(tdSp, tdRange, tdKill);
    tbody.appendChild(tr);
  }
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function applyFilter() {
  const q = document.getElementById("search").value.trim().toLowerCase();
  const cat = document.getElementById("category").value;

  let out = rows.filter((r) => {
    if (cat && r.category !== cat) return false;
    if (!q) return true;
    const hay = `${r.name} ${r.sub} ${r.special} ${r.category}`.toLowerCase();
    return hay.includes(q);
  });

  out = [...out].sort((a, b) => compareRows(a, b, sortKey, sortDir));
  renderTbody(out);
  document.getElementById("status").textContent = `${out.length} / ${rows.length} 件を表示`;
}

function compareRows(a, b, key, dir) {
  const mul = dir;
  const av = a[key];
  const bv = b[key];
  let cmp = 0;
  if (key === "name" || key === "category" || key === "sub" || key === "special") {
    cmp = String(av ?? "").localeCompare(String(bv ?? ""), "ja");
  } else {
    const an = av == null ? -Infinity : Number(av);
    const bn = bv == null ? -Infinity : Number(bv);
    cmp = an === bn ? 0 : an - bn;
  }
  if (cmp !== 0) return mul * cmp;
  return a.sortName.localeCompare(b.sortName, "ja");
}

function initSortHeaders() {
  document.querySelectorAll("#weapon-table thead th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.getAttribute("data-sort");
      if (sortKey === k) sortDir *= -1;
      else {
        sortKey = k;
        const textKeys = ["name", "category", "sub", "special"];
        sortDir = textKeys.includes(k) || k === "confirmedKill" ? 1 : -1;
      }
      applyFilter();
    });
  });
}

function fillCategories() {
  const sel = document.getElementById("category");
  const set = [...new Set(rows.map((r) => r.category))].sort((a, b) => a.localeCompare(b, "ja"));
  for (const c of set) {
    const opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    sel.appendChild(opt);
  }
}

async function boot() {
  const statusEl = document.getElementById("status");
  try {
    statusEl.textContent = "一覧を取得中…";
    const ver = (await fetchText(LEANNY_LATEST)).trim();

    const cached = loadMainBundle(ver);
    if (cached) {
      rows = cached.rows;
    } else {
      const [statInk, leanny] = await Promise.all([
        fetchJson(STATINK_WEAPONS),
        fetchJson(leannyWeaponMain(ver)),
      ]);

      rows = mergeRows(statInk, leanny);
      if (!rows.length) throw new Error("結合結果が空です。");

      saveSessionStatLeanny(ver, statInk, leanny);

      statusEl.textContent = `武器パラメータを取得中…（${rows.length} 種・並列取得）`;
      await enrichConfirmedKills(rows, ver);

      saveMainBundle(ver, rows);
    }

    if (!rows.length) throw new Error("結合結果が空です。");

    fillCategories();
    initSortHeaders();
    document.getElementById("search").addEventListener("input", applyFilter);
    document.getElementById("category").addEventListener("change", applyFilter);

    sortKey = "category";
    sortDir = 1;
    applyFilter();

    statusEl.textContent = `読み込み完了（mush/${ver}・${rows.length} 種）`;
  } catch (e) {
    console.error(e);
    statusEl.textContent = `読み込みに失敗しました: ${e.message}`;
    document.getElementById("tbody").innerHTML = `<tr><td colspan="7">ネットワークや CORS を確認し、ページを再読み込みしてください。</td></tr>`;
  }
}

boot();
