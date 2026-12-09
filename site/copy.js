// Copy buttons for the code blocks on this page. No network calls, no storage.
// Buttons ship with the `hidden` attribute, so a browser without JavaScript
// shows plain code blocks and no control that does nothing.
(function () {
  "use strict";
  var status = document.getElementById("copy-status");

  function announce(text) {
    if (status) status.textContent = text;
  }

  function fallbackCopy(code) {
    var range = document.createRange();
    range.selectNodeContents(code);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    return ok;
  }

  function mark(btn, text, state) {
    btn.textContent = text;
    btn.setAttribute("aria-label", text);
    btn.setAttribute("data-state", state);
    window.clearTimeout(btn._reset);
    btn._reset = window.setTimeout(function () {
      btn.textContent = "Copy";
      btn.setAttribute("aria-label", "Copy commands");
      btn.removeAttribute("data-state");
    }, 2000);
  }

  var buttons = document.querySelectorAll("button[data-copy]");
  Array.prototype.forEach.call(buttons, function (btn) {
    var code = document.getElementById(btn.getAttribute("data-copy"));
    if (!code) return;
    btn.hidden = false;
    btn.setAttribute("aria-label", "Copy commands");
    btn.addEventListener("click", function () {
      var text = code.textContent.trim();
      var done = function () {
        mark(btn, "Copied", "done");
        announce("Copied to clipboard");
      };
      var failed = function () {
        if (fallbackCopy(code)) {
          done();
        } else {
          mark(btn, "Select and copy", "fail");
          announce("Copy did not work. The commands are selected; press Ctrl+C or Command+C.");
        }
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, failed);
      } else {
        failed();
      }
    });
  });
})();
