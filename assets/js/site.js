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

  // draw the hero "fresh line" once on load
  var split = document.querySelector('.split[data-animate]');
  if (split) split.classList.add('is-animated');
})();
