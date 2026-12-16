// ทดสอบทั้งระบบบนเครื่อง: wrangler dev (D1 จำลอง) + Google Drive จำลอง ข้อมูลทั้งหมดเป็นข้อมูลสมมติ
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, createVerify } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const state = join(root, ".wrangler", "test-state");
const PORT = 8791, PORT2 = 8792, DRIVE_PORT = 8793;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = "mock-password-for-tests";
const AUDIO = { "mock-file-1": randomBytes(50_000), "mock-file-2": randomBytes(20_000) };
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const drive = { tokenCalls: 0, fileCalls: 0, badAuth: 0 };
let driveServer, worker;

function startDrive() {
  driveServer = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method === "POST" && url.pathname === "/token") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const jwt = new URLSearchParams(body).get("assertion") || "";
        const [h, p, s] = jwt.split(".");
        const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s || "", "base64url"));
        const claim = ok ? JSON.parse(Buffer.from(p, "base64url")) : {};
        if (!ok || claim.scope !== "https://www.googleapis.com/auth/drive.readonly") { res.writeHead(400).end("{}"); return; }
        drive.tokenCalls++;
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ access_token: "mock-access", expires_in: 3600 }));
      });
      return;
    }
    const m = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (m && url.searchParams.get("alt") === "media") {
      if (req.headers.authorization !== "Bearer mock-access") { drive.badAuth++; res.writeHead(401).end(); return; }
      const buf = AUDIO[m[1]];
      if (!buf) { res.writeHead(404).end(); return; }
      drive.fileCalls++;
      const r = (req.headers.range || "").match(/^bytes=(\d+)-(\d*)$/);
      if (r) {
        const a = +r[1], b = r[2] ? Math.min(+r[2], buf.length - 1) : buf.length - 1;
        res.writeHead(206, { "Content-Type": "audio/mpeg", "Content-Range": `bytes ${a}-${b}/${buf.length}`, "Content-Length": b - a + 1 }).end(buf.subarray(a, b + 1));
      } else res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": buf.length }).end(buf);
      return;
    }
    // ลิงก์ดาวน์โหลดสาธารณะ (ไฟล์ที่แชร์แบบ "ทุกคนที่มีลิงก์") ไม่ต้องมีสิทธิ์
    if (url.pathname === "/download") {
      const id = url.searchParams.get("id");
      if (id === "html-page") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<html>sign in</html>"); return; }
      const buf = AUDIO[id];
      if (!buf) { res.writeHead(404).end(); return; }
      drive.publicCalls = (drive.publicCalls || 0) + 1;
      const r = (req.headers.range || "").match(/^bytes=(\d+)-(\d*)$/);
      if (r) {
        const a = +r[1], b = r[2] ? Math.min(+r[2], buf.length - 1) : buf.length - 1;
        res.writeHead(206, { "Content-Type": "application/octet-stream", "Content-Range": `bytes ${a}-${b}/${buf.length}`, "Content-Length": b - a + 1 }).end(buf.subarray(a, b + 1));
      } else res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": buf.length }).end(buf);
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((r) => driveServer.listen(DRIVE_PORT, "127.0.0.1", r));
}

function wrangler(args) {
  return execFileSync("npx", ["wrangler", ...args], { cwd: root, stdio: "pipe", env: { ...process.env, CI: "1" } }).toString();
}

async function startWorker(port, vars) {
  const file = join(root, ".wrangler", `test-${port}.vars`);
  writeFileSync(file, Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join("\n") + "\n");
  const proc = spawn("npx", ["wrangler", "dev", "--port", String(port), "--persist-to", state, "--env-file", file, "--show-interactive-dev-session=false"], {
    cwd: root, env: { ...process.env, CI: "1" }, stdio: "pipe", detached: true,
  });
  let log = "";
  proc.stdout.on("data", (d) => (log += d));
  proc.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://localhost:${port}/robots.txt`); if (r.ok) return proc; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  try { process.kill(-proc.pid); } catch {}
  throw new Error("wrangler dev did not start:\n" + log);
}

function stop(proc) { if (proc) try { process.kill(-proc.pid); } catch {} }

// ผู้ใช้จำลองที่เก็บคุกกี้เอง
function client(base = BASE) {
  let cookie = "";
  const call = async (path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };
  return { call, json: async (p, b) => { const r = await call(p, b); return { status: r.status, body: await r.json() }; } };
}

const tokenOf = (link) => link.split("/r/")[1];
const admin = client();
let r1, r2, link1, link2, seg;

before(async () => {
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  await startDrive();
  wrangler(["d1", "migrations", "apply", "willpower-review", "--local", "--persist-to", state]);
  const seed = [
    "INSERT INTO episodes (no, title, drive_file_id, duration_ms) VALUES (1, 'ตอนสมมติที่หนึ่ง', 'mock-file-1', 9000), (2, 'ตอนสมมติที่สอง', 'mock-file-2', 6000), (3, 'ตอนสมมติที่สาม', '', 3000), (4, 'ตอนสมมติที่สี่', 'html-page', 3000);",
    ...[1, 2, 3].flatMap((no) => [1, 2, 3].map((i) =>
      `INSERT INTO segments (episode_no, idx, start_ms, end_ms, text) VALUES (${no}, ${i}, ${(i - 1) * 3000}, ${i * 3000}, 'ข้อความสมมติ ตอน ${no} บรรทัด ${i}');`)),
  ].join("\n");
  const seedFile = join(root, ".wrangler", "test-seed.sql");
  writeFileSync(seedFile, seed);
  wrangler(["d1", "execute", "willpower-review", "--local", "--persist-to", state, "--file", seedFile]);
  worker = await startWorker(PORT, {
    REVIEW_PASSWORD: PASSWORD,
    DEV_ADMIN_BYPASS_EMAIL: "dev@localhost",
    DRIVE_API_BASE: `http://127.0.0.1:${DRIVE_PORT}`,
    GOOGLE_SA_JSON: JSON.stringify({
      client_email: "mock@mock.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      token_uri: `http://127.0.0.1:${DRIVE_PORT}/token`,
    }),
  });
});

after(() => { stop(worker); driveServer && driveServer.close(); });

test("หน้าเว็บ: หัวกันค้นหา และไม่เปิดเผยอะไรก่อนล็อกอิน", async () => {
  const page = await fetch(`${BASE}/r/${"x".repeat(43)}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("x-robots-tag"), /noindex/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  const html = await page.text();
  assert.match(html, /reviewer\.js/);
  assert.match(html, /rel="manifest" href="\?manifest=1"/);
  // ติดตั้งลงหน้าจอ: manifest ชี้กลับมาที่ลิงก์เดียวกัน และไอคอนเปิดได้
  const tok = "x".repeat(43);
  const mf = await fetch(`${BASE}/r/${tok}?manifest=1`);
  assert.equal(mf.status, 200);
  assert.match(mf.headers.get("content-type"), /manifest\+json/);
  const m = await mf.json();
  assert.deepEqual([m.start_url, m.scope, m.display], [`/r/${tok}`, "/", "standalone"]);
  for (const ic of m.icons) {
    const r = await fetch(BASE + ic.src);
    assert.equal(r.status, 200, ic.src);
    assert.equal(r.headers.get("content-type"), "image/png");
    const b = Buffer.from(await r.arrayBuffer());
    assert.equal(b.readUInt32BE(16), parseInt(ic.sizes, 10), "ขนาดไอคอนตรงกับที่ประกาศ");
  }
  assert.equal((await fetch(`${BASE}/icon-180.png`)).status, 200);
  assert.equal((await fetch(`${BASE}/icon-999.png`)).status, 404);
  assert.equal((await fetch(`${BASE}/robots.txt`).then((r) => r.text())).includes("Disallow: /"), true);
  const home = await fetch(`${BASE}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("x-robots-tag"), /noindex/);
  assert.match(await home.text(), /อนุโมทนา[\s\S]*วิธีใช้งาน/);
  assert.equal((await fetch(`${BASE}/home.js`)).status, 200);
  assert.equal((await fetch(`${BASE}/home.html`)).status, 404);
  assert.equal((await fetch(`${BASE}/nothing`)).status, 404);
  assert.equal((await fetch(`${BASE}/reviewer.html`)).status, 404);
  for (const p of ["/api/me", "/api/episode/1", "/api/audio/1"]) assert.equal((await fetch(BASE + p)).status, 401, p);
});

test("ทีมสร้างผู้ตรวจและมอบตอน", async () => {
  let r = await admin.json("/api/admin/reviewers", { code: "R1" });
  assert.equal(r.status, 200); link1 = r.body.link;
  assert.match(link1, /\/r\/[A-Za-z0-9_-]{43}$/);
  r = await admin.json("/api/admin/reviewers", { code: "R2" }); link2 = r.body.link;
  assert.equal((await admin.json("/api/admin/reviewers", { code: "R1" })).status, 409);
  assert.equal((await admin.json("/api/admin/reviewers", { code: "สมชาย ใจดี" })).status, 400, "ไม่รับชื่อจริง");
  const ov = (await admin.json("/api/admin/overview")).body;
  const [a, b] = ov.reviewers;
  r = await admin.json("/api/admin/assign", { reviewer_id: a.id, episodes: [1, 2, 999] });
  assert.deepEqual([r.body.assigned, r.body.unknown], [2, [999]]);
  await admin.json("/api/admin/assign", { reviewer_id: b.id, episodes: [2] });
  r1 = { id: a.id, c: client() }; r2 = { id: b.id, c: client() };
});

test("ล็อกอิน: ลิงก์ผิด/รหัสผิดได้คำตอบเดียวกัน และรหัสถูกได้คุกกี้ HttpOnly", async () => {
  const bad1 = await client().json("/api/login", { token: "y".repeat(43), password: PASSWORD });
  const bad2 = await client().json("/api/login", { token: tokenOf(link1), password: "wrong" });
  assert.equal(bad1.status, 401); assert.equal(bad2.status, 401);
  assert.deepEqual(bad1.body, bad2.body);
  const res = await r1.c.call("/api/login", { token: tokenOf(link1), password: PASSWORD });
  assert.equal(res.status, 200);
  const set = res.headers.get("set-cookie");
  assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Lax/);
  const me = (await r1.c.json("/api/me")).body;
  assert.equal(me.code, "R1");
  assert.deepEqual(me.episodes.map((e) => [e.no, e.status]), [[1, "assigned"], [2, "assigned"]]);
  assert.ok(me.episodes.every((e) => Number.isInteger(e.segments)), "มีจำนวนบรรทัดของแต่ละตอน");
  assert.ok(me.episodes[0].segments > 0);
  assert.ok(me.episodes.every((e) => e.text_source === "asr" || e.text_source === "old"));
});

test("ใส่รหัสผิดเกินกำหนดถูกพักลิงก์ แม้ใส่ถูกทีหลัง", async () => {
  const c = client();
  for (let i = 0; i < 5; i++) assert.equal((await c.json("/api/login", { token: tokenOf(link2), password: "nope" + i })).status, 401);
  assert.equal((await c.json("/api/login", { token: tokenOf(link2), password: PASSWORD })).status, 429);
  // เคลียร์การนับเพื่อให้ทดสอบต่อได้ (เทียบเท่ารอ 15 นาที)
  stop(worker);
  await new Promise((r) => setTimeout(r, 1500));
  const sql = join(root, ".wrangler", "test-clear.sql");
  writeFileSync(sql, "DELETE FROM login_fails;");
  wrangler(["d1", "execute", "willpower-review", "--local", "--persist-to", state, "--file", sql]);
  worker = await startWorker(PORT, {
    REVIEW_PASSWORD: PASSWORD, DEV_ADMIN_BYPASS_EMAIL: "dev@localhost", DRIVE_API_BASE: `http://127.0.0.1:${DRIVE_PORT}`,
    GOOGLE_SA_JSON: JSON.stringify({ client_email: "mock@mock.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: `http://127.0.0.1:${DRIVE_PORT}/token` }),
  });
  assert.equal((await r2.c.json("/api/login", { token: tokenOf(link2), password: PASSWORD })).status, 200);
  assert.equal((await r1.c.json("/api/me")).status, 200, "คุกกี้เดิมยังใช้ได้หลังระบบเริ่มใหม่");
});

test("ผู้ตรวจเห็นเฉพาะตอนที่ได้รับ", async () => {
  const ep = await r1.c.json("/api/episode/1");
  assert.equal(ep.status, 200);
  assert.equal(ep.body.segments.length, 3);
  seg = ep.body.segments;
  assert.equal((await r1.c.json("/api/episode/3")).status, 404);
  assert.equal((await r2.c.json("/api/episode/1")).status, 404);
  assert.equal((await r2.c.call("/api/audio/1")).status, 404);
  assert.equal((await r1.c.json("/api/admin/overview")).status === 200, true, "localhost bypass (เฉพาะทดสอบ)");
});

test("เสียง: สตรีมจาก Drive ผ่าน Worker รองรับ Range และไม่ให้แคช", async () => {
  drive.tokenCalls = 0;
  const full = await r1.c.call("/api/audio/1");
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "audio/mpeg");
  assert.equal(full.headers.get("cache-control"), "private, no-store");
  assert.equal(full.headers.get("content-disposition"), "inline");
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), AUDIO["mock-file-1"]);
  const part = await r1.c.call("/api/audio/1", null, { Range: "bytes=1000-1999" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 1000-1999/50000");
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), AUDIO["mock-file-1"].subarray(1000, 2000));
  const tail = await r1.c.call("/api/audio/1", null, { Range: "bytes=49000-" });
  assert.equal((await tail.arrayBuffer()).byteLength, 1000);
  assert.equal(drive.tokenCalls, 1, "ขอ token ครั้งเดียวแล้วใช้ซ้ำ");
  assert.equal(drive.badAuth, 0);
});

test("แตะบรรทัดไม่ตรง หมายเหตุ ตำแหน่งที่ฟัง และฟังจบ", async () => {
  assert.equal((await r1.c.json("/api/mark", { segment_id: seg[1].id, on: true })).status, 200);
  assert.equal((await r1.c.json("/api/mark", { segment_id: seg[1].id, on: true, note: "หมายเหตุสมมติ" })).status, 200);
  assert.equal((await r1.c.json("/api/mark", { segment_id: seg[2].id, on: true })).status, 200);
  assert.equal((await r1.c.json("/api/mark", { segment_id: seg[2].id, on: false })).status, 200);
  assert.equal((await r2.c.json("/api/mark", { segment_id: seg[0].id, on: true })).status, 404, "ตอนของคนอื่น");
  assert.equal((await r1.c.json("/api/mark", { segment_id: 99999, on: true })).status, 404);
  assert.equal((await r1.c.json("/api/progress", { episode_no: 1, position_ms: 4321.9 })).status, 200);
  let ep = (await r1.c.json("/api/episode/1")).body;
  assert.equal(ep.status, "listening"); assert.equal(ep.position_ms, 4321);
  assert.deepEqual(ep.segments.map((s) => [s.marked, s.note]), [[0, ""], [1, "หมายเหตุสมมติ"], [0, ""]]);
  // แตะซ้ำโดยไม่ส่งหมายเหตุ ต้องไม่ลบหมายเหตุเดิม
  await r1.c.json("/api/mark", { segment_id: seg[1].id, on: true });
  assert.equal((await r1.c.json("/api/episode/1")).body.segments[1].note, "หมายเหตุสมมติ");
  assert.equal((await r1.c.json("/api/done", { episode_no: 1 })).status, 200);
  const me = (await r1.c.json("/api/me")).body.episodes[0];
  assert.deepEqual([me.status, me.marks], ["listened", 1]);
  assert.equal((await r1.c.json("/api/done", { episode_no: 3 })).status, 404);
});

test("ทีมเห็นผลตรวจ แก้ข้อความ (เก็บของเดิม) ส่งออก SRT และปิดการตรวจ", async () => {
  let ep = (await admin.json("/api/admin/episode/1")).body;
  assert.deepEqual(ep.marks, [{ segment_id: seg[1].id, code: "R1", note: "หมายเหตุสมมติ" }]);
  assert.equal((await admin.json("/api/admin/edit", { segment_id: seg[1].id, new_text: "  ข้อความสมมติที่แก้แล้ว " })).status, 200);
  assert.equal((await admin.json("/api/admin/edit", { segment_id: seg[1].id, new_text: "   " })).status, 400);
  ep = (await admin.json("/api/admin/episode/1")).body;
  assert.equal(ep.segments[1].t, "ข้อความสมมติที่แก้แล้ว");
  assert.equal(ep.segments[1].original, "ข้อความสมมติ ตอน 1 บรรทัด 2");
  assert.equal((await r1.c.json("/api/episode/1")).body.segments[1].t, "ข้อความสมมติที่แก้แล้ว");
  const srt = await (await admin.call("/api/admin/export/1")).text();
  assert.equal(srt, "1\n00:00:00,000 --> 00:00:03,000\nข้อความสมมติ ตอน 1 บรรทัด 1\n\n2\n00:00:03,000 --> 00:00:06,000\nข้อความสมมติที่แก้แล้ว\n\n3\n00:00:06,000 --> 00:00:09,000\nข้อความสมมติ ตอน 1 บรรทัด 3\n");
  assert.equal((await admin.call("/api/admin/audio/1", null, { Range: "bytes=0-9" })).status, 206);
  assert.equal((await admin.call("/api/admin/audio/3")).status, 404, "ตอนที่ยังไม่มีไฟล์เสียง");
  assert.equal((await admin.json("/api/admin/status", { reviewer_id: r1.id, episode_no: 1, status: "fixed" })).body.changed, 1);
  assert.equal((await admin.json("/api/admin/status", { reviewer_id: r1.id, episode_no: 1, status: "bogus" })).status, 400);
  assert.equal((await r1.c.json("/api/mark", { segment_id: seg[0].id, on: true })).status, 409, "ปิดการตรวจแล้ว");
  // ถอนได้เฉพาะตอนที่ยังไม่เริ่ม
  assert.equal((await admin.json("/api/admin/unassign", { reviewer_id: r1.id, episode_no: 1 })).body.removed, 0);
  assert.equal((await admin.json("/api/admin/unassign", { reviewer_id: r1.id, episode_no: 2 })).body.removed, 1);
});

test("ทีมนำเข้าบทถอดจากหลังบ้าน: ไม่เขียนทับ และแทนที่ได้เฉพาะตอนที่ยังไม่มีผลตรวจ", async () => {
  const mk = (n, tag) => Array.from({ length: n }, (_, i) => ({ s: i * 2000, e: i * 2000 + 1500, t: `บรรทัดสมมติ${tag} ${i + 1}` }));
  let r = await admin.json("/api/admin/import", { episode_no: 5, segments: mk(120, "ก") });
  assert.deepEqual([r.status, r.body.inserted, r.body.existing_before], [200, 120, 0]);
  let ep = (await admin.json("/api/admin/episode/5")).body;
  assert.equal(ep.segments.length, 120);
  assert.deepEqual([ep.segments[119].idx, ep.segments[119].s, ep.segments[119].t, ep.duration_ms], [120, 238000, "บรรทัดสมมติก 120", 239500]);
  r = await admin.json("/api/admin/import", { episode_no: 5, segments: mk(120, "ข") });
  assert.deepEqual([r.body.inserted, r.body.existing_before], [0, 120], "นำเข้าซ้ำไม่เขียนทับ");
  assert.equal((await admin.json("/api/admin/episode/5")).body.segments[0].t, "บรรทัดสมมติก 1");
  r = await admin.json("/api/admin/import", { episode_no: 5, segments: mk(60, "ค"), replace: true });
  assert.deepEqual([r.body.inserted, r.body.replaced], [60, true]);
  ep = (await admin.json("/api/admin/episode/5")).body;
  assert.deepEqual([ep.segments.length, ep.segments[0].t], [60, "บรรทัดสมมติค 1"]);
  // ตอน 1 มีผลตรวจและการแก้แล้ว
  assert.equal((await admin.json("/api/admin/import", { episode_no: 1, segments: mk(3, "ง"), replace: true })).status, 409);
  assert.equal((await admin.json("/api/admin/episode/1")).body.segments[1].t, "ข้อความสมมติที่แก้แล้ว");
  assert.equal((await admin.json("/api/admin/import", { episode_no: 7, segments: mk(2, "จ"), source: "old" })).status, 200);
  const ov = (await admin.json("/api/admin/overview")).body.episodes;
  assert.equal(ov.find((e) => e.no === 7).text_source, "old");
  assert.equal(ov.find((e) => e.no === 1).text_source, "asr");
  for (const bad of [{ episode_no: 0, segments: mk(1, "") }, { episode_no: 6, segments: [] }, { episode_no: 6, segments: [{ s: 5, e: 1, t: "x" }] }, { episode_no: 6, segments: [{ s: 0, e: 1, t: "  " }] }]) {
    assert.equal((await admin.json("/api/admin/import", bad)).status, 400);
  }
});

test("เปลี่ยนรหัสผู้ตรวจ: ลิงก์และงานเดิมคงอยู่", async () => {
  const before = (await admin.json("/api/admin/overview")).body.reviewers.find((x) => x.id === r1.id);
  assert.equal((await admin.json(`/api/admin/reviewers/${r1.id}/rename`, { code: "X9" })).status, 200);
  const after = (await admin.json("/api/admin/overview")).body.reviewers.find((x) => x.id === r1.id);
  assert.equal(after.code, "X9");
  assert.equal(after.assigned, before.assigned);
  assert.equal((await r1.c.json("/api/me")).status, 200, "ผู้ตรวจยังใช้งานได้");
  assert.equal((await admin.json(`/api/admin/reviewers/${r1.id}/rename`, { code: "ชื่อจริง" })).status, 400);
  assert.equal((await admin.json(`/api/admin/reviewers/${r1.id}/rename`, { code: before.code })).status, 200);
  const other = (await admin.json("/api/admin/overview")).body.reviewers.find((x) => x.id !== r1.id);
  assert.equal((await admin.json(`/api/admin/reviewers/${r1.id}/rename`, { code: other.code })).status, 409);
  assert.equal((await admin.json("/api/admin/reviewers/99999/rename", { code: "Z1" })).status, 404);
});

test("ปิดลิงก์ และออกลิงก์ใหม่", async () => {
  assert.equal((await admin.json(`/api/admin/reviewers/${r1.id}/revoke`, {})).status, 200);
  assert.equal((await r1.c.json("/api/me")).status, 401);
  assert.equal((await client().json("/api/login", { token: tokenOf(link1), password: PASSWORD })).status, 401);
  await admin.json(`/api/admin/reviewers/${r1.id}/restore`, {});
  const fresh = (await admin.json(`/api/admin/reviewers/${r1.id}/rotate`, {})).body.link;
  assert.notEqual(fresh, link1);
  assert.equal((await client().json("/api/login", { token: tokenOf(link1), password: PASSWORD })).status, 401, "ลิงก์เก่าใช้ไม่ได้");
  assert.equal((await client().json("/api/login", { token: tokenOf(fresh), password: PASSWORD })).status, 200);
  assert.equal((await r2.c.json("/api/logout", {})).status, 200);
  assert.equal((await r2.c.json("/api/me")).status, 401);
});

test("ยังไม่ตั้งค่าลับ = ปิดไว้ก่อน (เข้าไม่ได้ทั้งผู้ตรวจและหลังบ้าน)", async () => {
  const fresh = (await admin.json(`/api/admin/reviewers/${r2.id}/rotate`, {})).body.link;
  stop(worker); worker = null;
  await new Promise((r) => setTimeout(r, 1500));
  const w2 = await startWorker(PORT2, { SESSION_DAYS: "30" });
  try {
    const base = `http://localhost:${PORT2}`;
    const c = client(base);
    assert.equal((await c.json("/api/login", { token: tokenOf(fresh), password: "" })).status, 400);
    assert.equal((await c.json("/api/login", { token: tokenOf(fresh), password: "undefined" })).status, 401);
    assert.equal((await fetch(`${base}/admin`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/overview`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/export/1`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/overview`, { headers: { "Cf-Access-Jwt-Assertion": "a.b.c" } })).status, 403);
  } finally { stop(w2); }
  await new Promise((r) => setTimeout(r, 1500));

  // ตั้งค่าแบบง่าย: รหัสผ่านหลังบ้าน + ไฟล์เสียงแชร์แบบ "ทุกคนที่มีลิงก์" (ไม่มี service account ไม่มี Access)
  const PORT3 = 8794, base = `http://localhost:${PORT3}`, ADMIN_PW = "mock-admin-password-for-tests";
  const w3 = await startWorker(PORT3, { REVIEW_PASSWORD: PASSWORD, ADMIN_PASSWORD: ADMIN_PW, DRIVE_PUBLIC_BASE: `http://127.0.0.1:${DRIVE_PORT}` });
  try {
    const a = client(base);
    assert.equal((await fetch(`${base}/admin`)).status, 200, "หน้าใส่รหัส (ไม่มีข้อมูล)");
    const gate = await a.json("/api/admin/overview");
    assert.deepEqual([gate.status, gate.body.error], [401, "admin_login"]);
    assert.equal((await a.json("/api/admin/login", { password: "wrong" })).status, 401);
    assert.equal((await a.json("/api/admin/login", { password: PASSWORD })).status, 401, "รหัสผู้ตรวจใช้เข้าหลังบ้านไม่ได้");
    assert.equal((await a.json("/api/admin/overview")).status, 401);
    const ok = await a.call("/api/admin/login", { password: ADMIN_PW });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
    const ov = await a.json("/api/admin/overview");
    assert.deepEqual([ov.status, ov.body.who], [200, "admin"]);
    // คุกกี้ปลอม/หมดอายุ
    const forged = (v) => fetch(`${base}/api/admin/overview`, { headers: { Cookie: `wr_a=${v}` } }).then((r) => r.status);
    assert.equal(await forged(`${Date.now() + 1e9}.AAAA`), 401);
    assert.equal(await forged(`${Date.now() - 1000}.AAAA`), 401);
    assert.equal(await forged("garbage"), 401);
    // เสียงผ่านลิงก์สาธารณะ
    await a.json("/api/admin/assign", { reviewer_id: r2.id, episodes: [4] });
    const c = client(base);
    assert.equal((await c.json("/api/login", { token: tokenOf(fresh), password: PASSWORD })).status, 200);
    const full = await c.call("/api/audio/2");
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), AUDIO["mock-file-2"]);
    const part = await c.call("/api/audio/2", null, { Range: "bytes=500-599" });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), "bytes 500-599/20000");
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), AUDIO["mock-file-2"].subarray(500, 600));
    assert.equal((await c.call("/api/audio/4")).status, 502, "Drive ตอบเป็นหน้าเว็บ ต้องไม่ส่งต่อเป็นเสียง");
    // ใส่รหัสหลังบ้านผิดเกินกำหนด
    for (let i = 0; i < 3; i++) await client(base).json("/api/admin/login", { password: "x" + i });
    assert.equal((await client(base).json("/api/admin/login", { password: ADMIN_PW })).status, 429);
    assert.equal((await a.json("/api/admin/logout", {})).status, 200);
    assert.equal((await a.json("/api/admin/overview")).status, 401);
  } finally { stop(w3); }
});
