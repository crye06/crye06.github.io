// Freshline Cleaning Co. — small helpers, no libraries
(function () {
  // mobile menu
  var toggle = document.querySelector('.menu-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // quote forms: send people to our own thank-you page after submitting
  document.querySelectorAll('form[data-thanks]').forEach(function (form) {
    var next = form.querySelector('input[name="_next"]');
    if (next) next.value = new URL(form.getAttribute('data-thanks'), window.location.href).href;
    var url = form.querySelector('input[name="_url"]');
    if (url) url.value = window.location.href;
    var date = form.querySelector('input[type="date"]');
    if (date) date.min = new Date().toISOString().slice(0, 10);
    form.addEventListener('submit', function () {
      var btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Sending your request…'; }
    });
  });

  // before/after slider: drag the curved line (or use arrow keys on the hidden range input)
  var P = [[54, 0], [38, 38], [66, 64], [47, 100]];
  function bez(t, i) { var u = 1 - t; return u*u*u*P[0][i] + 3*u*u*t*P[1][i] + 3*u*t*t*P[2][i] + t*t*t*P[3][i]; }
  document.querySelectorAll('[data-split]').forEach(function (box) {
    var after = box.querySelector('.split-after');
    var g = box.querySelector('.swoosh-g');
    var handle = box.querySelector('.split-handle');
    var range = box.querySelector('.split-range');
    var mid = bez(0.5, 0);
    function set(pct) {
      pct = Math.max(2, Math.min(98, pct));
      var o = pct - mid, pts = [];
      for (var k = 0; k <= 30; k++) { var t = k / 30; pts.push((bez(t, 0) + o).toFixed(2) + '% ' + bez(t, 1).toFixed(2) + '%'); }
      var clip = 'polygon(' + pts.join(',') + ',100% 100%,100% 0%)';
      after.style.webkitClipPath = clip; after.style.clipPath = clip;
      if (g) g.setAttribute('transform', 'translate(' + (o * 0.8).toFixed(2) + ',0)');
      if (handle) handle.style.left = pct + '%';
      if (range) range.value = Math.round(pct);
    }
    function fromEvent(e) { var r = box.getBoundingClientRect(); set((e.clientX - r.left) / r.width * 100); }
    var dragging = false;
    box.addEventListener('pointerdown', function (e) { dragging = true; box.setPointerCapture && box.setPointerCapture(e.pointerId); fromEvent(e); });
    box.addEventListener('pointermove', function (e) { if (dragging) fromEvent(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { box.addEventListener(n, function () { dragging = false; }); });
    if (range) range.addEventListener('input', function () { set(+range.value); });
    set(mid);
  });
})();
