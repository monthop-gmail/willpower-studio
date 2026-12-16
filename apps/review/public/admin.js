"use strict";
// หน้าหลังบ้านของทีม (อยู่หลัง Cloudflare Access)
(function () {
  var app = document.getElementById("app");

  function h(tag, attrs) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "class") el.className = attrs[k];
      else if (k === "text") el.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null) continue;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }
  function show() { app.textContent = ""; for (var i = 0; i < arguments.length; i++) if (arguments[i]) app.appendChild(arguments[i]); }
  function api(path, body) {
    var opt = { credentials: "same-origin", headers: {} };
    if (body) { opt.method = "POST"; opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    return fetch(path, opt).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.status === 401 && d.error === "admin_login") { loginView(); var e = new Error(""); e.login = true; throw e; }
        if (!res.ok) throw new Error(d.message || ("ผิดพลาด " + res.status));
        return d;
      });
    });
  }
  function loginView() {
    var err = h("p", { class: "err" });
    var pw = h("input", { type: "password", autocomplete: "current-password", "aria-label": "รหัสผ่านหลังบ้าน" });
    show(h("h1", { text: "หลังบ้าน: ฟังตรวจบทถอดเสียง" }),
      h("form", { class: "box", onsubmit: function (ev) {
        ev.preventDefault();
        fetch("/api/admin/login", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw.value }) })
          .then(function (r) { return r.json().then(function (d) { if (r.ok) overview(); else err.textContent = d.message || "เข้าไม่ได้"; }); })
          .catch(function () { err.textContent = "ระบบขัดข้อง ลองใหม่อีกครั้ง"; });
      } }, h("p", { text: "รหัสผ่านหลังบ้าน (สำหรับทีม)" }), pw, " ", h("button", { type: "submit", text: "เข้าใช้งาน" }), err));
  }
  function clock(ms) { var s = Math.floor(ms / 1000), m = Math.floor(s / 60); return m + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }
  function parseEpisodes(str) {
    var out = [];
    String(str).split(/[,\s]+/).forEach(function (part) {
      var m = part.match(/^(\d+)(?:-(\d+))?$/); if (!m) return;
      var a = +m[1], b = m[2] ? +m[2] : a;
      for (var n = Math.min(a, b); n <= Math.max(a, b) && out.length < 300; n++) out.push(n);
    });
    return out;
  }
  function parseSrt(text) {
    var out = [];
    var ms = function (t) {
      var m = t.trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/);
      if (!m) throw new Error("เวลาไม่ถูกรูปแบบ: " + t);
      return +m[1] * 3600000 + +m[2] * 60000 + +m[3] * 1000 + +(m[4] + "00").slice(0, 3);
    };
    text.replace(/^\uFEFF/, "").replace(/\r/g, "").split(/\n{2,}/).forEach(function (block) {
      var lines = block.split("\n").filter(function (l) { return l.trim() !== ""; });
      var ti = -1;
      for (var i = 0; i < lines.length; i++) if (lines[i].indexOf("-->") >= 0) { ti = i; break; }
      if (ti < 0) return;
      var ab = lines[ti].split("-->");
      var body = lines.slice(ti + 1).join(" ").replace(/\s+/g, " ").trim();
      if (body) out.push({ s: ms(ab[0]), e: ms(ab[1]), t: body });
    });
    return out;
  }

  // นำเข้าไฟล์ NNN.srt ทีละไฟล์ตามลำดับ ไฟล์ถูกอ่านในเบราว์เซอร์แล้วส่งเข้าฐานของแอปเท่านั้น
  function importBox() {
    var files = h("input", { type: "file", multiple: "", accept: ".srt" });
    var replace = h("input", { type: "checkbox" });
    var old = h("input", { type: "checkbox" });
    var log = h("div", { class: "muted" });
    var btn = h("button", { text: "นำเข้า", onclick: function () {
      var list = Array.prototype.slice.call(files.files).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
      if (!list.length) { log.textContent = "ยังไม่ได้เลือกไฟล์"; return; }
      btn.disabled = true; log.textContent = "";
      var line = function (t, bad) { log.appendChild(h("div", { class: bad ? "err" : "", text: t })); };
      var next = function (i) {
        if (i >= list.length) { btn.disabled = false; line("เสร็จ " + list.length + " ไฟล์ (กด ← กลับ หรือโหลดหน้าใหม่เพื่อดูตารางล่าสุด)"); return; }
        var f = list[i], m = f.name.match(/^(\d{1,4})\.srt$/i);
        if (!m) { line(f.name + ": ข้าม (ชื่อไฟล์ต้องเป็นเลขตอน เช่น 018.srt)", true); return next(i + 1); }
        f.text().then(function (text) {
          return api("/api/admin/import", { episode_no: +m[1], segments: parseSrt(text), replace: replace.checked, source: old.checked ? "old" : "asr" });
        }).then(function (r) {
          var note = r.replaced ? " (แทนที่ของเดิม " + r.existing_before + " บรรทัด)" : (r.inserted < r.sent ? " (มีอยู่แล้ว ไม่ได้เขียนทับ " + (r.sent - r.inserted) + " บรรทัด)" : "");
          line("ตอน " + r.episode_no + ": เพิ่ม " + r.inserted + " บรรทัด" + note, r.inserted === 0 && !r.replaced);
        }).catch(function (e) { line(f.name + ": " + e.message, true); }).then(function () { next(i + 1); });
      };
      next(0);
    } });
    return h("div", { class: "box" }, h("b", { text: "นำเข้าบทถอด (ไฟล์ NNN.srt เลือกได้หลายไฟล์) " }), files, btn,
      h("div", {}, h("label", {}, replace, " แทนที่บทถอดเดิมของตอนนั้น (ได้เฉพาะตอนที่ยังไม่มีผลตรวจหรือการแก้)")),
      h("div", {}, h("label", {}, old, " ไฟล์เป็นบทถอดเดิมของจิตอาสาปี 2563 (seg7_old) ไม่ติ๊ก = ถอดด้วยเครื่อง")), log);
  }

  var STATUS = { assigned: "ยังไม่เริ่ม", listening: "กำลังฟัง", listened: "ฟังจบแล้ว", fixed: "แก้แล้ว", verified: "ยืนยันแล้ว" };

  function overview(notice) {
    api("/api/admin/overview").then(function (d) {
      var msg = h("div", {}, notice || null);
      var code = h("input", { type: "text", placeholder: "เช่น R1", size: "8" });
      var newBox = h("div", { class: "box" },
        h("b", { text: "เพิ่มผู้ตรวจ " }), h("span", { class: "muted", text: "(ใช้รหัสอ้างอิง ห้ามใส่ชื่อจริง) " }), code,
        h("button", { text: "สร้างลิงก์", onclick: function () {
          api("/api/admin/reviewers", { code: code.value }).then(function (r) {
            overview(h("div", { class: "box" }, h("b", { text: "ลิงก์ของ " + r.code + " (แสดงครั้งเดียว คัดลอกส่งทางไลน์ส่วนตัว):" }), h("span", { class: "link", text: r.link })));
          }).catch(function (e) { msg.textContent = e.message; msg.className = "err"; });
        } }));

      var rt = h("table", {}, h("tr", {}, h("th", { text: "ผู้ตรวจ" }), h("th", { text: "ได้รับ" }), h("th", { text: "ฟังจบ" }), h("th", { text: "มอบตอน (เช่น 1-10,15)" }), h("th", { text: "ลิงก์" })));
      d.reviewers.forEach(function (r) {
        var eps = h("input", { type: "text", size: "14" });
        var act = function (what) { return function () {
          api("/api/admin/reviewers/" + r.id + "/" + what, {}).then(function (x) {
            overview(x.link ? h("div", { class: "box" }, h("b", { text: "ลิงก์ใหม่ของ " + r.code + " (ลิงก์เดิมใช้ไม่ได้แล้ว):" }), h("span", { class: "link", text: x.link })) : null);
          }).catch(function (e) { msg.textContent = e.message; msg.className = "err"; });
        }; };
        rt.appendChild(h("tr", {},
          h("td", { text: r.code + (r.active ? "" : " (ปิดลิงก์)") }), h("td", { text: String(r.assigned) }), h("td", { text: String(r.finished) }),
          h("td", {}, eps, h("button", { text: "มอบ", onclick: function () {
            api("/api/admin/assign", { reviewer_id: r.id, episodes: parseEpisodes(eps.value) }).then(function (x) {
              overview(h("p", { text: "มอบ " + x.assigned + " ตอนให้ " + r.code + (x.unknown.length ? " (ไม่พบตอน " + x.unknown.join(", ") + ")" : "") }));
            }).catch(function (e) { msg.textContent = e.message; msg.className = "err"; });
          } })),
          h("td", {}, r.active ? h("button", { text: "ปิดลิงก์", onclick: act("revoke") }) : h("button", { text: "เปิดคืน", onclick: act("restore") }),
            h("button", { text: "ออกลิงก์ใหม่", onclick: act("rotate") }),
            h("button", { text: "เปลี่ยนรหัส", onclick: function () {
              var code = window.prompt("รหัสใหม่ของ " + r.code + " (A-Z 0-9 _ - ห้ามใส่ชื่อจริง) ลิงก์และงานเดิมคงอยู่", r.code);
              if (!code || code === r.code) return;
              api("/api/admin/reviewers/" + r.id + "/rename", { code: code }).then(function (x) {
                overview(h("p", { text: "เปลี่ยน " + r.code + " เป็น " + x.code + " แล้ว" }));
              }).catch(function (e) { msg.textContent = e.message; msg.className = "err"; });
            } }))));
      });

      var et = h("table", {}, h("tr", {}, h("th", { text: "ตอน" }), h("th", { text: "ชื่อ" }), h("th", { text: "บรรทัด" }), h("th", { text: "ข้อความจาก" }), h("th", { text: "เสียง" }), h("th", { text: "ไม่ตรง" }), h("th", { text: "ผู้ตรวจ" }), h("th", {})));
      d.episodes.forEach(function (e) {
        et.appendChild(h("tr", {},
          h("td", { text: String(e.no) }), h("td", { text: e.title }), h("td", { text: String(e.segments) }),
          h("td", { class: e.text_source === "old" ? "old" : "", text: e.text_source === "old" ? "บทเดิม 2563" : "เครื่อง" }),
          h("td", { text: e.has_audio ? "มี" : "ไม่มี" }), h("td", { text: String(e.marks) }),
          h("td", { text: (e.assignments || "").replace(/:(\w+)/g, function (_, s) { return " " + (STATUS[s] || s); }) }),
          h("td", {}, h("button", { text: "เปิด", onclick: function () { episode(e.no); } }))));
      });
      show(h("h1", { text: "หลังบ้าน: ฟังตรวจบทถอดเสียง" }), h("p", { class: "muted", text: "เข้าใช้ในชื่อ " + d.who }), msg, newBox, importBox(),
        h("h2", { text: "ผู้ตรวจ" }), rt, h("h2", { text: "ตอน" }), et);
    }).catch(function (e) { if (!e.login) show(h("p", { class: "err", text: e.message })); });
  }

  function episode(no) {
    api("/api/admin/episode/" + no).then(function (ep) {
      var audio = h("audio", { controls: "", preload: "none", src: "/api/admin/audio/" + no });
      var marks = {};
      ep.marks.forEach(function (m) { (marks[m.segment_id] = marks[m.segment_id] || []).push(m); });
      var onlyMarked = h("input", { type: "checkbox" });
      var t = h("table", {}, h("tr", {}, h("th", { text: "เวลา" }), h("th", { text: "ข้อความ" }), h("th", { text: "ผู้ตรวจแจ้ง" }), h("th", {})));
      var trs = [];
      ep.segments.forEach(function (sg) {
        var cell = h("td", { class: "t", text: sg.t });
        // เปิดช่องแก้ โดยเริ่มจากข้อความปัจจุบัน หรือจากคำที่ผู้ตรวจเสนอ (ทีมฟังยืนยันก่อนกดบันทึกเสมอ)
        var openEdit = function (start) {
          var current = cell.dataset.text || sg.t;
          var ta = h("textarea", { rows: "3" }); ta.value = start || current;
          var info = h("div", { class: "muted", text: "ตอนนี้: " + current + (sg.original !== current ? " | จากเครื่อง: " + sg.original : "") });
          var save = h("button", { text: "บันทึก", onclick: function () {
            api("/api/admin/edit", { segment_id: sg.id, new_text: ta.value }).then(function () {
              cell.dataset.text = ta.value.trim(); cell.textContent = cell.dataset.text; tr.classList.add("edited");
            }).catch(function (e) { info.textContent = e.message; info.className = "err"; });
          } });
          var cancel = h("button", { text: "ยกเลิก", onclick: function () { cell.textContent = current; } });
          cell.textContent = ""; cell.appendChild(ta); cell.appendChild(info); cell.appendChild(save); cell.appendChild(cancel);
        };
        var noteCell = h("td", {});
        (marks[sg.id] || []).forEach(function (m) {
          noteCell.appendChild(h("div", {}, h("b", { text: m.code + (m.note ? ": " : " (แจ้งว่าไม่ตรง)") }), m.note || "", " ",
            m.note ? h("button", { text: "ใช้คำนี้", onclick: function () { openEdit(m.note); } }) : null));
        });
        var tr = h("tr", { class: (marks[sg.id] ? "marked " : "") + (sg.edits ? "edited" : "") },
          h("td", {}, h("button", { text: "▶ " + clock(sg.s), onclick: function () { audio.currentTime = Math.max(0, sg.s / 1000 - 1); audio.play(); } })),
          cell, noteCell,
          h("td", {}, h("button", { text: "แก้", onclick: function () { openEdit(""); } })));
        tr.dataset.marked = marks[sg.id] ? "1" : "";
        trs.push(tr); t.appendChild(tr);
      });
      onlyMarked.addEventListener("change", function () { trs.forEach(function (tr) { tr.hidden = onlyMarked.checked && !tr.dataset.marked; }); });

      var at = h("div", { class: "box" }, h("b", { text: "สถานะการตรวจ: " }));
      ep.assignments.forEach(function (a) {
        var sel = h("select", {});
        Object.keys(STATUS).forEach(function (k) { var o = h("option", { value: k, text: STATUS[k] }); if (k === a.status) o.selected = true; sel.appendChild(o); });
        sel.addEventListener("change", function () { api("/api/admin/status", { reviewer_id: a.reviewer_id, episode_no: no, status: sel.value }).catch(function (e) { alertBox.textContent = e.message; }); });
        at.appendChild(h("span", {}, " " + a.code + " ", sel, " (ถึง " + clock(a.position_ms) + ") "));
      });
      var alertBox = h("p", { class: "err" });
      show(h("button", { text: "← กลับ", onclick: function () { overview(); } }),
        h("h1", { text: "ตอนที่ " + ep.no + " " + ep.title }), alertBox, at,
        h("p", {}, h("a", { href: "/api/admin/export/" + no, target: "_blank", rel: "noopener", text: "ส่งออก SRT ฉบับปัจจุบัน" })),
        audio, h("label", { class: "only" }, onlyMarked, " แสดงเฉพาะบรรทัดที่ผู้ตรวจแจ้ง (" + ep.marks.length + ")"), t);
    }).catch(function (e) { if (!e.login) show(h("p", { class: "err", text: e.message })); });
  }

  overview();
})();
