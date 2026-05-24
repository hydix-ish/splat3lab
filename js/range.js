import { applyGearSrc, statInkMainImageStems } from "./gear-images.js";
import {
  loadMainBundle,
  rowsToRangeList,
  saveSessionStatLeanny,
} from "./api-cache.js";

const STATINK_WEAPONS = "https://stat.ink/api/v3/weapon?full=1";
const LEANNY_LATEST = "https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/latest";
const leannyWeaponMain = (ver) =>
  `https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/${ver}/WeaponInfoMain.json`;

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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

function gameIdFromStatInk(w) {
  const nums = w.aliases?.filter((a) => /^\d+$/.test(String(a))).map((a) => Number(a));
  if (!nums?.length) return null;
  return Math.min(...nums);
}

function merge(statInkList, leannyMainList) {
  const versus = leannyMainList.filter((w) => w.Type === "Versus");
  const byId = new Map(versus.map((w) => [w.Id, w]));

  return statInkList
    .map((sw) => {
      const id = gameIdFromStatInk(sw);
      if (id == null) return null;
      const lw = byId.get(id);
      if (!lw) return null;
      const name = sw.name?.ja_JP ?? sw.key;
      const category = sw.type?.name?.ja_JP ?? sw.type?.name?.en_US ?? "—";
      return {
        key: sw.key,
        mainImageStems: statInkMainImageStems(sw),
        name,
        category,
        range: lw.Range ?? null,
      };
    })
    .filter((x) => x && x.range != null);
}

function renderAxis(maxRange) {
  const axis = document.getElementById("axis");
  const ticks = [];
  const step = maxRange > 25 ? 5 : 2.5;
  const roundedMax = Math.ceil(maxRange / step) * step;

  ticks.push(`<div class="axis-left">武器（クリックで解説）</div>`);
  ticks.push(`<div class="axis-right" aria-hidden="true">`);
  for (let v = 0; v <= roundedMax + 0.0001; v += step) {
    const pct = (v / roundedMax) * 100;
    ticks.push(`<div class="tick" style="left:${pct}%;"></div>`);
    ticks.push(`<div class="tick-label" style="left:${pct}%;">${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}</div>`);
  }
  ticks.push(`</div>`);
  axis.innerHTML = ticks.join("");
  return roundedMax;
}

function renderList(rows, maxRange) {
  const list = document.getElementById("list");
  list.replaceChildren();

  for (const r of rows) {
    const pct = (r.range / maxRange) * 100;
    const row = document.createElement("div");
    row.className = "range-row";

    const meta = document.createElement("div");
    meta.className = "range-meta";

    const nameRow = document.createElement("div");
    nameRow.className = "range-name";
    const icon = document.createElement("img");
    icon.className = "range-weapon-icon";
    icon.loading = "lazy";
    applyGearSrc(icon, "main", r.mainImageStems);

    const a = document.createElement("a");
    a.className = "weapon-link";
    a.href = `weapon.html?key=${encodeURIComponent(r.key)}`;
    a.textContent = r.name;

    nameRow.append(icon, a);

    meta.appendChild(nameRow);

    const track = document.createElement("div");
    track.className = "track";
    track.style.setProperty("--pct", pct.toFixed(4));
    track.innerHTML = `
    <div class="fill" aria-hidden="true"></div>
    <div class="dot" aria-hidden="true"></div>
    <div class="range-val">${escapeHtml(String(r.range))}</div>`;

    row.append(meta, track);
    list.appendChild(row);
  }
}

let all = [];
let axisMax = 30;

function apply() {
  const q = document.getElementById("search").value.trim().toLowerCase();
  const cat = document.getElementById("category").value;
  const status = document.getElementById("status");

  let out = all;
  if (cat) out = out.filter((r) => r.category === cat);
  if (q) out = out.filter((r) => `${r.name} ${r.category}`.toLowerCase().includes(q));

  out = [...out].sort((a, b) => a.range - b.range || a.name.localeCompare(b.name, "ja"));
  renderList(out, axisMax);
  status.textContent = `${out.length} / ${all.length} 件を表示`;
}

function fillCategories() {
  const sel = document.getElementById("category");
  const set = [...new Set(all.map((r) => r.category))].sort((a, b) => a.localeCompare(b, "ja"));
  for (const c of set) {
    const opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    sel.appendChild(opt);
  }
}

function wireUi() {
  document.getElementById("search").addEventListener("input", apply);
  document.getElementById("category").addEventListener("change", apply);
}

async function boot() {
  const status = document.getElementById("status");
  try {
    status.textContent = "API から取得中…";
    const ver = (await fetchText(LEANNY_LATEST)).trim();

    const cachedMain = loadMainBundle(ver);
    if (cachedMain) {
      all = rowsToRangeList(cachedMain.rows);
    } else {
      const [statInk, leanny] = await Promise.all([
        fetchJson(STATINK_WEAPONS),
        fetchJson(leannyWeaponMain(ver)),
      ]);
      saveSessionStatLeanny(ver, statInk, leanny);
      all = merge(statInk, leanny);
    }

    if (!all.length) throw new Error("データが空です。");

    const maxRange = Math.max(...all.map((r) => r.range));
    axisMax = renderAxis(maxRange);
    fillCategories();
    wireUi();
    apply();
    status.textContent = `読み込み完了（mush/${ver}・${all.length} 種）`;
  } catch (e) {
    console.error(e);
    status.textContent = `読み込みに失敗しました: ${e.message}`;
    document.getElementById("axis").textContent = "—";
    document.getElementById("list").textContent = "—";
  }
}

boot();

