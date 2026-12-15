// Vanilla helpers for field shake and async button label swaps.

/**
 * Ghost-row exit for full-rebuild list renders: `container` already holds the
 * freshly rebuilt DOM (which no longer has the removed rows). This clones each
 * row that vanished from `rowsBeforeById` and appends it collapsing/fading
 * via the `.row-exit` keyframe (motion.css), then removes the clone. Without
 * this, a row disappears in the same instant the list rebuilds — a hard pop.
 * @param {HTMLElement} container
 * @param {Record<string, HTMLElement>} rowsBeforeById
 * @param {Set<string>} idsStillPresent
 */
export function appendExitingRows(container, rowsBeforeById, idsStillPresent) {
  Object.keys(rowsBeforeById).forEach(function (id) {
    if (idsStillPresent.has(id)) return;
    var ghost = rowsBeforeById[id].cloneNode(true);
    ghost.removeAttribute('data-todo-id');
    ghost.removeAttribute('data-wb-row-id');
    ghost.classList.add('row-exit');
    var done = function () {
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
    };
    ghost.addEventListener('animationend', done, { once: true });
    setTimeout(done, 500);
    container.appendChild(ghost);
  });
}

/**
 * «Copiado ✓» on the button that asked for the copy, for 1.2 s. motion.css draws the words over the label
 * (a span with the ✓ in its own element, so only the mark scales), so the button keeps its size and a redraw
 * is safe. Icon-only buttons are left alone.
 * @param {Element|null|undefined} el
 */
export function flashCopied(el) {
  const btn = el?.closest?.('button');
  if (!btn || !btn.textContent.trim()) return;
  clearTimeout(btn._copiedTimer);
  btn.querySelector('.copied-flash')?.remove();
  btn.setAttribute('data-copied', '');
  btn.insertAdjacentHTML('beforeend', '<span class="copied-flash" aria-hidden="true">Copiado <i>✓</i></span>');
  btn._copiedTimer = setTimeout(() => {
    btn.removeAttribute('data-copied');
    btn.querySelector('.copied-flash')?.remove();
  }, 1200);
}

export function prefersReducedMotion() {
  try {
    if (typeof document !== 'undefined' && document.documentElement
        && document.documentElement.classList.contains('motion-sobrio')) {
      return true;
    }
    var media = globalThis.matchMedia;
    if (!media && typeof window !== 'undefined') media = window.matchMedia;
    if (!media) return false;
    return media('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}


export function getReleaseVelocity(history, opts) {
  opts = opts || {};
  var axis = opts.axis === 'x' ? 'x' : 'y';
  var windowMs = opts.windowMs == null ? 100 : opts.windowMs;
  var list = Array.isArray(history) ? history : [];
  var now = opts.now != null
    ? opts.now
    : (list.length ? list[list.length - 1].t : 0);
  var samples = list.filter(function (p) {
    if (!p || typeof p.t !== 'number') return false;
    var age = now - p.t;
    return age >= 0 && age <= windowMs;
  });
  if (samples.length < 2) return 0;
  var a = samples[0];
  var b = samples[samples.length - 1];
  var dt = b.t - a.t;
  if (dt <= 0) return 0;
  var da = (Number(b[axis]) || 0) - (Number(a[axis]) || 0);
  return da / dt;
}

function keyframeEndValue(value) {
  if (Array.isArray(value)) return value[value.length - 1];
  return value;
}

export function springTo(el, keyframes, options) {
  if (!el || (typeof HTMLElement !== 'undefined' && !(el instanceof HTMLElement))
    || (typeof HTMLElement === 'undefined' && (!el.style || typeof el.style !== 'object'))) {
    return null;
  }
  options = options || {};
  var bounce = options.bounce == null ? 0 : options.bounce;
  var duration = options.duration == null ? 0.35 : options.duration;
  var kf = keyframes || {};

  if (prefersReducedMotion()) {
    Object.keys(kf).forEach(function (key) {
      var end = keyframeEndValue(kf[key]);
      if (end == null) return;
      if (key === 'opacity') {
        el.style.opacity = String(end);
      }
    });
    return {
      stop: function () {},
      finished: Promise.resolve(),
    };
  }

  // stiffness/damping/mass (from Feel.words) beat bounce/duration, which are a guess at the same spring.
  var animOpts = options.stiffness != null
    ? { type: 'spring', stiffness: options.stiffness, damping: options.damping, mass: options.mass == null ? 1 : options.mass }
    : { type: 'spring', bounce: bounce, duration: duration };
  if (options.velocity != null) animOpts.velocity = options.velocity;
  // `motion` is ~262 KB and nothing on the boot path animates, so it loads on
  // first use instead of riding the eager bundle. Callers keep the same
  // synchronous handle; only the first animation pays the load.
  // Motion's controls object is a thenable: returned bare from .then() the
  // promise adopts it and resolves to undefined, so box it.
  var controls = import('motion').then(function (mod) {
    return { c: mod.animate(el, kf, animOpts) };
  });
  return {
    stop: function () {
      controls.then(function (box) {
        try { box.c.stop(); } catch (_e) { void _e; }
      }, function () {});
    },
    finished: controls.then(function (box) { return box.c.finished; }),
  };
}

/**
 * Segmented control whose buttons are re-rendered on change: slide the new
 * active button from where the old one was (spring). `fromLeft` is the old
 * active button's viewport x, read before the re-render.
 */
export function flipSegThumb(seg, fromLeft) {
  var btn = seg && seg.querySelector('.tend-seg-btn.is-active');
  if (!btn || fromLeft == null) return;
  var dx = fromLeft - btn.getBoundingClientRect().left;
  if (Math.abs(dx) < 1) return;
  springTo(btn, { transform: ['translateX(' + dx + 'px)', 'translateX(0px)'] }, { bounce: 0.25, duration: 0.4 });
}

export function segActiveLeft(seg) {
  var btn = seg && seg.querySelector('.tend-seg-btn.is-active');
  return btn ? btn.getBoundingClientRect().left : null;
}

export function settlePasteSurface(el) {
  if (!el || typeof el.style !== 'object') return { stop: function () {}, finished: Promise.resolve() };
  if (prefersReducedMotion()) {
    el.style.opacity = '1';
    el.style.transform = '';
    return { stop: function () {}, finished: Promise.resolve() };
  }
  el.style.opacity = '0';
  return springTo(el, { opacity: [0, 1], transform: ['translateY(8px)', 'translateY(0)'] }, {
    bounce: 0,
    duration: 0.3,
  });
}

export function resolvePatientFieldIds(errorMessage, isFromLab) {
  var msg = String(errorMessage || '').toLowerCase();
  var ids = [];
  if (msg.indexOf('nombre') >= 0) {
    ids.push(isFromLab ? 'm-nombre' : 'm-nombre-manual');
  }
  if (msg.indexOf('edad') >= 0) {
    ids.push(isFromLab ? 'm-edad-num' : 'm-edad-num-manual');
  }
  if (msg.indexOf('servicio') >= 0 || msg.indexOf('área') >= 0 || msg.indexOf('area') >= 0) {
    ids.push('m-servicio');
    if (!isFromLab && (msg.indexOf('área') >= 0 || msg.indexOf('area') >= 0 || msg.indexOf('departamento') >= 0)) {
      ids.push('m-area');
    }
  }
  if (msg.indexOf('cuarto') >= 0 || msg.indexOf('cama') >= 0) {
    ids.push('m-cuarto', 'm-cama');
  }
  var seen = new Set();
  return ids.filter(function (id) {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function collectButtonLabelText(btn) {
  var parts = [];
  btn.childNodes.forEach(function (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      var t = n.textContent.replace(/\s+/g, ' ').trim();
      if (t) parts.push(t);
    }
  });
  return parts.join(' ');
}

function captureButtonLabel(btn, label) {
  var text = label.textContent.replace(/\s+/g, ' ').trim();
  if (text) return text;
  text = collectButtonLabelText(btn);
  if (text) return text;
  return String(btn.getAttribute('aria-label') || btn.title || '').trim();
}

function ensureButtonSpinner(btn) {
  var spin = btn.querySelector(':scope > .btn-spinner');
  if (spin) return spin;
  spin = document.createElement('span');
  spin.className = 'btn-spinner';
  spin.setAttribute('aria-hidden', 'true');
  btn.insertBefore(spin, btn.firstChild);
  return spin;
}

function removeButtonSpinner(btn) {
  var spin = btn.querySelector(':scope > .btn-spinner');
  if (spin) spin.remove();
}

function ensureButtonLabel(btn) {
  var existing = btn.querySelector(':scope > .btn-label');
  if (existing) return existing;
  var label = document.createElement('span');
  label.className = 'btn-label';
  var moved = false;
  Array.from(btn.childNodes).forEach(function (n) {
    if (n.nodeType === Node.TEXT_NODE && n.textContent.trim()) {
      label.appendChild(n);
      moved = true;
    }
  });
  if (!moved) {
    var text = collectButtonLabelText(btn);
    if (text) label.textContent = text;
  }
  btn.appendChild(label);
  return label;
}

function resetLabelMotion(label) {
  if (!label) return;
  if (label._uiMotionSwapHandler) {
    label.removeEventListener('transitionend', label._uiMotionSwapHandler);
    label._uiMotionSwapHandler = null;
  }
  label.classList.remove('ui-text-leaving', 'ui-text-entering');
}

function swapLabelText(label, nextText, options) {
  options = options || {};
  if (!label) return;
  nextText = String(nextText || '');
  resetLabelMotion(label);
  if (!options.force && label.textContent.replace(/\s+/g, ' ').trim() === nextText) return;
  if (prefersReducedMotion() || options.instant) {
    label.textContent = nextText;
    return;
  }
  label.classList.add('ui-text-leaving');
  var swapId = (label._uiMotionSwapId || 0) + 1;
  label._uiMotionSwapId = swapId;
  function onDone(ev) {
    if (ev.propertyName !== 'opacity') return;
    if (label._uiMotionSwapId !== swapId) return;
    label.removeEventListener('transitionend', onDone);
    label._uiMotionSwapHandler = null;
    label.textContent = nextText;
    label.classList.remove('ui-text-leaving');
    label.classList.add('ui-text-entering');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (label._uiMotionSwapId !== swapId) return;
        label.classList.remove('ui-text-entering');
      });
    });
  }
  label._uiMotionSwapHandler = onDone;
  label.addEventListener('transitionend', onDone);
}

/** Cancel in-flight close animation before re-opening the same modal backdrop. */
export function prepareModalBackdropOpen(backdropEl) {
  if (!backdropEl || !(backdropEl instanceof HTMLElement)) return;
  backdropEl._uiModalCloseGen = (backdropEl._uiModalCloseGen || 0) + 1;
  backdropEl.classList.remove('closing');
  backdropEl.setAttribute('aria-hidden', 'false');
  backdropEl.classList.add('open');
}

/**
 * Close a modal: state + callback first, then canvas-style exit motion (non-blocking).
 * @param {HTMLElement|null|undefined} backdropEl
 * @param {() => void} [done]
 */
export function closeModalAnimated(backdropEl, done) {
  if (!backdropEl || !(backdropEl instanceof HTMLElement)) {
    if (typeof done === 'function') done();
    return;
  }
  var closeGen = (backdropEl._uiModalCloseGen || 0) + 1;
  backdropEl._uiModalCloseGen = closeGen;
  backdropEl.setAttribute('aria-hidden', 'true');
  if (typeof done === 'function') done();

  if (!backdropEl.classList.contains('open')) {
    backdropEl.classList.remove('closing');
    return;
  }
  backdropEl.classList.remove('open');

  if (prefersReducedMotion()) {
    backdropEl.classList.remove('closing');
    return;
  }

  backdropEl.classList.add('closing');
  var settled = false;
  function settle() {
    if (settled) return;
    if (backdropEl._uiModalCloseGen !== closeGen) return;
    settled = true;
    backdropEl.removeEventListener('transitionend', onEnd);
    backdropEl.classList.remove('closing');
  }
  function onEnd(ev) {
    if (ev.target !== backdropEl) return;
    if (ev.propertyName !== 'opacity') return;
    settle();
  }
  backdropEl.addEventListener('transitionend', onEnd);
  setTimeout(settle, 220);
}

var OVERLAY_OUT_CLASS = 'overlay-anim-out';

function overlayMotionEls(backdropEl, opts) {
  var els = [backdropEl];
  if (opts && opts.panelEl instanceof HTMLElement) els.push(opts.panelEl);
  return els;
}

/** Cancela un cierre animado pendiente; llamar antes de re-mostrar el overlay. */
export function cancelOverlayClose(backdropEl, opts) {
  if (!backdropEl || !(backdropEl instanceof HTMLElement)) return;
  backdropEl._uiOverlayCloseId = (backdropEl._uiOverlayCloseId || 0) + 1;
  overlayMotionEls(backdropEl, opts).forEach(function (el) {
    el.classList.remove(OVERLAY_OUT_CLASS);
  });
  backdropEl.removeAttribute('aria-hidden');
}

/**
 * Cierre con motion para overlays de display/hidden directo (Tendencias, ⌘K).
 * aria-hidden inmediato; transición de salida (CSS .overlay-anim-out); hideFn al
 * terminar — ahí van display:none y la limpieza de DOM/charts, para que el
 * contenido no se vea vaciarse durante la salida.
 * @param {HTMLElement|null|undefined} backdropEl
 * @param {() => void} hideFn
 * @param {{ panelEl?: HTMLElement }} [opts] panel hermano (no hijo) del backdrop
 */
export function closeOverlayAnimated(backdropEl, hideFn, opts) {
  var hide = typeof hideFn === 'function' ? hideFn : function () {};
  if (!backdropEl || !(backdropEl instanceof HTMLElement)) {
    hide();
    return;
  }
  if (backdropEl.classList.contains(OVERLAY_OUT_CLASS)) return; // ya cerrando
  backdropEl.setAttribute('aria-hidden', 'true');
  var els = overlayMotionEls(backdropEl, opts);
  var notVisible = backdropEl.hidden || backdropEl.style.display === 'none';
  if (notVisible || prefersReducedMotion()) {
    els.forEach(function (el) {
      el.classList.remove(OVERLAY_OUT_CLASS);
    });
    hide();
    return;
  }
  var closeId = (backdropEl._uiOverlayCloseId || 0) + 1;
  backdropEl._uiOverlayCloseId = closeId;
  els.forEach(function (el) {
    el.classList.add(OVERLAY_OUT_CLASS);
  });
  var settled = false;
  function settle() {
    if (settled) return;
    settled = true;
    backdropEl.removeEventListener('transitionend', onEnd);
    if (backdropEl._uiOverlayCloseId !== closeId) return; // reabierto durante el cierre
    els.forEach(function (el) {
      el.classList.remove(OVERLAY_OUT_CLASS);
    });
    hide();
  }
  function onEnd(ev) {
    if (ev.target !== backdropEl) return;
    if (ev.propertyName !== 'opacity') return;
    settle();
  }
  backdropEl.addEventListener('transitionend', onEnd);
  setTimeout(settle, 220);
}

var _asyncElapsedTimers = new WeakMap();

function clearAsyncElapsed(btn) {
  var prev = _asyncElapsedTimers.get(btn);
  if (prev) {
    clearInterval(prev);
    _asyncElapsedTimers.delete(btn);
  }
}

function formatButtonElapsed(ms) {
  var sec = Math.max(0, ms / 1000);
  if (sec < 60) return sec.toFixed(0) + 's';
  return Math.floor(sec / 60) + 'm ' + Math.floor(sec % 60) + 's';
}

export function setAsyncButtonLoading(btn, loading, opts) {
  if (!btn) return;
  opts = opts || {};
  var loadingText = opts.loadingText || 'Procesando…';
  var label = ensureButtonLabel(btn);
  if (loading) {
    if (!btn.dataset.uiMotionDefaultLabel) {
      btn.dataset.uiMotionDefaultLabel = captureButtonLabel(btn, label);
    }
    btn.classList.add('loading');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (!prefersReducedMotion()) ensureButtonSpinner(btn);
    clearAsyncElapsed(btn);
    if (opts.showElapsed) {
      var started = Date.now();
      var paint = function () {
        if (!btn.isConnected) return clearAsyncElapsed(btn);
        swapLabelText(label, loadingText + ' · ' + formatButtonElapsed(Date.now() - started));
      };
      paint();
      _asyncElapsedTimers.set(btn, setInterval(paint, 250));
    } else {
      swapLabelText(label, loadingText);
    }
    return;
  }
  clearAsyncElapsed(btn);
  btn.classList.remove('loading');
  btn.removeAttribute('aria-busy');
  removeButtonSpinner(btn);
  if (!btn.dataset.rpcOffline) {
    btn.disabled = false;
    btn.removeAttribute('aria-disabled');
  }
  var restore = btn.dataset.uiMotionDefaultLabel || captureButtonLabel(btn, label);
  swapLabelText(label, restore, { instant: true, force: true });
  delete btn.dataset.uiMotionDefaultLabel;
}

// ── Quick motion helpers (animation board 2026-12-15) ─────────────────────────
// Same numbers as --dur-* and --ease-out in tokens.css. All are no-ops with reduced motion,
// without el.animate, or without an element: callers never branch on that.
export var MOTION_MS = { press: 100, fast: 120, normal: 160, slow: 200, roll: 400 };
export var EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

function canAnimate(el) {
  return !!el && typeof el.animate === 'function' && !prefersReducedMotion();
}

/** One WAAPI animation. Returns the Animation, or null when motion is off. */
export function animateEl(el, keyframes, ms, extra) {
  if (!canAnimate(el)) return null;
  return el.animate(keyframes, Object.assign({ duration: ms, easing: EASE_OUT, fill: 'backwards' }, extra || {}));
}

/** For scrollIntoView: JS `smooth` does not obey the system's reduced-motion setting by itself. */
export function scrollBehavior() {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

export function fadeIn(el, ms) {
  return animateEl(el, [{ opacity: 0 }, { opacity: 1 }], ms == null ? MOTION_MS.normal : ms);
}

/**
 * Rows arrive one after another (spot 1). Step 45 ms, rows 6+ share the last delay, so any list ends at
 * 5*45 + 160 = 385 ms (cap 400). Every row moves: a row left out shows at once, under rows still hidden.
 */
export function staggerIn(els, opts) {
  opts = opts || {};
  var step = opts.step == null ? 45 : opts.step;
  var ms = opts.ms == null ? MOTION_MS.normal : opts.ms;
  var maxSteps = opts.maxSteps == null ? 5 : opts.maxSteps;
  var list = Array.prototype.slice.call(els || []);
  list.forEach(function (el, i) {
    animateEl(el, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], ms, {
      delay: Math.min(i, maxSteps) * step,
    });
  });
  return list.length;
}

/**
 * A row that appears while the rows below it glide by transform (`glideFrom`): it fades in and rises 6 px.
 * No height here, because the glide already measured the final layout.
 */
export function riseIn(el, ms) {
  return animateEl(el, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], ms == null ? MOTION_MS.normal : ms, { fill: 'none' });
}

/**
 * Height 0 → natural, with a fade. The element is already in the DOM and visible. Click-driven (the layout
 * change falls inside 500 ms of the input, so the layout-shift metric does not count it).
 */
export function expandIn(el, ms) {
  if (!canAnimate(el)) return null;
  var h = el.offsetHeight;
  if (!h) return fadeIn(el, ms);
  var cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : {};
  var mb = cs.marginBottom || '0px';
  return animateEl(
    el,
    [
      { height: '0px', opacity: 0, marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', overflow: 'hidden' },
      { height: h + 'px', opacity: 1, marginBottom: mb, overflow: 'hidden' },
    ],
    ms == null ? MOTION_MS.normal : ms,
    { fill: 'none' }
  );
}

/** FLIP step 1: the viewport top of each element, keyed by the element. */
export function snapTops(els) {
  var m = new Map();
  Array.prototype.forEach.call(els || [], function (el) {
    m.set(el, el.getBoundingClientRect().top);
  });
  return m;
}

/** FLIP step 2: after the DOM moved, slide each element from where it was. */
export function glideFrom(before, ms) {
  if (!before) return;
  before.forEach(function (top, el) {
    if (!canAnimate(el) || !el.isConnected) return;
    if (el._glide) el._glide.cancel(); // `top` was read as drawn, so measure the new place without the old glide
    var d = top - el.getBoundingClientRect().top;
    if (Math.abs(d) < 1) return;
    el._glide = animateEl(el, [{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], ms == null ? MOTION_MS.slow : ms);
  });
}

/**
 * Height open/close for a block shown with `hidden`. `open` true: unhide + grow. false: shrink, then hide.
 * Left out: the other way from the last request. Asked again halfway, it goes on from the drawn height.
 */
export function toggleHeight(el, open, ms) {
  if (!el) return;
  var t = ms == null ? MOTION_MS.slow : ms;
  var run = el._toggleRun;
  if (open == null) open = el.hidden || !!(run && run.closing);
  if (run && run.closing && !open) return;
  var from = run ? { height: el.offsetHeight + 'px', opacity: typeof getComputedStyle === 'function' ? getComputedStyle(el).opacity : 1, overflow: 'hidden' } : null;
  el._toggleRun = null;
  if (run) run.a.cancel();
  if (open) el.hidden = false;
  else if (!canAnimate(el) || el.hidden) { el.hidden = true; return; }
  var full = { height: el.offsetHeight + 'px', opacity: 1, overflow: 'hidden' };
  var a = open
    ? (from ? animateEl(el, [from, full], t, { fill: 'none' }) : expandIn(el, t))
    : animateEl(el, [from || full, { height: '0px', opacity: 0, overflow: 'hidden' }], t, { fill: 'forwards' });
  if (!a) return;
  run = el._toggleRun = { a: a, closing: !open };
  a.finished.then(function () {
    if (el._toggleRun !== run) return;
    el._toggleRun = null;
    if (!open) { el.hidden = true; a.cancel(); }
  }, function () {});
}

/** Fade an element out (kept at opacity 0 until removed). Resolves at once with reduced motion. For table rows, which cannot close by height. */
export function fadeOutEl(el, ms) {
  var a = animateEl(el, [{ opacity: 1 }, { opacity: 0 }], ms == null ? MOTION_MS.fast : ms, { fill: 'forwards' });
  return a ? a.finished.then(function () {}, function () {}) : Promise.resolve();
}

/**
 * Take a window out of the page with a 120 ms fade. It stops being a window at once: no ids (a reopen builds
 * the same ones), no focus, no clicks, hidden from readers. Gone at once when motion is off.
 */
export function removeFaded(el) {
  if (!el || !el.parentNode) return;
  if (!canAnimate(el)) { el.remove(); return; }
  [el].concat(Array.from(el.querySelectorAll('[id]'))).forEach(function (x) { x.removeAttribute('id'); });
  el.removeAttribute('data-wb-confirm-backdrop');
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.style.pointerEvents = 'none';
  var from = Number(getComputedStyle(el).opacity);
  animateEl(el, [{ opacity: from }, { opacity: 0 }], MOTION_MS.fast, { fill: 'forwards' }).finished.then(
    function () { el.remove(); },
    function () { el.remove(); }
  );
}

/**
 * A delete is written and drawn at click time; only the picture takes time. `before` is the rows' tops read
 * before the redraw, `i` the removed index, `after` the rows now on screen: each one slides up from where
 * the row that used to sit there was. The removed row is already gone (no data waits on an animation).
 */
export function glideRowsAfterRemove(before, i, after) {
  var m = new Map();
  Array.prototype.forEach.call(after || [], function (el, j) {
    var top = before[j < i ? j : j + 1];
    if (top != null) m.set(el, top);
  });
  glideFrom(m, MOTION_MS.normal);
}

// Place of each char of a plain number, so digits pair by place value and the dot pairs only with a dot:
// integer digits count left of the separator (-1 units, -2 tens), the separator is 0, decimals count right (1, 2).
// A sign or < > prefix is its own place. Returns null for anything else (like "—"): those do not pair.
function placesOf(str) {
  var m = /^([<>≤≥~+\-−–]?)(\d*)([.,]?)(\d*)$/.exec(str);
  if (!m || !(m[2] || m[4])) return null;
  var out = [];
  if (m[1]) out.push([-1000, m[1]]);
  Array.from(m[2]).forEach(function (c, i) { out.push([i - m[2].length, c]); });
  if (m[3]) out.push([0, m[3]]);
  Array.from(m[4]).forEach(function (c, i) { out.push([i + 1, c]); });
  return out;
}

/** Pairs of {o, n}: old and new char of one place; o or n is undefined when the place exists on one side only. */
export function rollPlan(prev, next) {
  var a = placesOf(prev), b = placesOf(next);
  if (!a || !b) {
    return Array.from(prev).map(function (c) { return { o: c }; }).concat(Array.from(next).map(function (c) { return { n: c }; }));
  }
  var byPlace = new Map();
  a.forEach(function (e) { byPlace.set(e[0], { o: e[1] }); });
  b.forEach(function (e) { var r = byPlace.get(e[0]) || {}; r.n = e[1]; byPlace.set(e[0], r); });
  return Array.from(byPlace.keys()).sort(function (x, y) { return x - y; }).map(function (k) { return byPlace.get(k); });
}

/**
 * A number changes in place, like iOS `numericText` and an odometer. The true text is written first, so the box
 * has its final width at once. Digits pair by place value (see rollPlan). Each changed place gets a slot that
 * clips its own box: the new digit slides in from below while the old one slides out above, one full line apart,
 * so the two are never in the same place. The old digit is the slot's `::before` with empty alt text, so it is
 * never in the text or the accessible name. A place that only the old value has is an empty slot of no width: its
 * old digit leaves inside it (slide up, fade) while the neighbours close in. A place that only the new value has
 * enters late (invisible until the unit has moved off it).
 * The unit and the delta chip are moved back to where they were drawn with a transform and glide to their final
 * place from t = 0, in the same time as the digits (one `MOTION_MS.roll`), so no layout shift is drawn and there is
 * no gap that waits. Nothing glides after the roll. No count through values between. Nothing waits on it: a newer
 * roll, or a plain text write, replaces the slots, and a timer puts plain text back if an animation never reports done.
 */
function siblingRects(el) {
  var parent = el.parentNode;
  if (!parent || !parent.children) return [];
  return Array.prototype.filter.call(parent.children, function (c) { return c !== el && c.getBoundingClientRect; })
    .map(function (c) { var r = c.getBoundingClientRect(); return { el: c, left: r.left, top: r.top }; });
}

/** FLIP: the layout already changed; each sibling starts where it was drawn and glides (transform only). */
function flipSiblings(before, ms, ease) {
  before.forEach(function (b) {
    if (b.el._flip) b.el._flip.cancel();
    var r = b.el.getBoundingClientRect();
    var dx = b.left - r.left, dy = b.top - r.top;
    b.el._flip = dx || dy
      ? animateEl(b.el, [{ transform: 'translate(' + dx + 'px, ' + dy + 'px)' }, { transform: 'none' }], ms, { easing: ease })
      : null;
  });
}

export function rollText(el, oldText, newText, ms) {
  if (!el) return;
  var next = String(newText);
  var prev = String(oldText == null ? '' : oldText);
  var shifted = canAnimate(el) ? siblingRects(el) : [];
  el.textContent = next;
  if (!prev || prev === next || !canAnimate(el) || typeof document === 'undefined') return;
  var dur = ms || MOTION_MS.roll;
  var token = (el._rollToken = (el._rollToken || 0) + 1);
  var pending = [];
  // Not EASE_OUT: that curve is 85% done at 10% of the time, so the roll would look about 150 ms. No overshoot.
  var ease = 'cubic-bezier(0.45, 0, 0.2, 1)';
  var plan = rollPlan(prev, next);
  // Lost places have no width, so each ghost is offset (in ch) to its own old x: a run of lost places after a kept one
  // is 0, 1, 2 to the right; a leading run ends at the number's edge, so its last ghost is 0 and the others hang left.
  var lostAt = plan.map(function (pl, i) {
    if (pl.n !== undefined) return null;
    var a = i, b = i;
    while (a > 0 && plan[a - 1].n === undefined) a -= 1;
    while (b < plan.length - 1 && plan[b + 1].n === undefined) b += 1;
    var lead = !plan.slice(0, a).some(function (q) { return q.n !== undefined; });
    return lead ? i - b : i - a;
  });
  var seenKept = false;
  var kids = plan.map(function (pl, i) {
    if (pl.n !== undefined) seenKept = true;
    var slot = document.createElement('span');
    slot.className = 'roll-ch';
    if (pl.o === pl.n) {
      slot.textContent = pl.n;
      return slot;
    }
    slot.className = 'roll-ch roll-ch--slot' + (pl.n === undefined ? ' roll-ch--gone' + (seenKept ? '' : ' roll-ch--lead') : '');
    if (pl.n !== undefined) {
      var inner = document.createElement('span');
      inner.className = 'roll-in';
      inner.textContent = pl.n;
      slot.replaceChildren(inner);
      // A place the old value did not have waits (invisible) until the unit has glided off it.
      var late = pl.o === undefined;
      pending.push(animateEl(inner, late
        ? [{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'translateY(60%)', opacity: 0, offset: 0.45 }, { transform: 'none', opacity: 1 }]
        : [{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'none', opacity: 1 }], dur, { easing: ease }));
    }
    if (pl.o !== undefined) {
      slot.dataset.old = pl.o;
      if (lostAt[i] != null) slot.style.setProperty('--roll-x', lostAt[i]);
      // The old digit is the slot's ::before, driven by two registered custom properties on the slot itself.
      // (Animating the ::before directly needs a rendered slot; this works before the slot is in the page.)
      pending.push(animateEl(slot, [{ '--roll-y': '0%', '--roll-o': 1 }, { '--roll-y': '-100%', '--roll-o': 0 }], dur,
        { fill: 'forwards', easing: ease }));
    }
    return slot;
  });
  el.replaceChildren.apply(el, kids);
  flipSiblings(shifted, dur, ease);
  var settle = function () {
    if (el._rollToken !== token) return;
    el.textContent = next;
  };
  Promise.all(pending.map(function (a) { return a ? a.finished.catch(function () {}) : null; })).then(settle);
  setTimeout(settle, dur + 150);
}
