import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { parseSrt, parseCsv, parseOnly, buildSql, parseTime } from "../scripts/import.mjs";
import { adminIdentity } from "../src/access.js";
import { msToSrt, safeEqual } from "../src/util.js";

test("อ่าน SRT และเวลา", () => {
  assert.equal(parseTime("01:02:03,450"), 3723450);
  const segs = parseSrt("﻿1\r\n00:00:01,000 --> 00:00:04,500\r\nบรรทัดตัวอย่าง หนึ่ง\r\nต่อบรรทัด\r\n\r\n2\n00:00:05,000 --> 00:00:07,000\nบรรทัดตัวอย่าง สอง\n");
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], { start: 1000, end: 4500, text: "บรรทัดตัวอย่าง หนึ่ง ต่อบรรทัด" });
  assert.equal(msToSrt(3723450), "01:02:03,450");
});

test("อ่าน CSV ที่มีเครื่องหมายคำพูดและจุลภาค", () => {
  const rows = parseCsv('no,title\n1,"ชื่อ, มีจุลภาค"\n2,"มี ""คำพูด"""\n');
  assert.deepEqual(rows, [["no", "title"], ["1", "ชื่อ, มีจุลภาค"], ["2", 'มี "คำพูด"']]);
  assert.deepEqual([...parseOnly("1-3,7")], [1, 2, 3, 7]);
});

test("SQL นำเข้า: กันอักขระ ' และไม่เขียนทับบรรทัดเดิม", () => {
  const sql = buildSql({
    srtByNo: new Map([[5, [{ start: 0, end: 2000, text: "it's ตัวอย่าง" }]]]),
    titles: new Map([[5, "ชื่อ'ตอน"]]),
    driveIds: new Map([[5, "FILEID"]]),
  });
  assert.match(sql, /'it''s ตัวอย่าง'/);
  assert.match(sql, /'ชื่อ''ตอน'/);
  assert.match(sql, /ON CONFLICT\(episode_no, idx\) DO NOTHING/);
});

test("เทียบรหัสผ่าน", async () => {
  assert.equal(await safeEqual("abc", "abc"), true);
  assert.equal(await safeEqual("abc", "abd"), false);
  assert.equal(await safeEqual("abc", "abcd"), false);
});

test("ตรวจ JWT ของ Cloudflare Access", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = (payload, key = privateKey, alg = "RS256") => {
    const head = `${b({ alg, kid: "k1" })}.${b(payload)}`;
    return `${head}.${createSign("RSA-SHA256").update(head).sign(key).toString("base64url")}`;
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
  try {
    const env = { ACCESS_TEAM_DOMAIN: "team.example", ACCESS_AUD: "aud-1" };
    const now = Math.floor(Date.now() / 1000);
    const good = { aud: ["aud-1"], iss: "https://team.example", exp: now + 600, email: "staff@example.org" };
    const req = (jwt, url = "https://review.example/admin") => new Request(url, { headers: jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {} });

    assert.equal(await adminIdentity(req(sign(good)), env), "staff@example.org");
    assert.equal(await adminIdentity(req(null), env), null, "ไม่มี JWT");
    assert.equal(await adminIdentity(req(sign({ ...good, aud: ["other"] })), env), null, "aud ผิด");
    assert.equal(await adminIdentity(req(sign({ ...good, iss: "https://evil.example" })), env), null, "iss ผิด");
    assert.equal(await adminIdentity(req(sign({ ...good, exp: now - 10 })), env), null, "หมดอายุ");
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    assert.equal(await adminIdentity(req(sign(good, other)), env), null, "ลายเซ็นปลอม");
    const none = `${b({ alg: "none", kid: "k1" })}.${b(good)}.`;
    assert.equal(await adminIdentity(req(none), env), null, "alg none");
    assert.equal(await adminIdentity(req(sign(good)), {}), null, "ยังไม่ตั้งค่า Access = ปิด");
    // ทางลัดสำหรับพัฒนา ใช้ไม่ได้เมื่อไม่ใช่ localhost
    assert.equal(await adminIdentity(req(null), { DEV_ADMIN_BYPASS_EMAIL: "dev@local" }), null);
    assert.equal(await adminIdentity(req(null, "http://localhost:8787/admin"), { DEV_ADMIN_BYPASS_EMAIL: "dev@local" }), "dev@local");
  } finally {
    globalThis.fetch = realFetch;
  }
});
