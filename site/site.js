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

// The clips play only while they are on the screen.
(() => {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target;
      if (e.isIntersecting) v.play().catch(() => {});
      else v.pause();
    }
  }, { threshold: 0.4 });
  document.querySelectorAll('video.clip').forEach((v) => io.observe(v));
})();

// Cards: a click on a card (not on a "try" button) shows its clip in the player.
(() => {
  const player = document.getElementById('card-clip');
  if (!player) return;
  document.querySelectorAll('.cards .card[data-clip]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-try]')) return;
      const name = card.dataset.clip;
      document.querySelectorAll('.cards .card').forEach((c) => c.classList.toggle('selected', c === card));
      player.poster = `media/clips/${name}.jpg`;
      player.src = `media/clips/${name}.mp4`;
      player.play().catch(() => {});
    });
  });
})();
