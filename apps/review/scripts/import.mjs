#!/usr/bin/env node
// แปลง SRT + ตารางตอน + ตารางรหัสไฟล์ Drive เป็นไฟล์ SQL สำหรับนำเข้า D1
//
//   node scripts/import.mjs --srt-dir ../../transcripts --episodes ../../source/episodes.csv \
//        --drive-map ../../.work/drive-ids.csv --out ../../.work/review-import.sql [--only 1-10,18]
//
// drive-ids.csv: สองคอลัมน์ no,file_id (รหัสไฟล์เสียงใน Google Drive ของแต่ละตอน)
// --episodes และ --drive-map ไม่บังคับ: ถ้าไม่ส่ง ชื่อตอนและรหัสไฟล์เสียงที่มีอยู่ในฐานจะคงเดิม
// ไฟล์ผลลัพธ์มีเนื้อหาบทถอด ต้องอยู่ในโฟลเดอร์ที่ git ไม่เก็บ (.work/) เท่านั้น ห้าม commit
// นำเข้าซ้ำได้: บรรทัดที่มีอยู่แล้วจะไม่ถูกเขียนทับ (รักษาผลตรวจและประวัติการแก้)
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export function parseTime(t) {
  const m = t.trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) throw new Error(`เวลาไม่ถูกรูปแบบ: ${t}`);
  return +m[1] * 3600000 + +m[2] * 60000 + +m[3] * 1000 + +m[4].padEnd(3, "0");
}

export function parseSrt(text) {
  const out = [];
  const blocks = text.replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split("-->");
    const body = lines.slice(ti + 1).join(" ").replace(/\s+/g, " ").trim();
    if (!body) continue;
    out.push({ start: parseTime(a), end: parseTime(b), text: body });
  }
  return out;
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

export function parseOnly(s) {
  if (!s) return null;
  const set = new Set();
  for (const part of s.split(",")) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`--only ไม่ถูกรูปแบบ: ${part}`);
    for (let n = +m[1]; n <= +(m[2] || m[1]); n++) set.add(n);
  }
  return set;
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function buildSql({ srtByNo, titles, driveIds }) {
  const lines = [];
  for (const no of [...srtByNo.keys()].sort((a, b) => a - b)) {
    const segs = srtByNo.get(no);
    const dur = segs.length ? segs[segs.length - 1].end : 0;
    lines.push(
      `INSERT INTO episodes (no, title, drive_file_id, duration_ms) VALUES (${no}, ${q(titles.get(no) || "")}, ${q(driveIds.get(no) || "")}, ${dur}) ` +
        // ค่าว่าง = ไม่ได้ส่งมา ให้คงค่าที่มีอยู่ในฐาน (เช่น รหัสไฟล์เสียงที่ใส่ไว้แล้ว)
        `ON CONFLICT(no) DO UPDATE SET title = CASE WHEN excluded.title != '' THEN excluded.title ELSE episodes.title END, ` +
        `drive_file_id = CASE WHEN excluded.drive_file_id != '' THEN excluded.drive_file_id ELSE episodes.drive_file_id END, ` +
        `duration_ms = CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE episodes.duration_ms END;`,
    );
    segs.forEach((s, i) => {
      lines.push(
        `INSERT INTO segments (episode_no, idx, start_ms, end_ms, text) VALUES (${no}, ${i + 1}, ${s.start}, ${s.end}, ${q(s.text)}) ON CONFLICT(episode_no, idx) DO NOTHING;`,
      );
    });
  }
  return lines.join("\n") + "\n";
}

function main() {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
  if (!args["srt-dir"] || !args.out) {
    console.error("ใช้: node scripts/import.mjs --srt-dir DIR --out FILE.sql [--episodes episodes.csv] [--drive-map drive-ids.csv] [--only 1-10]");
    process.exit(2);
  }
  const only = parseOnly(args.only);
  const titles = new Map(), driveIds = new Map();
  if (args.episodes) {
    const rows = parseCsv(readFileSync(args.episodes, "utf8"));
    const head = rows[0], ni = head.indexOf("no"), ti = head.indexOf("title");
    for (const r of rows.slice(1)) if (/^\d+$/.test(r[ni])) titles.set(+r[ni], r[ti] || "");
  }
  if (args["drive-map"]) {
    for (const r of parseCsv(readFileSync(args["drive-map"], "utf8"))) if (/^\d+$/.test(r[0]) && r[1]) driveIds.set(+r[0], r[1].trim());
  }
  const srtByNo = new Map();
  for (const f of readdirSync(args["srt-dir"])) {
    const m = f.match(/^(\d{3})\.srt$/);
    if (!m) continue;
    const no = +m[1];
    if (only && !only.has(no)) continue;
    srtByNo.set(no, parseSrt(readFileSync(join(args["srt-dir"], f), "utf8")));
  }
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, buildSql({ srtByNo, titles, driveIds }));
  const noAudio = [...srtByNo.keys()].filter((n) => !driveIds.get(n));
  console.log(`เขียน ${args.out}: ${srtByNo.size} ตอน, ${[...srtByNo.values()].reduce((a, s) => a + s.length, 0)} บรรทัด`);
  if (noAudio.length) console.log(`ตอนที่ยังไม่มีรหัสไฟล์เสียง: ${noAudio.join(", ")}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
