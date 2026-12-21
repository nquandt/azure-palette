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

// Only one video plays: of the videos that are at least half on the screen, the one nearest
// to the middle of the screen. The others pause. No video plays while the live palette is open,
// or when the user asks for less motion.
(() => {
  const videos = [...document.querySelectorAll('video.clip')];
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    videos.forEach((v) => { v.controls = true; v.preload = 'none'; });
    return;
  }
  const seen = new Map();
  let current = null;
  const paletteOpen = () => !!window.palette?.isVisible?.();
  const pick = () => {
    if (paletteOpen() || document.hidden) {
      current?.pause();
      current = null;
      return;
    }
    const middle = innerHeight / 2;
    let best = null;
    let bestDistance = Infinity;
    for (const [v, ratio] of seen) {
      if (ratio < 0.5 || !v.offsetParent) continue;
      const r = v.getBoundingClientRect();
      const distance = Math.abs((r.top + r.bottom) / 2 - middle);
      if (distance < bestDistance) { best = v; bestDistance = distance; }
    }
    if (best === current) return;
    current?.pause();
    current = best;
    current?.play().catch(() => {});
  };
  let queued = false;
  addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; pick(); });
  }, { passive: true });
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) seen.set(e.target, e.intersectionRatio);
    pick();
  }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
  videos.forEach((v) => io.observe(v));
  document.addEventListener('visibilitychange', pick);
  // The palette sends no event when it opens or closes, so the page checks it.
  let wasOpen = false;
  setInterval(() => {
    const open = paletteOpen();
    if (open !== wasOpen) { wasOpen = open; pick(); }
  }, 250);
  // The Cards switcher changes the src of a video: it plays again only if it is the current one.
  window.siteVideoIsCurrent = (v) => v === current;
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
    if (!player.controls && window.siteVideoIsCurrent?.(player)) player.play().catch(() => {});
  };
  document.querySelectorAll('.switch [data-clip], .group[data-clip]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-try]')) return;
      show(el.dataset.clip);
    });
  });
})();

// Puts the store of the visitor's browser first. The HTML has Chrome first, which stays for
// Chrome, other Chromium browsers, phones and unknown browsers. Firefox gets the Firefox button
// first; Edge gets the Chrome Web Store button with an Edge label. Both buttons always show.
(() => {
  const chrome = document.querySelector('[data-store="chrome"]');
  const firefox = document.querySelector('[data-store="firefox"]');
  if (!chrome || !firefox) return;
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|Mobile/.test(ua)) return;
  if (/Firefox\//.test(ua)) {
    chrome.classList.remove('primary');
    firefox.classList.add('primary');
    chrome.before(firefox);
  } else if (/Edg\//.test(ua)) {
    chrome.textContent = 'Add to Edge';
  }
})();
