// Theme toggle for the Homepage and the Docs_Site (Requirements 24.7, 27.2, 27.3, 27.6).
// Load in <head> with <script src="theme.js"></script>, no defer: it sets
// data-theme on <html> before first paint, so a stored light choice never flashes dark.
// Dark is the default and the OS colour-scheme setting is ignored on purpose.
// Toggle buttons ship with the `hidden` attribute and carry `data-theme-toggle`;
// without JavaScript they stay hidden and the page stays dark.
// A <button> fires click for a mouse click, a tap, Enter and Space.
(function () {
  "use strict";
  var KEY = "twinport-theme";
  var root = document.documentElement;

  function valid(v) {
    return v === "light" || v === "dark";
  }

  function stored() {
    try {
      var v = window.localStorage.getItem(KEY);
      return valid(v) ? v : null;
    } catch (e) {
      return null;
    }
  }

  function store(v) {
    try {
      window.localStorage.setItem(KEY, v);
    } catch (e) {
      // Storage blocked: the choice still applies to this page.
    }
  }

  function current() {
    return root.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function label(btn) {
    var text = current() === "light" ? "Switch to dark theme" : "Switch to light theme";
    btn.setAttribute("aria-label", text);
    btn.setAttribute("title", text);
  }

  function apply(theme) {
    root.setAttribute("data-theme", theme);
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < buttons.length; i++) label(buttons[i]);
  }

  apply(stored() || "dark");

  function wire() {
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      if (btn.getAttribute("data-theme-ready")) continue;
      btn.setAttribute("data-theme-ready", "1");
      btn.hidden = false;
      label(btn);
      btn.addEventListener("click", function () {
        var next = current() === "light" ? "dark" : "light";
        apply(next);
        store(next);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }

  // Keep other open tabs of the site in step.
  window.addEventListener("storage", function (e) {
    if (e.key === KEY && valid(e.newValue)) apply(e.newValue);
  });
})();
