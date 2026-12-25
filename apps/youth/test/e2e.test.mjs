// ทดสอบทั้งระบบบนเครื่อง: wrangler dev (D1 จำลอง) + Google Drive จำลอง ข้อมูลทั้งหมดเป็นข้อมูลสมมติ
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const state = join(root, ".wrangler", "test-state");
const PORT = 8795, DRIVE_PORT = 8796, BASE = `http://localhost:${PORT}`;
const PASS = "mock-reviewer-pass", ADMIN = "mock-admin-pass";
const SOUND = Buffer.alloc(5000, 7);
let drive, worker, admin;

const FILE = {
  format: "youth-clips/1",
  topics: [{ no: 1, title: "หัวข้อสมมติหนึ่ง" }, { no: 2, title: "หัวข้อสมมติสอง" }],
  clips: [
    { key: "S001@10", topic: 1, star: 1, open: 1, episode_no: 1, start_ms: 10000, end_ms: 60000, source_title: "ตอนสมมติ", gist: "ย่อ", caution: "ระวังสมมติ", transcript: "ข้อความสมมติ" },
    { key: "tdd:x@5", topic: 2, star: 1, open: 1, youtube_id: "AAAAAAAAAAA", start_ms: 5000, end_ms: 65000, source_title: "คลิปสมมติ", transcript: "ข้อความสมมติ" },
    { key: "S002@0", topic: 2, star: 0, open: 0, episode_no: 2, start_ms: 0, end_ms: 9000, source_title: "ยังไม่เปิด", transcript: "ข้อความสมมติ" },
  ],
};
const ANSWER = { text_ok: "yes", topic_ok: "yes", age: "both", risk: "no", verdict: "use", note: "" };

function client() {
  let cookie = "";
  return async (path, body, headers = {}) => {
    const res = await fetch(BASE + path, {
      method: body ? "POST" : "GET", redirect: "manual",
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };
}
async function reviewer(code) {
  const { link } = await (await admin("/api/admin/reviewers", { code })).json();
  const c = client();
  assert.equal((await c("/api/login", { token: link.split("/r/")[1], password: PASS })).status, 200);
  return c;
}
const overview = async () => (await admin("/api/admin/overview")).json();

before(async () => {
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  const w = (args) => execFileSync("npx", ["wrangler", ...args, "--local", "--persist-to", state], { cwd: root, stdio: "pipe", env: { ...process.env, CI: "1" } });
  w(["d1", "migrations", "apply", "willpower-youth"]);
  w(["d1", "execute", "willpower-review", "--command", "CREATE TABLE episodes (no INTEGER PRIMARY KEY, drive_file_id TEXT); INSERT INTO episodes VALUES (1,'mock-1')"]);
  drive = http.createServer((req, res) => {
    if (new URL(req.url, "http://x").searchParams.get("id") !== "mock-1") return res.writeHead(404).end();
    const r = (req.headers.range || "").match(/^bytes=(\d+)-(\d+)$/);
    if (!r) return res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": SOUND.length }).end(SOUND);
    res.writeHead(206, { "Content-Type": "audio/mpeg", "Content-Range": `bytes ${r[1]}-${r[2]}/${SOUND.length}`, "Content-Length": r[2] - r[1] + 1 }).end(SOUND.subarray(+r[1], +r[2] + 1));
  });
  await new Promise((r) => drive.listen(DRIVE_PORT, "127.0.0.1", r));
  const vars = join(root, ".wrangler", "test.vars");
  writeFileSync(vars, `REVIEW_PASSWORD='${PASS}'\nADMIN_PASSWORD='${ADMIN}'\nDRIVE_PUBLIC_BASE='http://127.0.0.1:${DRIVE_PORT}'\n`);
  worker = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", state, "--env-file", vars, "--show-interactive-dev-session=false"], { cwd: root, env: { ...process.env, CI: "1" }, stdio: "pipe", detached: true });
  let log = "", up = false;
  worker.stdout.on("data", (d) => (log += d));
  worker.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 80 && !up; i++) {
    try { up = (await fetch(BASE + "/robots.txt")).ok; } catch { /* ยังไม่พร้อม */ }
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) throw new Error("wrangler dev did not start:\n" + log);
  admin = client();
  assert.equal((await admin("/api/admin/login", { password: "ผิด" })).status, 401);
  assert.equal((await admin("/api/admin/login", { password: ADMIN })).status, 200);
});
after(() => {
  if (worker) try { process.kill(-worker.pid); } catch { /* จบไปแล้ว */ }
  if (drive) drive.close();
});

test("คนที่ไม่ได้ล็อกอินไม่เห็นข้อมูล และทุกหน้ากันการค้นเจอ", async () => {
  const c = client();
  for (const p of ["/api/me", "/api/clip/1", "/api/audio/1", "/api/admin/overview", "/api/admin/audio/1"]) assert.equal((await c(p)).status, 401, p);
  assert.equal((await c("/api/admin/import", FILE)).status, 401);
  for (const p of ["/", "/admin", "/r/abcdefghijklmnopqrstuvwxyz"]) {
    const r = await c(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get("x-robots-tag"), /noindex/);
    assert.match(r.headers.get("content-security-policy"), /frame-src https:\/\/www\.youtube-nocookie\.com/);
  }
});

test("นำเข้า ตรวจ 2 คน เห็นต่างกัน แล้วตัดสิน", async () => {
  assert.equal((await admin("/api/admin/import", { ...FILE, clips: [{ ...FILE.clips[0], youtube_id: "AAAAAAAAAAA" }] })).status, 400, "ห้ามมีสองแหล่งเสียง");
  assert.equal((await admin("/api/admin/import", FILE)).status, 200);
  const a = await reviewer("Y1"), b = await reviewer("Y2");
  const me = await (await a("/api/me")).json();
  assert.equal(me.clips.length, 2, "เห็นเฉพาะท่อนที่เปิด");
  assert.equal((await a("/api/clip/3")).status, 404);
  assert.equal((await a("/api/audio/3")).status, 404);

  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER, age: "" })).status, 400, "ต้องตอบครบ");
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER, verdict: "drop" })).status, 400, "ไม่ใช้ต้องมีเหตุผล");
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER })).status, 200);
  assert.equal((await b("/api/review", { clip_id: 1, ...ANSWER, verdict: "drop", note: "เหตุผลสมมติ" })).status, 200);

  const seen = await (await a("/api/clip/1")).text();
  assert.ok(!seen.includes("เหตุผลสมมติ"), "ไม่เห็นความเห็นของคนอื่น");
  assert.ok(!seen.includes("ระวังสมมติ"), "ไม่ชี้นำด้วยข้อควรระวังของผู้คัด");
  assert.equal((await (await a("/api/me")).json()).clips[0].id, 2, "ท่อนที่ยังไม่ตรวจขึ้นก่อน");

  // นำเข้าซ้ำ ความเห็นและการเปิดให้ตรวจต้องคงเดิม
  await admin("/api/admin/open", { ids: [3], open: true });
  await admin("/api/admin/import", FILE);
  let o = await overview();
  assert.equal(o.clips.length, 3);
  assert.equal(o.reviews.length, 2);
  assert.equal(o.clips.find((c) => c.id === 3).open, 1);

  assert.equal((await admin("/api/admin/decide", { clip_id: 1, verdict: "fix", note: "ตัดท้าย" })).status, 200);
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER })).status, 409, "ตัดสินแล้วแก้ไม่ได้");
  assert.equal((await admin("/api/admin/decide", { clip_id: 1, verdict: null })).status, 200);
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER, risk: "yes" })).status, 200, "ยกเลิกผลแล้วแก้ได้");
  o = await overview();
  assert.equal(o.decisions.length, 0);
  assert.equal(o.reviews.filter((r) => r.clip_id === 1).length, 2, "แก้แล้วไม่เพิ่มแถว");
});

test("ชุดช่วงวัย: เลือกได้หลายวัย และไม่บอกวัยที่ผู้คัดเสนอ", async () => {
  const S = { format: "youth-clips/1", topics: [{ no: 9, title: "ช่วงวัยสมมติ", ask: "stages" }], clips: [
    { key: "stage:x@1", topic: 9, open: 1, youtube_id: "BBBBBBBBBBB", start_ms: 1000, end_ms: 40000, source_title: "คลิปช่วงวัย", age: "วัยที่เสนอสมมติ", transcript: "ข้อความสมมติ" },
  ] };
  assert.equal((await admin("/api/admin/import", S)).status, 200);
  const id = (await overview()).clips.find((c) => c.key === "stage:x@1").id;
  const a = await reviewer("S1"), post = async (age) => (await a("/api/review", { clip_id: id, text_ok: "yes", age, risk: "no", verdict: "use" })).status;
  const seen = await (await a(`/api/clip/${id}`)).text();
  assert.ok(seen.includes('"ask":"stages"') && !seen.includes("วัยที่เสนอสมมติ"));
  for (const bad of [undefined, [], "both", "child", ["child", "อื่น"], ["none"], ["child", "none"]]) assert.equal(await post(bad), 400, JSON.stringify(bad));
  assert.equal(await post("none"), 200);
  assert.equal(await post(["old", "child"]), 200);
  assert.equal((await (await a(`/api/clip/${id}`)).json()).mine.age, "child,old");
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER, age: ["child"] })).status, 400, "ชุดเดิมยังใช้คำถามเดิม");
  assert.equal((await a("/api/review", { clip_id: 1, ...ANSWER })).status, 200);
  const o = await overview();
  assert.equal(o.topics.find((t) => t.no === 1).ask, "");
  await admin("/api/admin/open", { ids: [id], open: false });
});

test("เสียงเล่นเป็นช่วงได้ และไม่บอกรหัสไฟล์", async () => {
  const a = await reviewer("Y3");
  const r = await a("/api/audio/1", null, { Range: "bytes=100-199" });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 100);
  assert.equal((await a("/api/audio/2")).status, 404, "ท่อน YouTube ไม่มีไฟล์เสียง");
  assert.ok(!(await (await a("/api/clip/1")).text()).includes("mock-1"));
});

test("ปิดลิงก์แล้วหลุดทันที และเดารหัสได้จำกัด", async () => {
  const a = await reviewer("Y4");
  const id = (await overview()).reviewers.find((r) => r.code === "Y4").id;
  await admin(`/api/admin/reviewers/${id}/revoke`, {});
  assert.equal((await a("/api/me")).status, 401);
  const c = client(), codes = [];
  for (let i = 0; i < 6; i++) codes.push((await c("/api/login", { token: "x".repeat(30), password: "ผิด" })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
});
