"use strict";
// หน้าของผู้ตรวจ: ฟังเสียง อ่านตาม แตะบรรทัดที่ไม่ตรง
(function () {
  var app = document.getElementById("app");
  var token = (location.pathname.match(/^\/r\/([A-Za-z0-9_-]+)$/) || [])[1] || "";
  var cleanup = null;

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

  function show() {
    if (cleanup) { cleanup(); cleanup = null; }
    app.textContent = "";
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) app.appendChild(arguments[i]);
    window.scrollTo(0, 0);
  }

  function api(path, body) {
    var opt = { credentials: "same-origin", headers: {} };
    if (body) {
      opt.method = "POST";
      opt.headers["Content-Type"] = "application/json";
      opt.body = JSON.stringify(body);
    }
    return fetch(path, opt).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401 && path !== "/api/login") { loginView(); throw new Error("login"); }
        if (!res.ok) { var e = new Error(data.message || "ระบบขัดข้อง ลองใหม่อีกครั้ง"); e.shown = true; throw e; }
        return data;
      });
    });
  }

  function clock(ms) {
    var s = Math.floor(ms / 1000), m = Math.floor(s / 60), hh = Math.floor(m / 60);
    var two = function (n) { return (n < 10 ? "0" : "") + n; };
    return (hh ? hh + ":" + two(m % 60) : (m % 60)) + ":" + two(s % 60);
  }

  // ---------------------------------------------------------- ใส่รหัสผ่าน
  function loginView() {
    var err = h("p", { class: "err", role: "alert" });
    var pw = h("input", { type: "password", autocomplete: "current-password", "aria-label": "รหัสผ่าน" });
    var btn = h("button", { class: "primary wide", type: "submit", text: "เข้าใช้งาน" });
    var form = h("form", {
      onsubmit: function (ev) {
        ev.preventDefault();
        if (!pw.value) { err.textContent = "กรุณาพิมพ์รหัสผ่านก่อน"; return; }
        btn.disabled = true; err.textContent = "";
        api("/api/login", { token: token, password: pw.value })
          .then(listView)
          .catch(function (e) { err.textContent = e.message; })
          .then(function () { btn.disabled = false; });
      },
    },
      h("p", { text: "พิมพ์รหัสผ่านที่ได้รับจากผู้ประสานงาน" }),
      pw,
      h("label", { class: "check" },
        h("input", { type: "checkbox", onchange: function (ev) { pw.type = ev.target.checked ? "text" : "password"; } }),
        "แสดงรหัสที่พิมพ์"),
      err, btn);
    show(h("h1", { text: "ฟังตรวจบทถอดเสียง" }), form);
  }

  // ---------------------------------------------------------- รายการตอน
  function statusText(ep) {
    if (ep.status === "assigned") return "ยังไม่ได้เริ่มฟัง";
    if (ep.status === "listening") return "ฟังค้างไว้ที่นาที " + clock(ep.position_ms);
    return "";
  }

  function logout() {
    if (!window.confirm("ออกจากระบบใช่ไหม? ครั้งหน้าต้องเปิดลิงก์เดิมแล้วพิมพ์รหัสผ่านอีกครั้ง")) return;
    api("/api/logout", {}).then(loginView, loginView);
  }

  function listView() {
    return api("/api/me").then(function (me) {
      var nodes = [
        h("div", { class: "topbar" },
          h("span", { class: "who", text: "เข้าใช้ในชื่อ " + me.code }),
          h("a", { class: "tb", href: "/", text: "วิธีใช้" }),
          h("button", { class: "tb", text: "ออกจากระบบ", onclick: logout })),
        h("h1", { text: "ตอนที่ท่านรับตรวจ" })];
      if (!me.episodes.length) nodes.push(h("p", { class: "hint", text: "ยังไม่มีตอนที่มอบให้ตรวจ กรุณารอผู้ประสานงานแจ้งอีกครั้ง" }));
      me.episodes.forEach(function (ep) {
        var done = ep.status !== "assigned" && ep.status !== "listening";
        nodes.push(h("button", { class: "card" + (done ? " done" : ""), onclick: function () { playerView(ep.no); } },
          h("span", { class: "no", text: "ตอนที่ " + ep.no + " " }),
          h("span", { text: ep.title || "" }),
          ep.text_source === "old" ? h("span", { class: "badge", text: "มีบทถอดเดิม ปี 2563 ตรวจได้เร็ว" }) : null,
          h("span", { class: "st lines", text: ep.segments + " บรรทัด" + (ep.duration_ms ? " · ยาว " + Math.round(ep.duration_ms / 60000) + " นาที" : "") }),
          done ? h("span", { class: "st ok", text: "✓ ฟังจบแล้ว ขอบพระคุณ" }) : h("span", { class: "st", text: statusText(ep) }),
          ep.marks ? h("span", { class: "st", text: "แตะบรรทัดที่ไม่ตรงไว้ " + ep.marks + " บรรทัด" }) : null));
      });
      nodes.push(h("a", { class: "help", href: "/", text: "อ่านวิธีใช้งาน" }));
      nodes.push(h("button", { class: "plain wide logout", text: "ออกจากระบบ", onclick: logout }));
      show.apply(null, nodes);
    }).catch(function (e) { if (e.shown) show(h("p", { class: "err", text: e.message })); });
  }

  // ---------------------------------------------------------- ฟังและตรวจ
  function playerView(no) {
    api("/api/episode/" + no).then(function (ep) {
      var open = ep.status === "assigned" || ep.status === "listening" || ep.status === "listened";
      var audio = new Audio();
      audio.preload = "metadata";
      audio.src = "/api/audio/" + no;
      var resumed = false, activeIdx = -1, lastSaved = 0, lastTouch = 0, rows = [];

      var msg = h("p", { class: "err", role: "alert" });
      var playBtn = h("button", { class: "primary play", text: "▶ เล่น", onclick: function () {
        if (audio.paused) audio.play().catch(function () { msg.textContent = "เล่นเสียงไม่ได้ กรุณาลองกดอีกครั้ง หรือแจ้งผู้ประสานงาน"; });
        else audio.pause();
      } });
      var backBtn = h("button", { text: "⏪ ย้อน 10 วินาที", onclick: function () { audio.currentTime = Math.max(0, audio.currentTime - 10); } });
      var time = h("div", { class: "time", text: "0:00" });
      var prog = h("progress", { max: "1000", value: "0" });

      function save(force) {
        var now = Date.now();
        if (!force && now - lastSaved < 15000) return;
        lastSaved = now;
        api("/api/progress", { episode_no: no, position_ms: Math.floor(audio.currentTime * 1000) }).catch(function () {});
      }

      function findIdx(ms) {
        var lo = 0, hi = ep.segments.length - 1, ans = -1;
        while (lo <= hi) { var mid = (lo + hi) >> 1; if (ep.segments[mid].s <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
        return ans;
      }

      audio.addEventListener("loadedmetadata", function () {
        if (!resumed && ep.position_ms > 3000 && ep.status === "listening") audio.currentTime = ep.position_ms / 1000 - 3;
        resumed = true;
      });
      audio.addEventListener("play", function () { playBtn.textContent = "⏸ หยุดชั่วคราว"; msg.textContent = ""; });
      audio.addEventListener("pause", function () { playBtn.textContent = "▶ เล่นต่อ"; save(true); });
      audio.addEventListener("error", function () { msg.textContent = "เปิดเสียงตอนนี้ไม่ได้ กรุณาแจ้งผู้ประสานงาน"; });
      audio.addEventListener("timeupdate", function () {
        var ms = audio.currentTime * 1000, total = (audio.duration || 0) * 1000 || ep.duration_ms || 0;
        time.textContent = clock(ms) + (total ? " / " + clock(total) : "");
        if (total) prog.value = Math.floor((ms / total) * 1000);
        var i = findIdx(ms);
        if (i !== activeIdx) {
          if (rows[activeIdx]) rows[activeIdx].classList.remove("now");
          activeIdx = i;
          if (rows[i]) {
            rows[i].classList.add("now");
            if (Date.now() - lastTouch > 5000) rows[i].scrollIntoView({ block: "center", behavior: "smooth" });
          }
        }
        if (!audio.paused) save(false);
      });
      var touched = function () { lastTouch = Date.now(); };
      window.addEventListener("touchmove", touched, { passive: true });
      window.addEventListener("wheel", touched, { passive: true });

      var list = h("div", {});
      ep.segments.forEach(function (sg, i) {
        var saved = h("span", { class: "saved" });
        // ใส่ข้อความเดิมของบรรทัดไว้ให้ ผู้ตรวจแก้เฉพาะคำที่ผิดได้เลย ไม่ต้องพิมพ์ใหม่ทั้งประโยค
        var note = h("textarea", { rows: "4", maxlength: "2000", "aria-label": "แก้ตัวหนังสือให้ตรงกับเสียง" });
        note.value = sg.note || sg.t;
        if (!open) note.readOnly = true;
        var lastSent = sg.note || "";
        var saveNote = function () {
          // ถ้าไม่ได้แก้อะไร ไม่เก็บข้อความ (เหลือแค่การแจ้งว่าบรรทัดนี้ไม่ตรง)
          var v = note.value.replace(/\s+/g, " ").trim();
          if (v === sg.t) v = "";
          if (v === lastSent) { saved.textContent = v ? "✓ บันทึกแล้ว" : "ยังไม่ได้แก้คำ"; return; }
          api("/api/mark", { segment_id: sg.id, on: true, note: v })
            .then(function () { lastSent = v; saved.textContent = v ? "✓ บันทึกแล้ว" : "ยังไม่ได้แก้คำ"; })
            .catch(function (e) { if (e.shown) msg.textContent = e.message; });
        };
        // กันลืมกดบันทึก: บันทึกให้เองเมื่อแตะออกจากช่อง
        note.addEventListener("change", function () { if (open && row.classList.contains("marked")) saveNote(); });
        note.addEventListener("input", function () { saved.textContent = ""; });
        var setMark = function (on) {
          row.classList.toggle("marked", on);
          saved.textContent = "";
          if (!on) { note.value = sg.t; lastSent = ""; }
          api("/api/mark", { segment_id: sg.id, on: on }).catch(function (e) {
            row.classList.toggle("marked", !on);
            if (e.shown) msg.textContent = e.message;
          });
        };
        var row = h("div", { class: "seg" + (sg.marked ? " marked" : "") },
          h("button", { class: "txt", disabled: !open, onclick: function () {
            var on = !row.classList.contains("marked");
            // มีคำที่แก้ไว้แล้ว: ไม่ยกเลิกด้วยการแตะพลาด ต้องกดปุ่มยกเลิกเอง
            if (!on && (lastSent || note.value.replace(/\s+/g, " ").trim() !== sg.t)) {
              saved.textContent = "มีคำที่แก้ไว้ ถ้าจะยกเลิก กดปุ่ม “ยกเลิกบรรทัดนี้”";
              return;
            }
            setMark(on);
          } },
            h("span", { class: "tm", text: clock(sg.s) }),
            h("span", { class: "flag", text: "✗ ไม่ตรงกับเสียง" }),
            h("span", { text: sg.t })),
          h("div", { class: "extra" },
            h("p", { class: "lbl", text: open ? "ถ้าทราบคำที่ถูก แก้ในช่องนี้ได้เลย (ไม่แก้ก็ได้)" : "คำที่ท่านแก้ไว้" }),
            note,
            h("div", { class: "row" },
              h("button", { class: "plain", text: "🔊 ฟังบรรทัดนี้อีกครั้ง", onclick: function () {
                audio.currentTime = Math.max(0, sg.s / 1000 - 1);
                audio.play().catch(function () {});
              } }),
              open ? h("button", { class: "plain", text: "บันทึกคำที่แก้", onclick: saveNote }) : null,
              open ? h("button", { class: "plain", text: "ยกเลิกบรรทัดนี้", onclick: function () { setMark(false); } }) : null,
              saved)));
        rows[i] = row;
        list.appendChild(row);
      });

      var bar = h("div", { class: "bar" }, h("div", { class: "in" }, msg, time, prog, h("div", { class: "btns" }, backBtn, playBtn)));
      var doneBtn = h("button", { class: "primary wide", text: "ฟังจบตอนนี้แล้ว", onclick: function () {
        audio.pause();
        api("/api/done", { episode_no: no }).then(listView).catch(function (e) { if (e.shown) msg.textContent = e.message; });
      } });


      show(
        h("div", { class: "top" }, h("button", { class: "plain", text: "← กลับ", onclick: listView })),
        h("h2", { text: "ตอนที่ " + ep.no + " " + (ep.title || "") }),
        h("p", { class: "hint", text: open
          ? "กดปุ่ม “เล่น” ด้านล่าง แล้วอ่านตามเสียง ถ้าบรรทัดไหนตัวหนังสือไม่ตรงกับเสียง ให้แตะที่บรรทัดนั้นหนึ่งครั้ง บรรทัดจะเป็นสีแดง"
          : "ตอนนี้ปิดการตรวจแล้ว ท่านยังเปิดฟังและอ่านได้" }),
        list,
        open && ep.status !== "listened" ? doneBtn : null,
        bar);
      // ต้องตั้งหลัง show() เพราะ show() จะเรียกตัวเก็บกวาดของหน้าก่อนหน้า
      cleanup = function () {
        save(true);
        audio.pause(); audio.removeAttribute("src"); audio.load();
        window.removeEventListener("touchmove", touched);
        window.removeEventListener("wheel", touched);
      };
      // เว้นที่ท้ายหน้าเท่าความสูงแถบควบคุม ปุ่มท้ายรายการจะได้ไม่ถูกบัง
      var fit = function () { app.style.paddingBottom = bar.offsetHeight + 32 + "px"; };
      fit();
      window.addEventListener("resize", fit);
      var prev = cleanup;
      cleanup = function () { prev(); window.removeEventListener("resize", fit); app.style.paddingBottom = ""; };
    }).catch(function (e) { if (e.shown) show(h("p", { class: "err", text: e.message }), h("button", { text: "← กลับ", onclick: listView })); });
  }

  if (!token) { show(h("p", { class: "err", text: "ลิงก์ไม่ถูกต้อง" })); return; }
  fetch("/api/me", { credentials: "same-origin" }).then(function (r) { if (r.ok) listView(); else loginView(); }).catch(loginView);
})();
