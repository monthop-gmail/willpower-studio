"use strict";
// ถ้าเปิดหน้านี้มาจากหน้าตรวจ ให้มีปุ่มกลับ
(function () {
  var b = document.getElementById("back");
  if (b && history.length > 1 && document.referrer.indexOf(location.origin + "/r/") === 0) {
    b.hidden = false;
    b.addEventListener("click", function () { history.back(); });
  }
})();
