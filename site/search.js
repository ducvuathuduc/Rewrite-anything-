// "Find a page": filters the links of this page's sidebar (every docs page plus the
// headings of the current page). No network calls, no storage. The toggle ships with
// the `hidden` attribute, so without JavaScript there is no control that does nothing.
(function () {
  "use strict";
  var toggle = document.querySelector("[data-search-toggle]");
  var panel = document.getElementById("search");
  if (!toggle || !panel) return;
  var input = panel.querySelector("input");
  var list = panel.querySelector(".search-results");
  var empty = panel.querySelector(".search-empty");

  var seen = {};
  var items = [];
  Array.prototype.forEach.call(document.querySelectorAll(".side a[href]"), function (a) {
    var href = a.getAttribute("href");
    var text = a.textContent.replace(/\s+/g, " ").trim();
    if (!text || seen[href]) return;
    seen[href] = true;
    var inToc = !!a.closest(".nav-toc");
    items.push({ href: href, text: text, kind: inToc ? "Section" : "Page" });
  });

  function render() {
    var q = input.value.trim().toLowerCase();
    list.textContent = "";
    var shown = 0;
    items.forEach(function (it) {
      if (q && it.text.toLowerCase().indexOf(q) < 0) return;
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.href = it.href;
      a.textContent = it.text;
      var tag = document.createElement("small");
      tag.textContent = it.kind;
      a.appendChild(tag);
      a.addEventListener("click", close);
      li.appendChild(a);
      list.appendChild(li);
      shown++;
    });
    empty.hidden = shown !== 0;
  }

  function open() {
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    input.value = "";
    render();
    input.focus();
  }

  function close() {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }

  toggle.hidden = false;
  toggle.addEventListener("click", function () {
    if (panel.hidden) open();
    else close();
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      var first = list.querySelector("a");
      if (first) {
        e.preventDefault();
        close();
        window.location.href = first.href;
      }
    }
  });
  panel.addEventListener("click", function (e) {
    if (e.target === panel) close();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) {
      close();
      toggle.focus();
    } else if (e.key === "/" && panel.hidden && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      open();
    }
  });
})();
