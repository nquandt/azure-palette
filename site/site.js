// Shows the demo log when the palette does something (open a page, call ARM, copy).
// The harness writes the lines into #log; nothing goes to Azure.
(() => {
  const panel = document.getElementById('log-panel');
  const log = document.getElementById('log');
  if (!panel || !log) return;
  let closed = false;
  new MutationObserver(() => {
    if (!closed && log.textContent) panel.classList.add('on');
  }).observe(log, { childList: true, characterData: true, subtree: true });
  panel.querySelector('button')?.addEventListener('click', () => {
    closed = true;
    panel.classList.remove('on');
  });
})();

// The videos play only while they are on the screen, and not when the user asks for less motion.
(() => {
  const videos = document.querySelectorAll('video.clip, .film video');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    videos.forEach((v) => { v.controls = true; v.preload = 'none'; });
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target;
      if (e.isIntersecting) v.play().catch(() => {});
      else v.pause();
    }
  }, { threshold: 0.4 });
  videos.forEach((v) => io.observe(v));
})();

// The hero search field opens the live palette with the typed text.
// It clicks a hidden element with data-try; the demo (demo/palette.js) handles that click.
(() => {
  const input = document.getElementById('hero-input');
  const trigger = document.getElementById('hero-try');
  if (!input || !trigger) return;
  if (matchMedia("(max-width: 520px)").matches) input.placeholder = "Search 344 resources…";
  const open = () => {
    trigger.dataset.try = input.value;
    input.value = '';
    input.blur();
    trigger.click();
  };
  input.addEventListener('click', open);
  input.addEventListener('input', open);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
})();

// Cards: a switch button, or a click on a card group (not on a query), shows its clip.
(() => {
  const player = document.getElementById('card-clip');
  if (!player) return;
  const show = (name) => {
    document.querySelectorAll('.switch [data-clip]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.clip === name)));
    player.poster = `media/clips/${name}.jpg`;
    player.src = `media/clips/${name}.mp4`;
    if (!player.controls) player.play().catch(() => {});
  };
  document.querySelectorAll('.switch [data-clip], .group[data-clip]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-try]')) return;
      show(el.dataset.clip);
    });
  });
})();
