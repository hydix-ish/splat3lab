/** プレビュー確認用の最小静的サーバー（確認専用・サイト本体とは無関係） */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const ROOT = process.argv[2];
const PORT = Number(process.argv[3] || 8123);

const TYPES = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".png": "image/png",
	".webp": "image/webp",
	".woff2": "font/woff2",
};

createServer(async (req, res) => {
	try {
		const url = new URL(req.url, "http://localhost");
		let p = decodeURIComponent(url.pathname);
		if (p === "/") p = "/index.html";
		const file = normalize(join(ROOT, p));
		if (!file.startsWith(ROOT)) {
			res.writeHead(403).end("forbidden");
			return;
		}
		const body = await readFile(file);
		res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
		res.end(body);
	} catch {
		res.writeHead(404).end("not found");
	}
}).listen(PORT, () => console.log(`serving ${ROOT} on ${PORT}`));
