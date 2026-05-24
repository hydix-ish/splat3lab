import {
  applyGearSrc,
  statInkMainImageStems,
  statInkSubImageStems,
  statInkSpecialImageStems,
} from "./gear-images.js";
import { loadSessionStatLeanny, saveSessionStatLeanny } from "./api-cache.js";

const STATINK_WEAPONS = "https://stat.ink/api/v3/weapon?full=1";
const LEANNY_LATEST = "https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/latest";
const leannyWeaponMain = (ver) =>
  `https://raw.githubusercontent.com/Leanny/splat3/main/data/mush/${ver}/WeaponInfoMain.json`;
const leannyWeaponParam = (ver, stem) =>
  `https://raw.githubusercontent.com/Leanny/splat3/main/data/parameter/${ver}/weapon/${stem}.game__GameParameterTable.json`;

const ROW_SUFFIX = new Set(["O", "M", "Msn", "H", "Oct"]);

function qs(name) {
  return new URLSearchParams(location.search).get(name);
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

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function gameIdFromStatInk(w) {
  const nums = w.aliases?.filter((a) => /^\d+$/.test(String(a))).map((a) => Number(a));
  if (!nums?.length) return null;
  return Math.min(...nums);
}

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

function kvItem(k, v) {
  return `<div class="kv"><span class="k">${escapeHtml(k)}</span><span class="v">${escapeHtml(v)}</span></div>`;
}

function renderKv(targetId, pairs) {
  const el = document.getElementById(targetId);
  if (!el) return;
  el.innerHTML = pairs.map(([k, v]) => kvItem(k, v)).join("");
}

function buildTips(name, category, sub, special, sp, range, confirmedKill, uiParams) {
  const tips = [];
  const add = (title, body) => tips.push({ title, body });

  const meter = Object.fromEntries((uiParams ?? []).map((p) => [p.Type, p.Value]));
  const rangeTxt = range != null ? `射程${range}` : "射程—";
  const spTxt = sp != null ? `必要SP${sp}` : "必要SP—";
  const killTxt = confirmedKill != null ? `確定${confirmedKill}ヒット` : "確定—";

  // ── 武器固有の要約（必ず武器名・サブ・スペ・数値を含める） ─────────────
  add(
    `${name}の役割メモ`,
    `${name}は「${category}」で、構成はサブ「${sub}」/ スペシャル「${special}」。${rangeTxt}・${spTxt}・${killTxt}を前提に、${range != null && range >= 20 ? "距離を保って主導権を取る" : range != null && range <= 10 ? "近づくまでのルート作りと奇襲" : "前線の押し引きを管理"}のが主軸です。`
  );

  // ── 射程帯別 ─────────────────────────────────
  if (range != null) {
    if (range >= 20) {
      add(
        "立ち位置",
        `${name}（${rangeTxt}）は長射程寄り。正面で詰めるより、遮蔽物越しに「相手の有効射程の外から触る」位置を維持します。詰められたら一旦引いて、${special}が溜まるまで無理に対面しない判断が強いです。`
      );
    } else if (range <= 10) {
      add(
        "仕掛け方",
        `${name}（${rangeTxt}）は短射程寄り。正面対面より「先に撃てる角度」を作って${confirmedKill != null ? `${confirmedKill}ヒット` : "素早い確定"}を押し付けます。サブ「${sub}」で足場/索敵/退路を作ってから突っ込み、ダメなら即離脱が安定です。`
      );
    } else {
      add(
        "前線の押し引き",
        `${name}（${rangeTxt}）は中射程帯。味方前衛の半歩後ろから牽制しつつ、${spTxt}を意識して塗りを挟み、${special}のタイミングでラインを上げます。人数不利の無理対面は避けて、サブ「${sub}」で時間を稼ぐのが強いです。`
      );
    }
  }

  // ── 確定数別 ─────────────────────────────────
  if (confirmedKill != null) {
    if (confirmedKill <= 2) {
      add(
        "対面の勝ち筋",
        `${name}は${killTxt}寄り。角から先撃ち→短時間で落とすのが最強です。単独で突っ込むより、味方の射線と合わせて2vs1を作ると安定してキルが取れます。`
      );
    } else if (confirmedKill >= 4) {
      add(
        "対面の注意点",
        `${name}は${killTxt}寄りで、真正面の撃ち合いが長引きやすいです。まずは${sub}で相手の動きを制限し、味方の追撃が入る状況で勝負。ワンチャン狙いの単独凸は避けましょう。`
      );
    }
  }

  // ── スペシャル必要ポイント別 ───────────────────────
  if (sp != null) {
    if (sp <= 180) {
      add(
        "スペシャル運用",
        `${special}は${spTxt}で回りやすい部類。無理対面より「塗って溜める→${special}で前線を動かす」を繰り返すと${name}らしさが出ます。`
      );
    } else if (sp >= 210) {
      add(
        "スペシャル運用",
        `${special}は${spTxt}で重め。小競り合いで雑に吐くより、打開や抑えの要所で「当て切れる位置」から使うのが強いです。`
      );
    }
  }

  if (meter.Weight != null && meter.Weight >= 80) {
    add(
      "足回り",
      `${name}は重さが高めの傾向。詰めるときは一直線に走らず、遮蔽物で射線を切りながら近づきましょう。無理なら${sub}→潜伏で仕切り直しが安定です。`
    );
  }

  if (meter.Charge != null && meter.Charge >= 60) {
    add(
      "チャージ管理",
      `${name}はチャージ要素が強め。溜め始める場所＝逃げ道がある場所に固定し、外した後に詰められない位置で戦いましょう。`
    );
  }

  // ── サブ / スペの「その武器の構成」を前提にした行動 ─────────────────
  add(
    "サブの使い所",
    `サブ「${sub}」は、対面前の牽制・索敵・退路確保のどれに当てるかで価値が変わります。${name}では「${special}を使う直前に盤面を整える」目的で投げると噛み合いやすいです。`
  );

  add(
    "スペシャルの起点",
    `スペシャル「${special}」は、撃つ/置く前に「次に前へ出る場所」を決めておくと強いです。${name}は${rangeTxt}なので、${special}で作った有利を${range != null && range <= 10 ? "一気に詰め" : "ライン上げ"}に変換しましょう。`
  );

  return tips;
}

function renderTips(tips) {
  const el = document.getElementById("tips");
  if (!el) return;
  el.innerHTML = tips
    .map(
      (t) => `\n<div class=\"tip\">\n  <div class=\"tip-title\">${escapeHtml(t.title)}</div>\n  <div class=\"tip-body\">${escapeHtml(t.body)}</div>\n</div>`,
    )
    .join("");
}

function renderWeaponGear(mainStems, subStems, specialStems, mainName, subName, specialName) {
  const el = document.getElementById("weapon-gear");
  el.replaceChildren();
  const items = [
    ["main", mainStems, "メイン", mainName],
    ["sub", subStems, "サブ", subName],
    ["special", specialStems, "スペシャル", specialName],
  ];
  for (const [kind, stemOrStems, label, name] of items) {
    const fig = document.createElement("figure");
    fig.className = `weapon-gear-item weapon-gear-item--${kind}`;
    const img = document.createElement("img");
    img.className = "weapon-gear-img";
    applyGearSrc(img, kind, stemOrStems);
    img.alt = `${label}: ${name}`;
    if (kind === "main") {
      // 添付イメージのレイアウトに合わせ、メインはアイコン中心
      fig.append(img);
    } else {
      // 添付イメージのレイアウト:
      // 1) 見出し（サブ / スペシャル）
      // 2) 下段: アイコン + 名前（横並び）
      const title = document.createElement("div");
      title.className = `weapon-gear-side-title`;
      title.textContent = label;

      const body = document.createElement("div");
      body.className = `weapon-gear-side-body`;

      const sideName = document.createElement("div");
      sideName.className = `weapon-gear-side-name`;
      sideName.textContent = name;

      body.append(img, sideName);
      fig.append(title, body);
    }
    el.append(fig);
  }
}

async function boot() {
  const key = qs("key");
  const status = document.getElementById("status");

  if (!key) {
    const t = document.getElementById("weapon-title");
    const st = document.getElementById("weapon-subtitle");
    if (t) t.textContent = "武器解説";
    if (st) st.textContent = "key が指定されていません";
    status.textContent = "一覧から武器をクリックして開いてください。";
    return;
  }

  try {
    status.style.display = "";
    status.textContent = "データ取得中…";
    const ver = (await fetchText(LEANNY_LATEST)).trim();

    const fromSession = loadSessionStatLeanny(ver);
    const [statInk, leanny, weaponDescList] = await Promise.all([
      fromSession ? Promise.resolve(fromSession.statInk) : fetchJson(STATINK_WEAPONS),
      fromSession ? Promise.resolve(fromSession.leanny) : fetchJson(leannyWeaponMain(ver)),
      fetchJson("./data/weapon_descriptions.json"),
    ]);
    if (!fromSession) saveSessionStatLeanny(ver, statInk, leanny);

    const sw = statInk.find((w) => w.key === key);
    if (!sw) throw new Error(`武器が見つかりません: ${key}`);
    const id = gameIdFromStatInk(sw);
    const lw = leanny.find((w) => w.Type === "Versus" && w.Id === id);
    if (!lw) throw new Error(`Leanny 側の武器が見つかりません: ${key}`);

    const name = sw.name?.ja_JP ?? key;
    const category = sw.type?.name?.ja_JP ?? sw.type?.name?.en_US ?? "—";
    const sub = sw.sub?.name?.ja_JP ?? "—";
    const special = sw.special?.name?.ja_JP ?? "—";
    const sp = lw.SpecialPoint ?? null;
    const range = lw.Range ?? null;

    const stem = rowIdToWeaponStem(lw.__RowId);
    const param = await fetchJson(leannyWeaponParam(ver, stem));
    const kill = confirmedKillHits(param.GameParameters);

    document.title = `${name} | 武器解説`;
    // ヘッダは武器個別要素を出しすぎない
    const t = document.getElementById("weapon-title");
    const st = document.getElementById("weapon-subtitle");
    if (t) t.textContent = "武器解説";
    if (st) st.textContent = "基本情報";
    document.getElementById("weapon-hero-name").textContent = name;

    const weponDescEl = document.getElementById("wepon-description");
    const descObj = weaponDescList?.find((d) => d?.key === sw.key);
    if (weponDescEl) weponDescEl.textContent = descObj?.description ?? "—";

    renderWeaponGear(
      statInkMainImageStems(sw),
      statInkSubImageStems(sw),
      statInkSpecialImageStems(sw),
      name,
      sub,
      special,
    );

    renderKv("kv", [
      ["カテゴリ", category],
      ["必要SP", sp != null ? String(sp) : "—"],
      ["射程", range != null ? String(range) : "—"],
      ["確定キル", kill != null ? `${kill}ヒット` : "—"],
    ]);

    renderKv(
      "ui-params",
      (lw.UIParam ?? []).map((p) => {
        const label = {
          Range: "射程",
          Power: "攻撃",
          Explosion: "爆風",
          Blaze: "連射",
          Mobility: "機動",
          PaintSpeed: "塗り速",
          Weight: "重さ",
          Charge: "チャージ",
          Defence: "防御",
        }[p.Type] ?? p.Type;
        return [label, String(p.Value)];
      }),
    );

    renderTips(buildTips(name, category, sub, special, sp, range, kill, lw.UIParam));
    // 読み込みが完了したらステータス表示は消す
    status.textContent = "";
    status.style.display = "none";
  } catch (e) {
    console.error(e);
    const t = document.getElementById("weapon-title");
    const st = document.getElementById("weapon-subtitle");
    if (t) t.textContent = "武器解説";
    if (st) st.textContent = "読み込みに失敗しました";
    status.style.display = "";
    status.textContent = e.message;
    document.getElementById("tips").textContent = "—";
  }
}

boot();

