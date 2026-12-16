// แอปฟังตรวจบทถอดเสียง: ผู้ตรวจฟังเสียงแล้วแตะบรรทัดที่ไม่ตรง ทีมแก้ตามหลัง
// - เสียงอยู่บน Google Drive (สตรีมผ่าน Worker หลังตรวจสิทธิ์)
// - บทถอดที่ใช้ตรวจและผลการตรวจอยู่ใน D1
import { ADMIN_COOKIE, adminCookieValue, adminIdentity } from "./access.js";
import { streamDriveAudio } from "./drive.js";
import { fail, getCookie, json, msToSrt, randomToken, readJson, safeEqual, sha256hex, withSecurity } from "./util.js";

const COOKIE = "wr_s";
const REVIEWER_STATUSES = ["assigned", "listening", "listened", "fixed", "verified"];

export default {
  async fetch(request, env) {
    try {
      const res = await route(request, env);
      return withSecurity(res);
    } catch (e) {
      console.error("unhandled", e && e.stack ? e.stack : e);
      return withSecurity(fail(500, "server_error", "ระบบขัดข้อง ลองใหม่อีกครั้ง"));
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });

  if (path === "/favicon.ico") return new Response(null, { status: 204 });

  // ---------- หน้าเว็บ ----------
  // หน้าแรก: คำอนุโมทนาและวิธีใช้งาน (ไม่มีข้อมูลใด ๆ ของระบบ)
  if (method === "GET" && path === "/") return asset(request, env, "/home.html");
  if (method === "GET" && /^\/r\/[A-Za-z0-9_-]{20,}$/.test(path)) {
    // ข้อมูลสำหรับ "ติดตั้งลงหน้าจอ" (PWA): ให้แอปที่ติดตั้งเปิดกลับมาที่ลิงก์ส่วนตัวของเครื่องนั้น
    // ไม่บอกว่าลิงก์ใช้ได้หรือไม่ และไม่มีข้อมูลอื่นนอกจากที่อยู่ที่ผู้ใช้ถืออยู่แล้ว
    if (url.searchParams.has("manifest")) {
      return new Response(JSON.stringify({
        name: "ฟังตรวจบทถอดเสียง",
        short_name: "ฟังตรวจ",
        lang: "th",
        start_url: path,
        scope: "/",
        display: "standalone",
        background_color: "#fbf8f1",
        theme_color: "#1f6b3a",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      }), { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "private, no-store" } });
    }
    // ส่งหน้าเดียวกันเสมอ ไม่บอกว่าลิงก์ใช้ได้หรือไม่ จนกว่าจะใส่รหัสผ่าน
    return asset(request, env, "/reviewer.html");
  }
  if (method === "GET" && (path === "/admin" || path === "/admin/")) {
    // ถ้าตั้ง ADMIN_PASSWORD ไว้ ส่งหน้าเปล่าให้ไปใส่รหัส (หน้าไม่มีข้อมูลใด ๆ จนกว่าจะล็อกอิน)
    if (!env.ADMIN_PASSWORD && !(await adminIdentity(request, env))) return new Response("Forbidden", { status: 403 });
    return asset(request, env, "/admin.html");
  }
  if (method === "GET" && /^\/(reviewer|admin|home)\.(js|css)$/.test(path)) return env.ASSETS.fetch(request);
  if (method === "GET" && /^\/icon-(180|192|512)\.png$/.test(path)) return env.ASSETS.fetch(request);

  // ---------- API ของทีม (หลัง Cloudflare Access) ----------
  if (path.startsWith("/api/admin/")) {
    if (path === "/api/admin/login" && method === "POST") return adminLogin(request, env);
    if (path === "/api/admin/logout" && method === "POST") {
      return json({ ok: true }, 200, { "Set-Cookie": `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    const who = await adminIdentity(request, env);
    if (!who) return env.ADMIN_PASSWORD ? fail(401, "admin_login", "กรุณาใส่รหัสผ่านหลังบ้าน") : fail(403, "forbidden", "ไม่มีสิทธิ์");
    return adminApi(request, env, url, who);
  }

  // ---------- API ของผู้ตรวจ ----------
  if (path === "/api/login" && method === "POST") return login(request, env);

  if (path.startsWith("/api/")) {
    const reviewer = await currentReviewer(request, env);
    if (!reviewer) return fail(401, "login_required", "กรุณาใส่รหัสผ่าน");
    return reviewerApi(request, env, url, reviewer);
  }

  return new Response("ไม่พบหน้านี้", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

async function asset(request, env, name) {
  const res = await env.ASSETS.fetch(new Request(new URL(name, request.url), { headers: request.headers }));
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "private, no-store");
  return out;
}

// ---------------------------------------------------------------- ล็อกอิน

async function login(request, env) {
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!token || !password) return fail(400, "bad_request", "กรุณาใส่รหัสผ่าน");

  const tokenHash = await sha256hex(token);
  const maxFails = parseInt(env.LOGIN_MAX_FAILS || "5", 10);
  await env.DB.prepare("DELETE FROM login_fails WHERE at < datetime('now','-1 day')").run();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM login_fails WHERE token_hash = ? AND at > datetime('now','-15 minutes')",
  ).bind(tokenHash).first();
  if (recent.n >= maxFails) return fail(429, "too_many", "ใส่รหัสผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่");

  // ถ้ายังไม่ได้ตั้งรหัสผ่านของระบบ จะเข้าใช้ไม่ได้เลย (ปิดไว้ก่อน)
  const reviewer = await env.DB.prepare("SELECT id, code FROM reviewers WHERE token_hash = ? AND active = 1").bind(tokenHash).first();
  const passOk = !!env.REVIEW_PASSWORD && (await safeEqual(password, env.REVIEW_PASSWORD));
  if (!reviewer || !passOk) {
    await env.DB.prepare("INSERT INTO login_fails (token_hash) VALUES (?)").bind(tokenHash).run();
    // ข้อความเดียวกันทั้งกรณีลิงก์ผิดและรหัสผิด
    return fail(401, "invalid", "รหัสผ่านไม่ถูกต้อง หรือลิงก์นี้ใช้ไม่ได้แล้ว");
  }

  const days = parseInt(env.SESSION_DAYS || "30", 10);
  const sid = randomToken(32);
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  await env.DB.prepare("INSERT INTO sessions (id_hash, reviewer_id, expires_at) VALUES (?, ?, datetime('now', ?))")
    .bind(await sha256hex(sid), reviewer.id, `+${days} days`).run();
  return json({ ok: true, code: reviewer.code }, 200, {
    "Set-Cookie": `${COOKIE}=${sid}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`,
  });
}

// ล็อกอินหลังบ้านด้วยรหัสผ่าน: จำกัดการเดาทั้งรายเครือข่ายต้นทางและรวมทั้งระบบ
async function adminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) return fail(403, "forbidden", "ไม่มีสิทธิ์");
  const body = await readJson(request);
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return fail(400, "bad_request", "กรุณาใส่รหัสผ่าน");
  const ipKey = "admin:" + (await sha256hex(request.headers.get("CF-Connecting-IP") || "unknown"));
  const maxFails = parseInt(env.LOGIN_MAX_FAILS || "5", 10);
  const n = await env.DB.prepare(
    `SELECT SUM(token_hash = ?) AS mine, COUNT(*) AS everyone FROM login_fails
     WHERE token_hash LIKE 'admin:%' AND at > datetime('now','-15 minutes')`,
  ).bind(ipKey).first();
  if ((n.mine || 0) >= maxFails || n.everyone >= maxFails * 10) return fail(429, "too_many", "ใส่รหัสผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่");
  if (!(await safeEqual(password, env.ADMIN_PASSWORD))) {
    await env.DB.prepare("INSERT INTO login_fails (token_hash) VALUES (?)").bind(ipKey).run();
    return fail(401, "invalid", "รหัสผ่านไม่ถูกต้อง");
  }
  const c = await adminCookieValue(env);
  return json({ ok: true }, 200, { "Set-Cookie": `${ADMIN_COOKIE}=${c.value}; Path=/; Max-Age=${c.maxAge}; HttpOnly; Secure; SameSite=Strict` });
}

async function currentReviewer(request, env) {
  const sid = getCookie(request, COOKIE);
  if (!sid) return null;
  return env.DB.prepare(
    `SELECT r.id, r.code FROM sessions s JOIN reviewers r ON r.id = s.reviewer_id
     WHERE s.id_hash = ? AND s.expires_at > datetime('now') AND r.active = 1`,
  ).bind(await sha256hex(sid)).first();
}

// ---------------------------------------------------------------- ผู้ตรวจ

async function assignment(env, reviewerId, no) {
  return env.DB.prepare("SELECT status, position_ms FROM assignments WHERE reviewer_id = ? AND episode_no = ?").bind(reviewerId, no).first();
}

const CURRENT_TEXT = `COALESCE((SELECT e.new_text FROM edits e WHERE e.segment_id = s.id ORDER BY e.id DESC LIMIT 1), s.text)`;

async function reviewerApi(request, env, url, reviewer) {
  const path = url.pathname;
  const method = request.method;
  let m;

  if (path === "/api/me" && method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT a.episode_no AS no, e.title, e.duration_ms, e.text_source, a.status, a.position_ms,
              (SELECT COUNT(*) FROM segments g WHERE g.episode_no = a.episode_no) AS segments,
              (SELECT COUNT(*) FROM marks k JOIN segments s ON s.id = k.segment_id
                WHERE s.episode_no = a.episode_no AND k.reviewer_id = a.reviewer_id) AS marks
       FROM assignments a JOIN episodes e ON e.no = a.episode_no
       WHERE a.reviewer_id = ? ORDER BY a.episode_no`,
    ).bind(reviewer.id).all();
    return json({ code: reviewer.code, episodes: rows.results });
  }

  if (path === "/api/logout" && method === "POST") {
    const sid = getCookie(request, COOKIE);
    if (sid) await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256hex(sid)).run();
    return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }

  if ((m = path.match(/^\/api\/episode\/(\d+)$/)) && method === "GET") {
    const no = parseInt(m[1], 10);
    const a = await assignment(env, reviewer.id, no);
    if (!a) return fail(404, "not_assigned", "ไม่พบตอนนี้ในรายการของท่าน");
    const ep = await env.DB.prepare("SELECT no, title, duration_ms FROM episodes WHERE no = ?").bind(no).first();
    const segs = await env.DB.prepare(
      `SELECT s.id, s.idx, s.start_ms AS s, s.end_ms AS e, ${CURRENT_TEXT} AS t,
              k.segment_id IS NOT NULL AS marked, COALESCE(k.note, '') AS note
       FROM segments s LEFT JOIN marks k ON k.segment_id = s.id AND k.reviewer_id = ?
       WHERE s.episode_no = ? ORDER BY s.idx`,
    ).bind(reviewer.id, no).all();
    return json({ ...ep, status: a.status, position_ms: a.position_ms, segments: segs.results });
  }

  if ((m = path.match(/^\/api\/audio\/(\d+)$/)) && (method === "GET" || method === "HEAD")) {
    const no = parseInt(m[1], 10);
    if (!(await assignment(env, reviewer.id, no))) return fail(404, "not_assigned", "ไม่พบตอนนี้");
    return audio(request, env, no);
  }

  if (path === "/api/mark" && method === "POST") {
    const b = await readJson(request);
    const segId = Number.isInteger(b.segment_id) ? b.segment_id : 0;
    const seg = await env.DB.prepare("SELECT episode_no FROM segments WHERE id = ?").bind(segId).first();
    const a = seg && (await assignment(env, reviewer.id, seg.episode_no));
    if (!a) return fail(404, "not_assigned", "ไม่พบบรรทัดนี้");
    if (!["assigned", "listening", "listened"].includes(a.status)) return fail(409, "closed", "ตอนนี้ปิดการตรวจแล้ว");
    if (b.on === false) {
      await env.DB.prepare("DELETE FROM marks WHERE segment_id = ? AND reviewer_id = ?").bind(segId, reviewer.id).run();
    } else {
      const note = typeof b.note === "string" ? b.note.slice(0, 2000) : null;
      await env.DB.prepare(
        `INSERT INTO marks (segment_id, reviewer_id, note) VALUES (?, ?, COALESCE(?, ''))
         ON CONFLICT(segment_id, reviewer_id) DO UPDATE SET note = COALESCE(?, marks.note)`,
      ).bind(segId, reviewer.id, note, note).run();
    }
    await touch(env, reviewer.id, seg.episode_no, null);
    return json({ ok: true });
  }

  if (path === "/api/progress" && method === "POST") {
    const b = await readJson(request);
    const no = Number.isInteger(b.episode_no) ? b.episode_no : 0;
    const pos = Number.isFinite(b.position_ms) ? Math.max(0, Math.floor(b.position_ms)) : 0;
    if (!(await assignment(env, reviewer.id, no))) return fail(404, "not_assigned", "ไม่พบตอนนี้");
    await touch(env, reviewer.id, no, pos);
    return json({ ok: true });
  }

  if (path === "/api/done" && method === "POST") {
    const b = await readJson(request);
    const no = Number.isInteger(b.episode_no) ? b.episode_no : 0;
    if (!(await assignment(env, reviewer.id, no))) return fail(404, "not_assigned", "ไม่พบตอนนี้");
    await env.DB.prepare(
      `UPDATE assignments SET status = 'listened', updated_at = datetime('now')
       WHERE reviewer_id = ? AND episode_no = ? AND status IN ('assigned','listening')`,
    ).bind(reviewer.id, no).run();
    return json({ ok: true });
  }

  return fail(404, "not_found", "ไม่พบ");
}

// บันทึกตำแหน่งที่ฟังถึง และขยับสถานะจาก "ยังไม่เริ่ม" เป็น "กำลังฟัง"
async function touch(env, reviewerId, no, pos) {
  await env.DB.prepare(
    `UPDATE assignments SET
       position_ms = COALESCE(?, position_ms),
       status = CASE WHEN status = 'assigned' THEN 'listening' ELSE status END,
       updated_at = datetime('now')
     WHERE reviewer_id = ? AND episode_no = ?`,
  ).bind(pos, reviewerId, no).run();
}

async function audio(request, env, no) {
  const ep = await env.DB.prepare("SELECT drive_file_id FROM episodes WHERE no = ?").bind(no).first();
  if (!ep || !ep.drive_file_id) return fail(404, "no_audio", "ยังไม่มีไฟล์เสียงของตอนนี้");
  try {
    return await streamDriveAudio(env, ep.drive_file_id, request);
  } catch (e) {
    // ไม่ส่งรายละเอียดข้อผิดพลาดออกไป (อาจมีข้อมูลการตั้งค่า)
    console.error("audio", no, e && e.message);
    return fail(502, "audio_unavailable", "เปิดเสียงไม่ได้ในขณะนี้");
  }
}

// ---------------------------------------------------------------- ทีม (หลังบ้าน)

async function adminApi(request, env, url, who) {
  const path = url.pathname;
  const method = request.method;
  const origin = url.origin;
  let m;

  if (path === "/api/admin/overview" && method === "GET") {
    const reviewers = await env.DB.prepare(
      `SELECT r.id, r.code, r.active,
              (SELECT COUNT(*) FROM assignments a WHERE a.reviewer_id = r.id) AS assigned,
              (SELECT COUNT(*) FROM assignments a WHERE a.reviewer_id = r.id AND a.status IN ('listened','fixed','verified')) AS finished
       FROM reviewers r ORDER BY r.id`,
    ).all();
    const episodes = await env.DB.prepare(
      `SELECT e.no, e.title, e.duration_ms, e.text_source, e.drive_file_id != '' AS has_audio,
              (SELECT COUNT(*) FROM segments s WHERE s.episode_no = e.no) AS segments,
              (SELECT COUNT(*) FROM marks k JOIN segments s ON s.id = k.segment_id WHERE s.episode_no = e.no) AS marks,
              (SELECT GROUP_CONCAT(r.code || ':' || a.status, ', ') FROM assignments a JOIN reviewers r ON r.id = a.reviewer_id
                WHERE a.episode_no = e.no) AS assignments
       FROM episodes e ORDER BY e.no`,
    ).all();
    return json({ who, reviewers: reviewers.results, episodes: episodes.results });
  }

  if (path === "/api/admin/reviewers" && method === "POST") {
    const b = await readJson(request);
    const code = typeof b.code === "string" ? b.code.trim().slice(0, 20) : "";
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) return fail(400, "bad_code", "รหัสผู้ตรวจใช้ได้เฉพาะ A-Z 0-9 _ - (ห้ามใส่ชื่อจริง)");
    const token = randomToken(32);
    try {
      await env.DB.prepare("INSERT INTO reviewers (code, token_hash) VALUES (?, ?)").bind(code, await sha256hex(token)).run();
    } catch {
      return fail(409, "exists", "มีรหัสผู้ตรวจนี้แล้ว");
    }
    // ลิงก์แสดงครั้งเดียว ระบบเก็บเฉพาะค่า hash
    return json({ ok: true, code, link: `${origin}/r/${token}` });
  }

  // เปลี่ยนรหัสอ้างอิงของผู้ตรวจ ลิงก์ งานที่มอบ และผลตรวจเดิมคงอยู่ (ผูกกับ id ไม่ใช่รหัส)
  if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)\/rename$/)) && method === "POST") {
    const b = await readJson(request);
    const code = typeof b.code === "string" ? b.code.trim().slice(0, 20) : "";
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) return fail(400, "bad_code", "รหัสผู้ตรวจใช้ได้เฉพาะ A-Z 0-9 _ - (ห้ามใส่ชื่อจริง)");
    let r;
    try {
      r = await env.DB.prepare("UPDATE reviewers SET code = ? WHERE id = ?").bind(code, parseInt(m[1], 10)).run();
    } catch {
      return fail(409, "exists", "มีรหัสผู้ตรวจนี้แล้ว");
    }
    if (!r.meta.changes) return fail(404, "not_found", "ไม่พบผู้ตรวจ");
    return json({ ok: true, code });
  }

  if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)\/(revoke|restore|rotate)$/)) && method === "POST") {
    const id = parseInt(m[1], 10);
    if (m[2] === "rotate") {
      const token = randomToken(32);
      const r = await env.DB.prepare("UPDATE reviewers SET token_hash = ? WHERE id = ?").bind(await sha256hex(token), id).run();
      if (!r.meta.changes) return fail(404, "not_found", "ไม่พบผู้ตรวจ");
      await env.DB.prepare("DELETE FROM sessions WHERE reviewer_id = ?").bind(id).run();
      return json({ ok: true, link: `${origin}/r/${token}` });
    }
    const active = m[2] === "restore" ? 1 : 0;
    const r = await env.DB.prepare("UPDATE reviewers SET active = ? WHERE id = ?").bind(active, id).run();
    if (!r.meta.changes) return fail(404, "not_found", "ไม่พบผู้ตรวจ");
    if (!active) await env.DB.prepare("DELETE FROM sessions WHERE reviewer_id = ?").bind(id).run();
    return json({ ok: true });
  }

  if (path === "/api/admin/assign" && method === "POST") {
    const b = await readJson(request);
    const rid = Number.isInteger(b.reviewer_id) ? b.reviewer_id : 0;
    const eps = Array.isArray(b.episodes) ? b.episodes.filter((n) => Number.isInteger(n) && n > 0).slice(0, 300) : [];
    if (!rid || !eps.length) return fail(400, "bad_request", "ต้องระบุผู้ตรวจและเลขตอน");
    const known = await env.DB.prepare(`SELECT no FROM episodes WHERE no IN (${eps.map(() => "?").join(",")})`).bind(...eps).all();
    const ok = new Set(known.results.map((r) => r.no));
    const stmt = env.DB.prepare("INSERT OR IGNORE INTO assignments (reviewer_id, episode_no) VALUES (?, ?)");
    const batch = eps.filter((n) => ok.has(n)).map((n) => stmt.bind(rid, n));
    if (batch.length) await env.DB.batch(batch);
    return json({ ok: true, assigned: batch.length, unknown: eps.filter((n) => !ok.has(n)) });
  }

  if (path === "/api/admin/unassign" && method === "POST") {
    const b = await readJson(request);
    // ถอนได้เฉพาะตอนที่ยังไม่เริ่มฟัง เพื่อไม่ให้งานที่ทำไปแล้วหาย
    const r = await env.DB.prepare(
      "DELETE FROM assignments WHERE reviewer_id = ? AND episode_no = ? AND status = 'assigned'",
    ).bind(b.reviewer_id | 0, b.episode_no | 0).run();
    return json({ ok: true, removed: r.meta.changes });
  }

  if (path === "/api/admin/status" && method === "POST") {
    const b = await readJson(request);
    if (!REVIEWER_STATUSES.includes(b.status)) return fail(400, "bad_status", "สถานะไม่ถูกต้อง");
    const r = await env.DB.prepare(
      "UPDATE assignments SET status = ?, updated_at = datetime('now') WHERE reviewer_id = ? AND episode_no = ?",
    ).bind(b.status, b.reviewer_id | 0, b.episode_no | 0).run();
    return json({ ok: true, changed: r.meta.changes });
  }

  if ((m = path.match(/^\/api\/admin\/episode\/(\d+)$/)) && method === "GET") {
    const no = parseInt(m[1], 10);
    const ep = await env.DB.prepare("SELECT no, title, duration_ms FROM episodes WHERE no = ?").bind(no).first();
    if (!ep) return fail(404, "not_found", "ไม่พบตอน");
    const segs = await env.DB.prepare(
      `SELECT s.id, s.idx, s.start_ms AS s, s.end_ms AS e, s.text AS original, ${CURRENT_TEXT} AS t,
              (SELECT COUNT(*) FROM edits e WHERE e.segment_id = s.id) AS edits
       FROM segments s WHERE s.episode_no = ? ORDER BY s.idx`,
    ).bind(no).all();
    const marks = await env.DB.prepare(
      `SELECT k.segment_id, r.code, k.note FROM marks k JOIN segments s ON s.id = k.segment_id
       JOIN reviewers r ON r.id = k.reviewer_id WHERE s.episode_no = ?`,
    ).bind(no).all();
    const assigns = await env.DB.prepare(
      `SELECT r.id AS reviewer_id, r.code, a.status, a.position_ms FROM assignments a
       JOIN reviewers r ON r.id = a.reviewer_id WHERE a.episode_no = ?`,
    ).bind(no).all();
    return json({ ...ep, segments: segs.results, marks: marks.results, assignments: assigns.results });
  }

  // นำเข้าบทถอดของหนึ่งตอน (หน้าหลังบ้านอ่านไฟล์ SRT แล้วส่งมาเป็นรายการบรรทัด)
  // ปกติไม่เขียนทับบรรทัดที่มีอยู่ ถ้าสั่ง replace จะแทนทั้งตอน ได้เฉพาะตอนที่ยังไม่มีผลตรวจหรือการแก้
  if (path === "/api/admin/import" && method === "POST") {
    const b = await readJson(request);
    const no = Number.isInteger(b.episode_no) && b.episode_no > 0 && b.episode_no < 10000 ? b.episode_no : 0;
    const segs = Array.isArray(b.segments) ? b.segments : [];
    if (!no || !segs.length || segs.length > 3000) return fail(400, "bad_request", "ต้องระบุเลขตอนและบรรทัด (ไม่เกิน 3000 บรรทัด)");
    const clean = [];
    for (const g of segs) {
      const t = typeof g.t === "string" ? g.t.trim() : "";
      if (!Number.isInteger(g.s) || !Number.isInteger(g.e) || g.s < 0 || g.e < g.s || !t || t.length > 2000) {
        return fail(400, "bad_segment", "รูปแบบบรรทัดไม่ถูกต้อง (บรรทัดที่ " + (clean.length + 1) + ")");
      }
      clean.push({ s: g.s, e: g.e, t });
    }
    const before = (await env.DB.prepare("SELECT COUNT(*) AS n FROM segments WHERE episode_no = ?").bind(no).first()).n;
    if (b.replace === true && before > 0) {
      const used = await env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM marks k JOIN segments s ON s.id = k.segment_id WHERE s.episode_no = ?1) +
                (SELECT COUNT(*) FROM edits e JOIN segments s ON s.id = e.segment_id WHERE s.episode_no = ?1) AS n`,
      ).bind(no).first();
      if (used.n > 0) return fail(409, "in_use", "ตอนนี้มีผลตรวจหรือการแก้แล้ว แทนที่ไม่ได้");
      await env.DB.prepare("DELETE FROM segments WHERE episode_no = ?").bind(no).run();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO episodes (no) VALUES (?)").bind(no).run();
    if (b.source === "asr" || b.source === "old") {
      await env.DB.prepare("UPDATE episodes SET text_source = ? WHERE no = ?").bind(b.source, no).run();
    }
    const ins = env.DB.prepare(
      "INSERT INTO segments (episode_no, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?) ON CONFLICT(episode_no, idx) DO NOTHING",
    );
    let inserted = 0;
    for (let i = 0; i < clean.length; i += 50) {
      const res = await env.DB.batch(clean.slice(i, i + 50).map((g, k) => ins.bind(no, i + k + 1, g.s, g.e, g.t)));
      for (const r of res) inserted += r.meta.changes;
    }
    await env.DB.prepare("UPDATE episodes SET duration_ms = ? WHERE no = ? AND duration_ms = 0").bind(clean[clean.length - 1].e, no).run();
    return json({ ok: true, episode_no: no, sent: clean.length, inserted, existing_before: before, replaced: b.replace === true && before > 0 });
  }

  if (path === "/api/admin/edit" && method === "POST") {
    const b = await readJson(request);
    const text = typeof b.new_text === "string" ? b.new_text.trim().slice(0, 2000) : "";
    const segId = Number.isInteger(b.segment_id) ? b.segment_id : 0;
    if (!text) return fail(400, "empty", "ข้อความว่าง");
    if (!(await env.DB.prepare("SELECT 1 AS x FROM segments WHERE id = ?").bind(segId).first())) return fail(404, "not_found", "ไม่พบบรรทัด");
    await env.DB.prepare("INSERT INTO edits (segment_id, new_text, editor) VALUES (?, ?, ?)").bind(segId, text, who).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/api\/admin\/audio\/(\d+)$/)) && (method === "GET" || method === "HEAD")) {
    return audio(request, env, parseInt(m[1], 10));
  }

  // ส่งออกบทถอดฉบับปัจจุบันเป็น SRT เพื่อนำกลับเข้า repo ส่วนตัว (เฉพาะทีม)
  if ((m = path.match(/^\/api\/admin\/export\/(\d+)$/)) && method === "GET") {
    const no = parseInt(m[1], 10);
    const segs = await env.DB.prepare(
      `SELECT s.idx, s.start_ms, s.end_ms, ${CURRENT_TEXT} AS t FROM segments s WHERE s.episode_no = ? ORDER BY s.idx`,
    ).bind(no).all();
    if (!segs.results.length) return fail(404, "not_found", "ไม่พบตอน");
    const srt = segs.results.map((s, i) => `${i + 1}\n${msToSrt(s.start_ms)} --> ${msToSrt(s.end_ms)}\n${s.t}\n`).join("\n");
    return new Response(srt, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" } });
  }

  return fail(404, "not_found", "ไม่พบ");
}
