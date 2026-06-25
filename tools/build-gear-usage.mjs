/**
 * 武器ごとのギアパワー使用率スナップショット生成スクリプト
 *
 * stat.ink の「Average Gear Abilities」ページ（/entire/ability3）は CORS 非対応で
 * ブラウザから直接読めないため、ここで取得・整形して data/gear_usage.json に書き出す。
 * ギアパワーのマスタ（キー・日本語名）は CORS 対応の /api/v3/ability から取得する。
 *
 * 使い方:
 *   node tools/build-gear-usage.mjs [season] [xp]
 *     season … シーズン番号（省略時は最新シーズンを自動検出）
 *     xp     … 2 = XP2000以上 / 1 = XP2000未満（省略時 2）
 *   例: node tools/build-gear-usage.mjs 15 2
 *
 * 指標: 1試合あたりの平均ギアパワー数（メイン=1.0 / サブ=0.3 換算）。
 * ガチマッチ4ルール（エリア・ヤグラ・ホコ・アサリ）を参加者数で加重平均して1つにまとめる。
 */

const RULES = ["area", "yagura", "hoko", "asari"];
const ABILITY_API = "https://stat.ink/api/v3/ability";
const WEAPON_API = "https://stat.ink/api/v3/weapon?full=1";
// 武器の移動速度クラス（軽量=Fast / 標準=Mid / 重量=Slow）の取得元。
// イカ速・ヒト速の効果量は重量級で変わるため、sendou.ink の武器パラメータから拾う。
const SENDOU_WEAPON_PARAMS =
	"https://raw.githubusercontent.com/sendou-ink/sendou.ink/main/app/features/build-analyzer/data/weapon-params.ts";
const PAGE = (rule, xp, season) =>
	`https://stat.ink/entire/ability3?rule=${rule}&xp=${xp}&season=${season}`;

async function fetchText(url) {
	const res = await fetch(url, { headers: { "User-Agent": "splat3lab-build/1.0" } });
	if (!res.ok) throw new Error(`${url} → ${res.status}`);
	return res.text();
}

async function fetchJson(url) {
	const res = await fetch(url, { headers: { "User-Agent": "splat3lab-build/1.0" } });
	if (!res.ok) throw new Error(`${url} → ${res.status}`);
	return res.json();
}

/* HTMLタグを除去してテキストだけ取り出す */
function stripTags(s) {
	return s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
}

/* ページから最初の <table>…</table> を取り出して行配列にする */
function tableRows(html) {
	const table = html.match(/<table[\s\S]*?<\/table>/);
	if (!table) throw new Error("テーブルが見つかりません");
	return table[0].match(/<tr[\s\S]*?<\/tr>/g) ?? [];
}

/* ヘッダ行の img title 属性からギアパワーの並び順（英語名）を得る。先頭の Players は除く */
function abilityOrderFromHeader(rows) {
	const titles = [...rows[0].matchAll(/title="([^"]+)"/g)].map((m) => m[1]);
	return titles.filter((t) => t !== "Players");
}

/* ヘッダ行から { ギアパワーキー: アイコンURL } を得る（ファイル名がそのままキー） */
function iconUrlsFromHeader(rows) {
	const out = {};
	for (const tag of rows[0].match(/<img\b[^>]*>/g) ?? []) {
		const m = tag.match(/src="([^"]*\/([a-z_]+)\.png[^"]*)"/);
		if (m) out[m[2]] = new URL(m[1], "https://stat.ink").href;
	}
	return out;
}

/* ギアパワーアイコンを images/ability/ に保存する（未取得のものだけ） */
async function downloadIcons(iconUrls) {
	const { mkdirSync, existsSync, writeFileSync } = await import("node:fs");
	const dir = new URL("../images/ability/", import.meta.url);
	mkdirSync(dir, { recursive: true });
	let saved = 0;
	for (const [key, url] of Object.entries(iconUrls)) {
		const dest = new URL(`${key}.png`, dir);
		if (existsSync(dest)) continue;
		const res = await fetch(url, { headers: { "User-Agent": "splat3lab-build/1.0" } });
		if (!res.ok) {
			console.warn(`  アイコン取得失敗: ${key} (${res.status})`);
			continue;
		}
		writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
		saved += 1;
	}
	console.log(`ギアパワーアイコン: ${saved} 件を新規保存（images/ability/）`);
}

/* 1ルール分のページをパースして { stem: { players, values:{enName:number} } } を返す */
function parseRulePage(html) {
	const rows = tableRows(html);
	const order = abilityOrderFromHeader(rows);
	const out = {};
	for (const row of rows) {
		// 武器アイコンのパス（…/カテゴリ/stem.png）から武器キー（stem）を取り出す
		const wm = row.match(/src="[^"]*\/[A-Za-z]+\/([a-z0-9_]+)\.png/);
		if (!wm) continue;
		const stem = wm[1];
		const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) =>
			stripTags(m[1]),
		);
		const players = parseInt(cells[1]?.replace(/,/g, ""), 10);
		if (!Number.isFinite(players)) continue;
		// cells[2] 以降が order と同じ並びでギアパワーの平均値
		const values = {};
		order.forEach((name, i) => {
			const v = parseFloat(cells[2 + i]);
			values[name] = Number.isFinite(v) ? v : 0;
		});
		out[stem] = { players, values };
	}
	return { order, weapons: out };
}

/* stat.ink weapon の数値エイリアスの最小値をゲーム内ID（=Leanny/sendou のID）として得る */
function gameIdFromStatInk(w) {
	const nums = w.aliases?.filter((a) => /^\d+$/.test(String(a))).map(Number);
	return nums?.length ? Math.min(...nums) : null;
}

/* sendou.ink の weapon-params から { 基本ID: "Fast"|"Mid"|"Slow" } を作る（未指定は標準=Mid） */
async function fetchSpeedTypes() {
	const ts = await fetchText(SENDOU_WEAPON_PARAMS);
	const i = ts.indexOf("baseWeaponStats");
	const start = ts.indexOf("{", i);
	// baseWeaponStats {...} を括弧対応で切り出す
	let depth = 0;
	let end = start;
	for (let j = start; j < ts.length; j++) {
		if (ts[j] === "{") depth++;
		else if (ts[j] === "}" && --depth === 0) {
			end = j;
			break;
		}
	}
	const block = ts.slice(start + 1, end);
	const out = new Map();
	// "ID": { … WeaponSpeedType: "Fast" … } を ID ごとに括弧対応で拾う
	const re = /"(\d+)":\s*\{/g;
	let m;
	while ((m = re.exec(block))) {
		const id = Number(m[1]);
		let d = 0;
		let be = m.index + m[0].length - 1;
		for (let j = be; j < block.length; j++) {
			if (block[j] === "{") d++;
			else if (block[j] === "}" && --d === 0) {
				be = j;
				break;
			}
		}
		const body = block.slice(m.index, be + 1);
		const st = body.match(/WeaponSpeedType:\s*"(Fast|Mid|Slow)"/);
		out.set(id, st ? st[1] : "Mid");
	}
	return out;
}

/* 最新シーズン番号を検出（season= リンクの最大値） */
async function detectLatestSeason(xp) {
	const html = await fetchText(PAGE("area", xp, 1));
	const nums = [...html.matchAll(/season=(\d+)/g)].map((m) => Number(m[1]));
	if (!nums.length) throw new Error("シーズン番号を検出できませんでした");
	return Math.max(...nums);
}

async function main() {
	const xp = process.argv[3] ? String(process.argv[3]) : "2";
	const season = process.argv[2]
		? Number(process.argv[2])
		: await detectLatestSeason(xp);

	console.log(`シーズン ${season} / xp=${xp} を取得します…`);

	// ギアパワーのマスタ（英語名 → キー・日本語名）
	const abilityList = await fetchJson(ABILITY_API);
	const enToMeta = new Map(
		abilityList.map((a) => [a.name.en_US, { key: a.key, name: a.name.ja_JP }]),
	);

	// 4ルールを取得
	let order = null;
	let iconUrls = null;
	const perRule = [];
	for (const rule of RULES) {
		const html = await fetchText(PAGE(rule, xp, season));
		const parsed = parseRulePage(html);
		order = order ?? parsed.order;
		iconUrls = iconUrls ?? iconUrlsFromHeader(tableRows(html));
		perRule.push(parsed.weapons);
		const n = Object.keys(parsed.weapons).length;
		console.log(`  ${rule}: ${n} 武器`);
	}

	// ギアパワーアイコンをローカルに保存（未取得のものだけ）
	await downloadIcons(iconUrls);

	// 武器の移動速度クラス（イカ速・ヒト速の効果量計算に使う）
	// stat.ink key → ゲーム内ID → 基本ID（下1桁を落とす）→ speedType
	const weaponList = await fetchJson(WEAPON_API);
	const keyToGameId = new Map();
	for (const w of weaponList) {
		const id = gameIdFromStatInk(w);
		if (w.key && id != null) keyToGameId.set(w.key, id);
	}
	const speedTypes = await fetchSpeedTypes();
	const speedTypeForKey = (key) => {
		const id = keyToGameId.get(key);
		if (id == null) return "Mid";
		const baseId = id - (id % 10);
		return speedTypes.get(baseId) ?? speedTypes.get(id) ?? "Mid";
	};

	// ギアパワー並び（キー・日本語名）
	const abilities = order.map((en) => {
		const meta = enToMeta.get(en);
		if (!meta) throw new Error(`未知のギアパワー: ${en}`);
		return { key: meta.key, name: meta.name };
	});

	// 英語名キーの平均値を { ギアパワーキー: 平均値（小数2桁） } に変換する
	const toKeyedValues = (enValues) => {
		const values = {};
		for (const en of order) {
			const meta = enToMeta.get(en);
			values[meta.key] = Math.round((enValues[en] ?? 0) * 100) / 100;
		}
		return values;
	};

	// 武器ごとに「ルール別」と「4ルール合算（参加者数で加重平均）」を作る
	const weaponStems = new Set();
	perRule.forEach((w) => Object.keys(w).forEach((k) => weaponStems.add(k)));

	const weapons = {};
	let totalPlayers = 0;
	for (const stem of weaponStems) {
		const byRule = {};
		let players = 0;
		const acc = Object.fromEntries(order.map((en) => [en, 0]));
		RULES.forEach((rule, ri) => {
			const rec = perRule[ri][stem];
			if (!rec) return;
			// ルール別
			byRule[rule] = { players: rec.players, values: toKeyedValues(rec.values) };
			// 合算用に加重
			players += rec.players;
			for (const en of order) acc[en] += (rec.values[en] ?? 0) * rec.players;
		});
		if (!players) continue;
		totalPlayers += players;
		const accAvg = Object.fromEntries(order.map((en) => [en, acc[en] / players]));
		weapons[stem] = {
			speedType: speedTypeForKey(stem),
			all: { players, values: toKeyedValues(accAvg) },
			...byRule,
		};
	}

	const today = new Date().toISOString().slice(0, 10);
	const result = {
		meta: {
			source: "https://stat.ink/entire/ability3",
			season,
			xp: xp === "2" ? "2000+" : "0-1999",
			rules: RULES,
			ruleNames: { all: "合算", area: "エリア", yagura: "ヤグラ", hoko: "ホコ", asari: "アサリ" },
			metric: "1試合あたりの平均ギアパワー数（メイン=1.0 / サブ=0.3 換算）",
			generatedAt: today,
			totalPlayers,
		},
		abilities,
		weapons,
	};

	const outPath = new URL("../data/gear_usage.json", import.meta.url);
	const { writeFileSync } = await import("node:fs");
	writeFileSync(outPath, JSON.stringify(result, null, "\t") + "\n");
	console.log(
		`data/gear_usage.json を書き出しました（武器 ${Object.keys(weapons).length} / 延べ参加者 ${totalPlayers}）`,
	);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
