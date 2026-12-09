// Shared terminal helpers for the film scenes (injected by demo/tools/build-film.mjs).
// Everything is computed from data attributes and fixed geometry, never from
// layout or clock time, so every frame renders the same on every seek.
window.TwinTerm = function (root, opts) {
  opts = opts || {};
  var G = { x: 110, y: 96, chrome: 46, padX: 40, padTop: 18, LH: 37, CW: 15.6, visible: 20 };
  var stage = root.querySelector(".stage");
  var pages = Array.prototype.slice.call(root.querySelectorAll(".page"));
  var freezes = opts.freezes || []; // [[start, end]] in which autoscroll waits
  var scrolls = pages.map(function () { return [{ t: 0, y: 0 }]; });

  function frozen(t) {
    for (var i = 0; i < freezes.length; i++) if (t >= freezes[i][0] && t < freezes[i][1]) return freezes[i][1];
    return null;
  }

  function scrollAt(pi, t) {
    var y = 0;
    scrolls[pi].forEach(function (s) { if (s.t <= t) y = s.y; });
    return y;
  }

  function key(name) {
    var el = root.querySelector('[data-key="' + name + '"]');
    if (!el) throw new Error("no key row " + name);
    var page = el.closest(".page");
    return { el: el, page: +page.dataset.page, row: +el.dataset.row, rows: +el.dataset.rows, t: +el.dataset.t };
  }

  function rowsOf(pi, from, count) {
    return Array.prototype.slice.call(pages[pi].querySelectorAll(".row")).filter(function (r) {
      var n = +r.dataset.row;
      return n >= from && n < from + count;
    });
  }

  function build(tl) {
    tl.set(stage, { x: 0, y: 0, scale: 1, transformOrigin: "0 0" }, 0);
    pages.forEach(function (p, pi) {
      var t0 = +p.dataset.t0;
      var next = pages[pi + 1];
      if (pi > 0) tl.fromTo(p, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01 }, t0);
      if (next) tl.to(p, { autoAlpha: 0, duration: 0.01 }, +next.dataset.t0 - 0.01);
      tl.set(p, { y: 0 }, 0);
      var rows = Array.prototype.slice.call(p.querySelectorAll(".row"));
      rows.forEach(function (r) {
        var t = +r.dataset.t;
        if (r.dataset.cmd !== undefined) {
          tl.fromTo(r, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 0.32, ease: "power2.out" }, t + 0.12 * +r.dataset.cmd);
        } else {
          tl.fromTo(r, { opacity: 0 }, { opacity: 1, duration: 0.05, ease: "none" }, t);
        }
      });
      // autoscroll: keep the newest row inside the window
      var times = rows.map(function (r) { return +r.dataset.t; }).filter(function (t, i, a) { return a.indexOf(t) === i; }).sort(function (a, b) { return a - b; });
      var cur = 0;
      var pending = null;
      function apply(at, need) {
        if (need <= cur) return;
        cur = need;
        tl.to(p, { y: -need * G.LH, duration: 0.22, ease: "power2.out" }, at);
        scrolls[pi].push({ t: at + 0.22, y: -need * G.LH });
      }
      times.forEach(function (t) {
        var maxRow = 0;
        rows.forEach(function (r) { if (+r.dataset.t <= t) maxRow = Math.max(maxRow, +r.dataset.row); });
        var need = Math.max(0, maxRow + 1 - G.visible);
        var f = frozen(t);
        if (f !== null) pending = { at: f, need: Math.max(need, pending ? pending.need : 0) };
        else {
          if (pending && pending.at <= t) { apply(pending.at, pending.need); pending = null; }
          apply(t, need);
        }
      });
      if (pending) apply(pending.at, pending.need);
    });
  }

  /** Camera move so that rows [row, row+rows) and columns [col0, col1) sit at (cx, cy) of the frame. */
  function focus(tl, at, dur, o) {
    var s = o.scale || 1;
    var px = G.x + G.padX + ((o.col0 + o.col1) / 2) * G.CW;
    var py = G.y + G.chrome + G.padTop + (o.row + (o.rows || 1) / 2) * G.LH + scrollAt(o.page || 0, at + dur);
    var cx = o.cx === undefined ? 960 : o.cx;
    var cy = o.cy === undefined ? 520 : o.cy;
    tl.to(stage, { x: cx - s * px, y: cy - s * py, scale: s, duration: dur, ease: o.ease || "power2.inOut" }, at);
  }

  function wide(tl, at, dur, ease) {
    tl.to(stage, { x: 0, y: 0, scale: 1, duration: dur, ease: ease || "power2.inOut" }, at);
  }

  /** Dim every row of a page except the kept ones, then restore. */
  function dim(tl, at, until, pi, keep, amount) {
    var others = Array.prototype.slice.call(pages[pi].querySelectorAll(".row")).filter(function (r) { return keep.indexOf(+r.dataset.row) < 0; }).map(function (r) { return r.firstElementChild; });
    tl.fromTo(others, { opacity: 1 }, { opacity: amount === undefined ? 0.28 : amount, duration: 0.35, ease: "power2.out", immediateRender: false }, at);
    tl.to(others, { opacity: 1, duration: 0.3, ease: "power2.inOut" }, until);
  }

  function mark(tl, at, selector, stagger) {
    var els = root.querySelectorAll(selector);
    tl.fromTo(els, { backgroundSize: "0% 86%" }, { backgroundSize: "100% 86%", duration: 0.4, ease: "power3.out", stagger: stagger || 0.2, immediateRender: false }, at);
  }

  /** Count-up rows, one text value per frame (deterministic on any seek). */
  function count(tl, at, el, from, to, dur, fmt) {
    fmt = fmt || function (v) { return String(Math.round(v)); };
    var frames = Math.max(1, Math.round(dur * 30));
    var ease = gsap.parseEase("power2.out");
    tl.set(el, { textContent: fmt(from) }, 0);
    for (var f = 0; f <= frames; f++) tl.set(el, { textContent: fmt(from + (to - from) * ease(f / frames)) }, at + (dur * f) / frames);
  }

  return { G: G, key: key, rowsOf: rowsOf, build: build, focus: focus, wide: wide, dim: dim, mark: mark, count: count, scrollAt: scrollAt };
};
