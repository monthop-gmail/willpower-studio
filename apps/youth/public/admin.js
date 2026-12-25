"use strict";
// หลังบ้าน: ดูความคืบหน้า ความเห็นที่ต่างกัน ตัดสิน เปิดท่อนให้ตรวจ และจัดการผู้ตรวจ
(function () {
  var app = document.getElementById("app"), filter = "all", topicFilter = 0;
  var L = {
    text_ok: { yes: "ตรง", minor: "ผิดเล็กน้อย", no: "ผิดมาก" }, topic_ok: { yes: "ตรง", unsure: "ไม่แน่ใจ", no: "ไม่ตรง" },
    age: { "0-17": "0–17", "18-30": "18–30", both: "ทั้งสองวัย", none: "ไม่เหมาะ", child: "เด็ก", student: "วัยเรียน", work: "เริ่มทำงาน", family: "สร้างครอบครัว", mid: "กลางคน", old: "ชรา" }, risk: { no: "ไม่มี", yes: "มี" },
    verdict: { use: "ใช้ได้", fix: "ต้องแก้ก่อน", drop: "ไม่ควรใช้" },
  };
  var ST = { closed: "ยังไม่เปิดให้ตรวจ", waiting: "รอตรวจ", conflict: "เห็นต่างกัน", ready: "ครบ รอตัดสิน", decided: "ตัดสินแล้ว" };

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
      if (c != null) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }
  function api(path, body) {
    var opt = { credentials: "same-origin", headers: {} };
    if (body) { opt.method = "POST"; opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    return fetch(path, opt).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.status === 401 && d.error === "admin_login") { loginView(); var x = new Error(""); x.login = true; throw x; }
        if (!res.ok) throw new Error(d.message || "ผิดพลาด " + res.status);
        return d;
      });
    });
  }
  function oops(e) { if (!e.login) window.alert(e.message); }
  function clock(ms) { var s = Math.floor(ms / 1000), m = Math.floor(s / 60); return m + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }

  function loginView() {
    var err = h("p", { class: "err" }), pw = h("input", { type: "password", autocomplete: "current-password", "aria-label": "รหัสผ่านหลังบ้าน" });
    app.textContent = "";
    app.appendChild(h("h1", { text: "หลังบ้าน: ฟังคัดธรรมะเพื่อเยาวชน" }));
    app.appendChild(h("form", { class: "box", onsubmit: function (ev) {
      ev.preventDefault();
      api("/api/admin/login", { password: pw.value }).then(load, function (e) { err.textContent = e.message; });
    } }, h("p", { text: "รหัสผ่านหลังบ้าน (สำหรับทีม)" }), pw, " ", h("button", { type: "submit", text: "เข้าใช้งาน" }), err));
  }

  function state(c, need) {
    if (c.decision) return "decided";
    var v = c.reviews.map(function (r) { return r.verdict; });
    if (v.some(function (x) { return x !== v[0]; })) return "conflict";
    if (v.length >= need) return "ready";
    return c.open ? "waiting" : "closed";
  }
  function load() {
    return api("/api/admin/overview").then(function (d) {
      var by = {};
      d.clips.forEach(function (c) { c.reviews = []; c.decision = null; by[c.id] = c; });
      d.reviews.forEach(function (r) { by[r.clip_id].reviews.push(r); });
      d.decisions.forEach(function (x) { by[x.clip_id].decision = x; });
      d.clips.forEach(function (c) { c.state = state(c, d.need); });
      render(d);
    }).catch(oops);
  }

  function render(d) {
    var y = window.scrollY, count = {};
    Object.keys(ST).forEach(function (k) { count[k] = 0; });
    d.clips.forEach(function (c) { count[c.state]++; });
    app.textContent = "";
    var add = function (n) { app.appendChild(n); };
    add(h("div", { class: "row" }, h("h1", { text: "หลังบ้าน: ฟังคัดธรรมะเพื่อเยาวชน" }),
      h("button", { text: "โหลดใหม่", onclick: load }), h("button", { text: "ส่งออกผล (JSON)", onclick: function () { save(d); } }),
      h("button", { text: "ออกจากระบบ", onclick: function () { api("/api/admin/logout", {}).then(loginView, oops); } })));
    var cards = h("div", { class: "cards" }, h("div", null, h("b", { text: String(d.clips.length) }), "ท่อนทั้งหมด"));
    Object.keys(ST).forEach(function (k) { cards.appendChild(h("div", null, h("b", { text: String(count[k]) }), ST[k])); });
    add(cards);

    var tb = h("table", null, h("tr", null, h("th", { text: "หัวข้อ" }), h("th", { text: "ท่อน" }), h("th", { text: "เปิดตรวจ" }), h("th", { text: "ตรวจครบ" }), h("th", { text: "ผลตัดสิน: ใช้ได้ / แก้ / ไม่ใช้" })));
    d.topics.forEach(function (t) {
      var cs = d.clips.filter(function (c) { return c.topic === t.no; });
      var n = function (f) { return String(cs.filter(f).length); };
      var dv = function (v) { return n(function (c) { return c.decision && c.decision.verdict === v; }); };
      tb.appendChild(h("tr", null, h("td", { text: t.no + ". " + t.title }), h("td", { text: String(cs.length) }), h("td", { text: n(function (c) { return c.open; }) }),
        h("td", { text: n(function (c) { return c.reviews.length >= d.need; }) }), h("td", { text: dv("use") + " / " + dv("fix") + " / " + dv("drop") })));
    });
    add(h("div", { class: "scroll" }, tb));
    add(reviewersBox(d)); add(importBox());

    var sel = h("select", { "aria-label": "สถานะ", onchange: function () { filter = sel.value; render(d); } }, h("option", { value: "all", text: "ทุกสถานะ" }));
    Object.keys(ST).forEach(function (k) { sel.appendChild(h("option", { value: k, text: ST[k] + " (" + count[k] + ")" })); });
    sel.value = filter;
    var tsel = h("select", { "aria-label": "หัวข้อ", onchange: function () { topicFilter = +tsel.value; render(d); } }, h("option", { value: "0", text: "ทุกหัวข้อ" }));
    d.topics.forEach(function (t) { tsel.appendChild(h("option", { value: t.no, text: "หัวข้อ " + t.no })); });
    tsel.value = String(topicFilter);
    var list = d.clips.filter(function (c) { return (filter === "all" || c.state === filter) && (!topicFilter || c.topic === topicFilter); });
    var bulk = function (label, open) {
      var ids = list.filter(function (c) { return !!c.open !== open; }).map(function (c) { return c.id; });
      return h("button", { text: label + " (" + ids.length + ")", disabled: ids.length ? null : "", onclick: function () { api("/api/admin/open", { ids: ids, open: open }).then(load, oops); } });
    };
    add(h("h2", { text: "ท่อนที่คัดไว้" }));
    add(h("div", { class: "row" }, sel, tsel, h("span", { class: "muted", text: "แสดง " + list.length + " ท่อน" }), bulk("เปิดให้ตรวจทั้งหมดที่แสดง", true), bulk("ปิดทั้งหมดที่แสดง", false)));
    list.forEach(function (c) { add(clipBox(c, d)); });
    window.scrollTo(0, y);
  }

  function clipBox(c, d) {
    var media = h("div"), box = h("div", { class: "clip " + c.state });
    var listen = c.youtube_id
      ? h("a", { href: "https://youtu.be/" + c.youtube_id + "?t=" + Math.floor(c.start_ms / 1000), target: "_blank", rel: "noopener", text: "ฟังบน YouTube" })
      : h("button", { text: "▶ ฟัง", onclick: function () {
        if (media.firstChild) return;
        media.appendChild(h("audio", { controls: "", autoplay: "", src: "/api/admin/audio/" + c.id + "#t=" + c.start_ms / 1000 + "," + c.end_ms / 1000 }));
      } });
    box.appendChild(h("p", null, h("span", { class: "tag", text: ST[c.state] }), h("b", { text: (c.star ? "★ " : "") + "หัวข้อ " + c.topic + " · " + c.source_title }), " " + clock(c.start_ms) + "–" + clock(c.end_ms)));
    box.appendChild(h("p", { text: c.gist ? "สรุปโดย AI: " + c.gist + (c.form ? " (" + c.form + ")" : "") : "ไม่มีเรื่องย่อ" }));
    if (c.caution) box.appendChild(h("p", { class: "err", text: "ข้อควรระวัง: " + c.caution }));
    box.appendChild(h("details", null, h("summary", { text: "ตัวหนังสือที่ถอดไว้ · วัยที่เสนอ " + (c.age || "-") }), h("p", { text: c.transcript })));
    var stages = d.topics.some(function (t) { return t.no === c.topic && t.ask === "stages"; });
    if (c.reviews.length) {
      var t = h("table", null, h("tr", null, h("th", { text: "ผู้ตรวจ" }), h("th", { text: "โดยรวม" }), h("th", { text: "ตัวหนังสือ" }), h("th", { text: "ตรงหัวข้อ" }), h("th", { text: "วัย" }), h("th", { text: "เสี่ยงเข้าใจผิด" }), h("th", { text: "หมายเหตุ" })));
      c.reviews.forEach(function (r) {
        t.appendChild(h("tr", null, h("td", { text: r.code }), h("td", { text: L.verdict[r.verdict] }), h("td", { text: L.text_ok[r.text_ok] }), h("td", { text: stages ? "-" : L.topic_ok[r.topic_ok] }), h("td", { text: r.age.split(",").map(function (a) { return L.age[a] || a; }).join(", ") }), h("td", { text: L.risk[r.risk] }), h("td", { text: r.note })));
      });
      box.appendChild(h("div", { class: "scroll" }, t));
    }
    var note = h("input", { type: "text", placeholder: "เหตุผลหรือสิ่งที่ต้องแก้ (ไม่บังคับ)", "aria-label": "หมายเหตุผลตัดสิน" });
    if (c.decision) note.value = c.decision.note;
    var decide = function (v) { return function () { api("/api/admin/decide", { clip_id: c.id, verdict: v, note: note.value }).then(load, oops); }; };
    if (c.decision) box.appendChild(h("p", null, h("b", { text: "ผลตัดสิน: " + L.verdict[c.decision.verdict] })));
    box.appendChild(h("div", { class: "row" }, listen,
      h("button", { text: c.open ? "ปิดการตรวจ" : "เปิดให้ตรวจ", onclick: function () { api("/api/admin/open", { ids: [c.id], open: !c.open }).then(load, oops); } }),
      h("span", { class: "muted", text: "ตรวจแล้ว " + c.reviews.length + "/" + d.need })));
    box.appendChild(h("div", { class: "row" }, "ตัดสิน:", note, h("button", { text: "ใช้ได้", onclick: decide("use") }), h("button", { text: "ต้องแก้ก่อน", onclick: decide("fix") }), h("button", { text: "ไม่ใช้", onclick: decide("drop") }),
      c.decision ? h("button", { text: "ยกเลิกผลตัดสิน", onclick: decide(null) }) : null));
    box.appendChild(media);
    return box;
  }

  function reviewersBox(d) {
    var out = h("div"), code = h("input", { type: "text", placeholder: "เช่น Y1", "aria-label": "รหัสผู้ตรวจ" });
    var link = function (r) { out.textContent = ""; out.appendChild(h("p", { text: "ลิงก์ส่วนตัว แสดงครั้งเดียว ส่งให้เจ้าตัวทางไลน์ส่วนตัว" })); out.appendChild(h("code", { class: "link", text: r.link })); out.appendChild(h("button", { text: "โหลดรายชื่อใหม่", onclick: load })); };
    var t = h("table", null, h("tr", null, h("th", { text: "รหัส" }), h("th", { text: "ตรวจแล้ว" }), h("th", { text: "สถานะ" }), h("th")));
    d.reviewers.forEach(function (r) {
      var act = function (a, q) { return function () { if (!q || window.confirm(q)) api("/api/admin/reviewers/" + r.id + "/" + a, {}).then(a === "rotate" ? link : load, oops); }; };
      t.appendChild(h("tr", null, h("td", { text: r.code }), h("td", { text: r.done + " ท่อน" }), h("td", { text: r.active ? "ใช้งาน" : "ปิดลิงก์แล้ว" }),
        h("td", null, h("button", { text: "ออกลิงก์ใหม่", onclick: act("rotate", "ลิงก์เดิมของ " + r.code + " จะใช้ไม่ได้ทันที ยืนยันไหม") }), " ",
          r.active ? h("button", { text: "ปิดลิงก์", onclick: act("revoke", "ปิดลิงก์ของ " + r.code + " ใช่ไหม") }) : h("button", { text: "เปิดลิงก์", onclick: act("restore") }))));
    });
    return h("div", { class: "box" }, h("h2", { text: "ผู้ตรวจ" }), h("p", { class: "muted", text: "ใช้รหัสเท่านั้น ห้ามใส่ชื่อจริง ใครคือรหัสไหนให้จดไว้นอกระบบ" }), h("div", { class: "scroll" }, t),
      h("div", { class: "row" }, code, h("button", { text: "เพิ่มผู้ตรวจ", onclick: function () { api("/api/admin/reviewers", { code: code.value }).then(link, oops); } })), out);
  }

  function importBox() {
    var f = h("input", { type: "file", accept: ".json", "aria-label": "ไฟล์รายการท่อน" });
    return h("details", { class: "box" }, h("summary", { text: "นำเข้ารายการท่อน" }),
      h("p", { class: "muted", text: "ใช้ไฟล์ youth-clips.json หรือ life-stage-import.json จาก repo ส่วนตัว นำเข้าซ้ำได้ ความเห็นและผลตัดสินเดิมไม่หาย" }), f, " ",
      h("button", { text: "นำเข้า", onclick: function () {
        if (!f.files[0]) return;
        f.files[0].text().then(function (t) { try { return JSON.parse(t); } catch (e) { throw new Error("อ่านไฟล์ JSON ไม่ได้"); } })
          .then(function (j) { return api("/api/admin/import", j); }).then(function (r) { window.alert("นำเข้า " + r.clips + " ท่อนแล้ว"); load(); }).catch(oops);
      } }));
  }

  function save(d) {
    var out = { format: "youth-review/1", exported_at: new Date().toISOString(), clips: d.clips.map(function (c) {
      return { key: c.key, topic: c.topic, state: c.state, decision: c.decision, reviews: c.reviews };
    }) };
    var a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" })), download: "youth-review.json" });
    document.body.appendChild(a); a.click(); a.remove();
  }
  load();
})();
