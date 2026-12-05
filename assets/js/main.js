/* =========================================================
   BOUCLE — interactions
   - Rendu temps réel du banc (longueur + couleur) sur canvas
   - Panier (localStorage) + tiroir
   - Parallax des éclats de matière, révélations au scroll
   - Vue éclatée de l'emboîtement pilotée par le scroll
   ========================================================= */
(() => {
  'use strict';

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Catalogue (à brancher sur le back-office) ---------- */
  const COLORS = {
    azur:  { name: 'Bleu Azur',  target: null },
    lagon: { name: 'Vert Lagon', target: [44, 146, 126], gamma: 1 },
    dune:  { name: 'Sable Dune', target: [206, 172, 138], gamma: .72 },
  };
  const SIZES = {
    120: { price: 490, eco: 4.8, kg: 14, seats: 2 },
    160: { price: 590, eco: 6.0, kg: 18, seats: 3 },
    200: { price: 690, eco: 7.2, kg: 22, seats: 4 },
  };
  const DEPTH = 38, HEIGHT = 42, CAP_GRAMS = 2.5;

  // l'espace fine insécable (U+202F) n'existe pas dans toutes les fontes : on la remplace
  const nf = opts => {
    const f = new Intl.NumberFormat('fr-FR', opts);
    return { format: n => f.format(n).replace(/ /g, ' ') };
  };
  const eur = nf({ style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const eur2 = nf({ style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });
  const int = nf();

  /* =========================================================
     1. Rendu du banc
     La photo produit est découpée en 3 tranches : extrémité
     gauche, partie centrale (uniforme), extrémité droite.
     La partie centrale est recadrée ou répétée pour obtenir
     la longueur voulue : aucune déformation de la matière.
     ========================================================= */
  const SRC = { url: 'assets/img/banc-bleu.jpg', w: 1600, x0: 44, x1: 1555, cutL: 420, cutR: 1180, y0: 196, y1: 716, top: 236, bottom: 623, baseCm: 160 };
  const PX_PER_CM = (SRC.x1 - SRC.x0) / SRC.baseCm;
  const FIXED_PX = (SRC.cutL - SRC.x0) + (SRC.x1 - SRC.cutR);
  const MID_PX = SRC.cutR - SRC.cutL;
  const REF_LUMA = 142.8; // luminance de la face avant bleue

  const Bench = {
    sources: {},
    fallback: false,
    ready: null,

    load() {
      this.ready = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const base = document.createElement('canvas');
          base.width = SRC.w;
          base.height = SRC.y1 - SRC.y0;
          const ctx = base.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, -SRC.y0);
          this.sources.azur = base;
          try {
            const data = ctx.getImageData(0, 0, base.width, base.height);
            this.sources.lagon = recolor(data, COLORS.lagon);
            this.sources.dune = recolor(data, COLORS.dune);
          } catch (e) {
            // Page ouverte en file:// : canvas « tainted ». Repli sur des filtres CSS.
            this.fallback = true;
            this.sources.lagon = base;
            this.sources.dune = base;
          }
          resolve();
        };
        img.onerror = reject;
        img.src = SRC.url;
      });
      return this.ready;
    },

    /** Dessine le banc de longueur `cm` et renvoie sa géométrie (en fractions du canvas). */
    draw(ctx, cm, color, { alpha = 1, maxCm = 200, pad = .04, fill = true } = {}) {
      const W = ctx.canvas.width, H = ctx.canvas.height;
      const src = this.sources[color] || this.sources.azur;
      const sh = src.height;
      const scale = Math.min((W * (1 - 2 * pad)) / (maxCm * PX_PER_CM), H / sh);
      const benchW = cm * PX_PER_CM * scale;
      const left = (W - benchW) / 2;
      const top = (H - sh * scale) / 2;
      const map = x => left + (x - SRC.x0) * scale;

      if (fill) { ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingQuality = 'high';

      // extrémité gauche
      ctx.drawImage(src, 0, 0, SRC.cutL + 2, sh, map(0), top, (SRC.cutL + 2) * scale, sh * scale);
      // partie centrale (recadrée ou répétée)
      let remaining = Math.max(0, cm * PX_PER_CM - FIXED_PX);
      let dx = map(SRC.cutL);
      while (remaining > .5) {
        const w = Math.min(remaining, MID_PX);
        ctx.drawImage(src, SRC.cutL, 0, w + 2, sh, dx, top, (w + 2) * scale, sh * scale);
        dx += w * scale;
        remaining -= w;
      }
      // extrémité droite
      ctx.drawImage(src, SRC.cutR, 0, SRC.w - SRC.cutR, sh, dx, top, (SRC.w - SRC.cutR) * scale, sh * scale);
      ctx.globalAlpha = 1;

      return {
        left: left / W,
        width: benchW / W,
        top: (top + (SRC.top - SRC.y0) * scale) / H,
        bottom: (top + (SRC.bottom - SRC.y0) * scale) / H,
      };
    },

    thumbCache: new Map(),
    thumb(color, size) {
      const key = `${color}-${size}`;
      if (this.thumbCache.has(key)) return this.thumbCache.get(key);
      let url = SRC.url;
      if (!this.fallback && this.sources.azur) {
        const c = document.createElement('canvas');
        c.width = 480; c.height = 150;
        this.draw(c.getContext('2d'), +size, color, { maxCm: 205, pad: .02 });
        try { url = c.toDataURL('image/jpeg', .86); } catch (e) { /* noop */ }
      }
      this.thumbCache.set(key, url);
      return url;
    },
  };

  /** Recolore la photo bleue : on garde la luminance (mouchetures, ombres, reflets),
      on remplace la teinte. Le fond blanc et l'ombre grise sont préservés. */
  function recolor(src, { target, gamma = 1 }) {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d');
    const out = ctx.createImageData(src.width, src.height);
    const s = src.data, d = out.data;
    const [tr, tg, tb] = target;
    for (let i = 0; i < s.length; i += 4) {
      const r = s[i], g = s[i + 1], b = s[i + 2];
      const w = clamp((b - r - 12) / 40);          // « bleuité » = appartenance au banc
      if (w === 0) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; continue; }
      let k = (0.2126 * r + 0.7152 * g + 0.0722 * b) / REF_LUMA;
      if (gamma !== 1) k = Math.pow(k, gamma);
      d[i]     = r + (Math.min(255, tr * k) - r) * w;
      d[i + 1] = g + (Math.min(255, tg * k) - g) * w;
      d[i + 2] = b + (Math.min(255, tb * k) - b) * w;
      d[i + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return c;
  }

  /* =========================================================
     2. Configurateur
     ========================================================= */
  const stageCanvas = $('[data-stage-canvas]');
  const stageCtx = stageCanvas && stageCanvas.getContext('2d');
  const wrap = $('[data-stage-wrap]');
  const state = { color: 'azur', size: 160, qty: 1 };
  const anim = { cm: 160, fromCm: 160, toCm: 160, t0: 0, color: 'azur', prevColor: 'azur', c0: -1e9, raf: 0 };

  function renderStage(now) {
    if (!stageCtx || !Bench.sources.azur) return;
    const lt = reduceMotion ? 1 : clamp((now - anim.t0) / 750);
    anim.cm = lerp(anim.fromCm, anim.toCm, easeInOut(lt));
    const ct = reduceMotion ? 1 : clamp((now - anim.c0) / 450);

    let geo;
    if (Bench.fallback || ct >= 1) {
      geo = Bench.draw(stageCtx, anim.cm, anim.color);
    } else {
      geo = Bench.draw(stageCtx, anim.cm, anim.prevColor);
      Bench.draw(stageCtx, anim.cm, anim.color, { alpha: easeInOut(ct), fill: false });
    }
    if (Bench.fallback) stageCanvas.className = `stage__canvas fb-${anim.color}`;

    // cotes
    wrap.style.setProperty('--dim-l', `${geo.left * 100}%`);
    wrap.style.setProperty('--dim-w', `${geo.width * 100}%`);
    wrap.style.setProperty('--dim-t', `${(geo.bottom + .1) * 100}%`);
    wrap.style.setProperty('--dimh-l', `${(geo.left + geo.width) * 100 + 1.2}%`);
    wrap.style.setProperty('--dimh-t', `${geo.top * 100}%`);
    wrap.style.setProperty('--dimh-h', `${(geo.bottom - geo.top) * 100}%`);
    $('[data-dim-label]').textContent = `${Math.round(anim.cm)} cm`;

    if (lt < 1 || ct < 1) anim.raf = requestAnimationFrame(renderStage);
    else anim.raf = 0;
  }
  const kick = () => { if (!anim.raf) anim.raf = requestAnimationFrame(renderStage); };

  function setColor(color, { instant = false } = {}) {
    if (!COLORS[color]) return;
    if (color !== anim.color) {
      anim.prevColor = anim.color;
      anim.color = color;
      anim.c0 = instant ? -1e9 : performance.now();
    }
    state.color = color;
    const radio = $(`input[name="color"][value="${color}"]`);
    if (radio) radio.checked = true;
    $('[data-color-name]').textContent = COLORS[color].name;
    $$('[data-ambiance]').forEach(img => img.classList.toggle('is-active', img.dataset.ambiance === color));
    kick();
  }

  function setSize(size, { instant = false } = {}) {
    size = +size;
    if (!SIZES[size]) return;
    state.size = size;
    anim.fromCm = instant ? size : anim.cm;
    anim.toCm = size;
    anim.t0 = instant ? -1e9 : performance.now();
    const radio = $(`input[name="size"][value="${size}"]`);
    if (radio) radio.checked = true;
    const s = SIZES[size];
    $('[data-size-name]').textContent = `${size} cm · ${s.seats} places`;
    $('[data-spec-dims]').textContent = `${size} × ${DEPTH} × ${HEIGHT} cm`;
    $('[data-spec-weight]').textContent = `${s.kg} kg`;
    $('[data-eco]').textContent = eur2.format(s.eco);
    countTo($('[data-impact-kg]'), s.kg);
    countTo($('[data-impact-caps]'), Math.round((s.kg * 1000) / CAP_GRAMS / 100) * 100);
    updatePrice();
    kick();
  }

  function updatePrice() {
    const p = SIZES[state.size].price;
    $('[data-price]').textContent = eur.format(p);
    $('[data-total]').textContent = eur.format(p * state.qty);
  }

  function countTo(el, to) {
    if (!el) return;
    const from = +(el.dataset.v || to);
    el.dataset.v = to;
    if (reduceMotion || from === to) { el.textContent = int.format(to); return; }
    const t0 = performance.now();
    const step = now => {
      const t = clamp((now - t0) / 700);
      el.textContent = int.format(Math.round(lerp(from, to, easeInOut(t))));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function initConfigurator() {
    $$('input[name="color"]').forEach(r => r.addEventListener('change', () => setColor(r.value)));
    $$('input[name="size"]').forEach(r => r.addEventListener('change', () => setSize(r.value)));

    const qtyInput = $('[data-qty-input]');
    const setQty = q => {
      state.qty = clamp(Math.round(q) || 1, 1, 20);
      qtyInput.value = state.qty;
      updatePrice();
    };
    $$('[data-qty]').forEach(b => b.addEventListener('click', () => setQty(state.qty + +b.dataset.qty)));
    qtyInput.addEventListener('change', () => setQty(+qtyInput.value));

    // vues studio / ambiance
    const stage = $('[data-stage]');
    $$('[data-view-btn]').forEach(btn => btn.addEventListener('click', () => {
      stage.dataset.view = btn.dataset.viewBtn;
      $$('[data-view-btn]').forEach(b => {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on);
      });
    }));

    $('[data-add-to-cart]').addEventListener('click', () => {
      Cart.add({ color: state.color, size: state.size, qty: state.qty });
      toast(`Banc Boucle ${state.size} cm — ${COLORS[state.color].name} ajouté au panier`);
      openCart();
    });

    // préréglages depuis la collection et la galerie
    $$('[data-preset-color]').forEach(el => el.addEventListener('click', () => {
      setColor(el.dataset.presetColor);
      setSize(el.dataset.presetSize);
      const view = $('[data-view-btn="studio"]');
      if (view) view.click();
      $('#configurer').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    }));

    setSize(160, { instant: true });
    setColor('azur', { instant: true });
  }

  function renderCards() {
    $$('[data-thumb]').forEach(c => {
      Bench.draw(c.getContext('2d'), +c.dataset.size, c.dataset.color, { maxCm: 204, pad: .01 });
      if (Bench.fallback) c.classList.add(`fb-${c.dataset.color}`);
    });
  }

  /* =========================================================
     3. Panier
     ========================================================= */
  const Cart = {
    key: 'boucle-cart-v1',
    items: [],
    load() {
      try { this.items = JSON.parse(localStorage.getItem(this.key)) || []; } catch (e) { this.items = []; }
      this.items = this.items.filter(i => COLORS[i.color] && SIZES[i.size]);
    },
    save() {
      try { localStorage.setItem(this.key, JSON.stringify(this.items)); } catch (e) { /* mode privé */ }
      renderCart();
    },
    add({ color, size, qty }) {
      const id = `${color}-${size}`;
      const found = this.items.find(i => i.id === id);
      if (found) found.qty = Math.min(20, found.qty + qty);
      else this.items.push({ id, color, size: +size, qty });
      this.save();
      const count = $('[data-cart-count]');
      count.classList.remove('is-bump'); void count.offsetWidth; count.classList.add('is-bump');
    },
    setQty(id, qty) {
      const it = this.items.find(i => i.id === id);
      if (!it) return;
      it.qty = qty;
      if (it.qty <= 0) this.items = this.items.filter(i => i.id !== id);
      this.save();
    },
    count() { return this.items.reduce((n, i) => n + i.qty, 0); },
    subtotal() { return this.items.reduce((n, i) => n + SIZES[i.size].price * i.qty, 0); },
    eco() { return this.items.reduce((n, i) => n + SIZES[i.size].eco * i.qty, 0); },
  };

  function renderCart() {
    const box = $('[data-cart-items]');
    $('[data-cart-count]').textContent = Cart.count();
    $('[data-cart-subtotal]').textContent = eur.format(Cart.subtotal());
    $('[data-cart-eco]').textContent = eur2.format(Cart.eco());
    $('[data-checkout]').disabled = !Cart.items.length;

    if (!Cart.items.length) {
      box.innerHTML = `
        <div class="drawer__empty">
          <p>Votre panier est vide.</p>
          <p>Le premier banc fait toujours le plus de bien.</p>
          <a class="btn btn--line" href="#configurer" data-cart-close style="margin-top:24px">Composer mon banc</a>
        </div>`;
      return;
    }
    box.innerHTML = Cart.items.map(i => `
      <div class="line">
        <div class="line__img"><img src="${Bench.thumb(i.color, i.size)}" alt="" class="${Bench.fallback ? 'fb-' + i.color : ''}"></div>
        <div>
          <div class="line__name">Banc Boucle ${i.size}</div>
          <div class="line__meta">${COLORS[i.color].name} · ${SIZES[i.size].seats} places</div>
          <div class="line__qty" role="group" aria-label="Quantité">
            <button type="button" data-line="${i.id}" data-d="-1" aria-label="Retirer un">−</button>
            <span>${i.qty}</span>
            <button type="button" data-line="${i.id}" data-d="1" aria-label="Ajouter un">+</button>
          </div>
        </div>
        <div class="line__right">
          <strong>${eur.format(SIZES[i.size].price * i.qty)}</strong>
          <button type="button" class="line__remove" data-remove="${i.id}">Retirer</button>
        </div>
      </div>`).join('');
  }

  const drawer = $('[data-drawer]');
  const backdrop = $('.drawer-backdrop');
  let lastFocus = null;

  function openCart() {
    lastFocus = document.activeElement;
    backdrop.hidden = false;
    requestAnimationFrame(() => {
      backdrop.classList.add('is-open');
      drawer.classList.add('is-open');
    });
    drawer.setAttribute('aria-hidden', 'false');
    document.documentElement.style.overflow = 'hidden';
    setTimeout(() => $('.drawer__close').focus(), 50);
  }
  function closeCart() {
    backdrop.classList.remove('is-open');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    document.documentElement.style.overflow = '';
    setTimeout(() => { backdrop.hidden = true; }, 400);
    if (lastFocus) lastFocus.focus({ preventScroll: true });
  }

  function initCart() {
    Cart.load();
    renderCart();
    $$('[data-cart-open]').forEach(b => b.addEventListener('click', openCart));
    document.addEventListener('click', e => {
      const close = e.target.closest('[data-cart-close]');
      if (close) { closeCart(); return; }
      const line = e.target.closest('[data-line]');
      if (line) {
        const it = Cart.items.find(i => i.id === line.dataset.line);
        if (it) Cart.setQty(it.id, clamp(it.qty + +line.dataset.d, 0, 20));
        return;
      }
      const rm = e.target.closest('[data-remove]');
      if (rm) Cart.setQty(rm.dataset.remove, 0);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && drawer.classList.contains('is-open')) closeCart();
      // piège de focus simple dans le tiroir
      if (e.key === 'Tab' && drawer.classList.contains('is-open')) {
        const f = $$('button:not([disabled]), a[href], input', drawer);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    $('[data-checkout]').addEventListener('click', () => {
      toast('Démo : branchez ici votre paiement (Stripe, Shopify, PayPlug…)');
    });
  }

  /* =========================================================
     4. Toast
     ========================================================= */
  let toastTimer;
  function toast(msg) {
    const t = $('[data-toast]');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), 3200);
  }

  /* =========================================================
     5. Scroll : header, parallax, mots, emboîtement
     ========================================================= */
  const header = $('[data-header]');
  const heroVideo = $('.hero__video');
  const heroContent = $('.hero__content');
  let vh = window.innerHeight;
  let lastY = window.scrollY;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };

  // éléments parallax : position mesurée sans transformation, puis mise en cache
  let px = [];
  function measureParallax() {
    px.forEach(p => { p.target.style.transform = ''; });
    px = $$('[data-speed]').map(el => {
      const isChunk = el.classList.contains('chunk');
      const target = isChunk ? el.querySelector('img') : el;
      const r = (isChunk ? el : target).getBoundingClientRect();
      return {
        el, target, isChunk,
        speed: +el.dataset.speed,
        mouseAmp: +(el.dataset.mouse || 0),
        top: r.top + window.scrollY,
        h: r.height,
      };
    });
  }

  function updateParallax(y) {
    for (const p of px) {
      const delta = p.top + p.h / 2 - (y + vh / 2);
      if (Math.abs(delta) > vh + p.h) continue;
      const ty = delta * p.speed;
      const mx = p.mouseAmp ? mouse.sx * p.mouseAmp : 0;
      const my = p.mouseAmp ? mouse.sy * p.mouseAmp : 0;
      p.target.style.transform = p.isChunk
        ? `translate3d(${mx}px, ${ty + my}px, 0) rotate(${ty * .04}deg)`
        : `translate3d(0, ${ty}px, 0)`;
    }
  }

  // manifeste : mots qui s'allument
  const words = $('[data-words]');
  let wordEls = [];
  if (words) {
    const parts = words.textContent.trim().split(/\s+/);
    words.innerHTML = parts.map(w => `<span class="w">${w.replace(/</g, '&lt;')}</span>`).join(' ');
    wordEls = $$('.w', words);
  }
  function updateWords() {
    if (!wordEls.length) return;
    const r = words.getBoundingClientRect();
    const p = clamp((vh * .82 - r.top) / (r.height + vh * .25));
    const n = Math.round(p * wordEls.length);
    wordEls.forEach((w, i) => w.classList.toggle('is-lit', i < n));
  }

  // hero : léger zoom + fondu au scroll
  function updateHero(y) {
    const p = clamp(y / vh);
    if (heroVideo) heroVideo.style.transform = `scale(${1.06 + p * .08}) translateY(${p * 6}%)`;
    if (heroContent) {
      heroContent.style.transform = `translateY(${p * -60}px)`;
      heroContent.style.opacity = 1 - p * 1.2;
    }
  }

  function updateHeader(y) {
    header.classList.toggle('is-solid', y > 40);
    const menuOpen = $('#main-nav').classList.contains('is-open');
    if (!menuOpen && y > vh && y - lastY > 6) header.classList.add('is-hidden');
    else if (lastY - y > 6 || y < vh) header.classList.remove('is-hidden');
  }

  /* ---------- Vue éclatée ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  const asm = $('[data-assembly]');
  const svg = $('[data-exploded]');
  const RINGS = 12;
  const R = { x: 60, y: 210, w: 460, h: 160, t: 30 };
  const DIR = { x: .52, y: -.4 };
  let ringEls = [], keyEls = [], seatG, labelEls = [];

  function stadium(x, y, w, h) {
    const r = h / 2;
    return `M${x + r},${y} H${x + w - r} A${r},${r} 0 0 1 ${x + w - r},${y + h} H${x + r} A${r},${r} 0 0 1 ${x + r},${y} Z`;
  }
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function buildExploded() {
    if (!svg) return;
    const gR = $('[data-rings]', svg), gK = $('[data-keys]', svg), gS = $('[data-seat]', svg);
    const d = stadium(R.x, R.y, R.w, R.h) + ' ' + stadium(R.x + R.t, R.y + R.t, R.w - 2 * R.t, R.h - 2 * R.t);
    for (let i = RINGS - 1; i >= 0; i--) {
      const p = el('path', { d, class: i === 0 ? 'ring ring--front' : 'ring', 'fill-rule': 'evenodd' }, gR);
      if (i > 0) p.style.fill = `rgb(${34 + i * 1.2}, ${35 + i * 1.2}, ${31 + i})`;
      ringEls[i] = p;
    }
    // clavettes (traversent la pile en partie basse)
    [R.x + 120, R.x + R.w - 150].forEach(x => {
      const g = el('g', {}, gK);
      el('rect', { x, y: R.y + R.h - 22, width: 30, height: 14, rx: 3, class: 'key' }, g);
      keyEls.push(g);
    });
    // assise
    seatG = el('g', {}, gS);
    const sx = R.x + 70, sw = R.w - 140, th = 12;
    const bx = (RINGS - 1) * 4.5 * DIR.x, by = (RINGS - 1) * 4.5 * DIR.y;
    el('path', { d: `M${sx},${R.y - th} L${sx + sw},${R.y - th} L${sx + sw + bx},${R.y - th + by} L${sx + bx},${R.y - th + by} Z`, class: 'seat', opacity: .85 }, seatG);
    el('rect', { x: sx, y: R.y - th, width: sw, height: th, rx: 2, class: 'seat' }, seatG);

    // étiquettes
    const lbl = (x1, y1, x2, y2, text, anchor = 'start') => {
      const g = el('g', { class: 'lbl' }, svg);
      el('line', { x1, y1, x2, y2, class: 'label-line' }, g);
      const t = el('text', { x: x2 + (anchor === 'start' ? 8 : -8), y: y2 + 4, class: 'label', 'text-anchor': anchor }, g);
      t.textContent = text;
      labelEls.push(g);
      return g;
    };
    lbl(R.x + 20, R.y + 120, R.x - 10, R.y + 200, 'Anneau ×12', 'start');
    lbl(R.x + 135, R.y + R.h - 8, R.x + 135, R.y + R.h + 46, 'Clavette ×2');
    lbl(R.x + R.w * .62, R.y - 8, R.x + R.w * .62 + 120, R.y - 78, 'Assise');
  }

  function updateAssembly() {
    if (!asm || !ringEls.length) return;
    const r = asm.getBoundingClientRect();
    const p = clamp(-r.top / (r.height - vh));
    const stack = easeInOut(clamp((p - .08) / .42));      // 0 éclaté → 1 empilé
    const keys = easeInOut(clamp((p - .5) / .2));
    const seat = easeInOut(clamp((p - .7) / .22));
    const gap = lerp(32, 4.5, stack);

    ringEls.forEach((ring, i) => {
      const appear = clamp(p * 10 - i * .25 + 1);
      ring.setAttribute('transform', `translate(${i * gap * DIR.x} ${i * gap * DIR.y})`);
      ring.style.opacity = appear;
    });
    keyEls.forEach((k, i) => {
      const off = (1 - keys) * (i ? 120 : -120);
      k.setAttribute('transform', `translate(${off} ${(1 - keys) * 40})`);
      k.style.opacity = keys;
    });
    seatG.setAttribute('transform', `translate(0 ${(1 - seat) * -150})`);
    seatG.style.opacity = seat;
    labelEls[0].style.opacity = 1 - stack * .6;
    labelEls[1].style.opacity = keys * (1 - seat * .5);
    labelEls[2].style.opacity = seat;

    const step = p < .5 ? 0 : p < .7 ? 1 : 2;
    $$('.steps li').forEach(li => li.classList.toggle('is-active', +li.dataset.step === step));
    const bar = $('[data-assembly-bar]');
    if (bar) bar.style.transform = `scaleX(${p})`;
  }

  /* ---------- Boucle de scroll ---------- */
  let ticking = false;
  function frame() {
    ticking = false;
    const y = window.scrollY;
    mouse.sx = lerp(mouse.sx, mouse.x, .08);
    mouse.sy = lerp(mouse.sy, mouse.y, .08);
    updateHeader(y);
    if (!reduceMotion) {
      updateParallax(y);
      updateHero(y);
    }
    updateWords();
    updateAssembly();
    lastY = y;
    // continue tant que la souris se stabilise
    if (Math.abs(mouse.sx - mouse.x) > .001 || Math.abs(mouse.sy - mouse.y) > .001) requestTick();
  }
  function requestTick() {
    if (!ticking) { ticking = true; requestAnimationFrame(frame); }
  }

  /* =========================================================
     6. Révélations, compteurs, nav active, menu, vidéo
     ========================================================= */
  function initObservers() {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: .08 });
    $$('.reveal, .chunk').forEach(n => io.observe(n));

    // compteurs
    const cio = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        const n = e.target, to = +n.dataset.count;
        n.dataset.v = 0;
        countTo(n, to);
        cio.unobserve(n);
      });
    }, { threshold: .6 });
    $$('[data-count]').forEach(n => cio.observe(n));

    // lien actif dans la navigation
    const links = $$('.main-nav a');
    const nio = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        links.forEach(a => a.classList.toggle('is-current', a.getAttribute('href') === `#${e.target.id}`));
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    links.forEach(a => { const s = $(a.getAttribute('href')); if (s) nio.observe(s); });

    // vidéo : lecture seulement quand visible
    if (heroVideo) {
      if (reduceMotion) { heroVideo.removeAttribute('autoplay'); heroVideo.pause(); }
      else {
        const vio = new IntersectionObserver(([e]) => {
          if (e.isIntersecting) heroVideo.play().catch(() => {}); else heroVideo.pause();
        });
        vio.observe(heroVideo);
      }
    }
  }

  function initMenu() {
    const btn = $('[data-menu-toggle]'), nav = $('#main-nav');
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', open);
      nav.classList.toggle('is-open', open);
    });
    $$('a', nav).forEach(a => a.addEventListener('click', () => {
      btn.setAttribute('aria-expanded', 'false');
      nav.classList.remove('is-open');
    }));
  }

  function initNewsletter() {
    const form = $('[data-news]');
    if (!form) return;
    form.addEventListener('submit', e => {
      e.preventDefault();
      const input = $('input', form), msg = $('[data-news-msg]');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input.value.trim())) {
        msg.textContent = 'Cette adresse e-mail ne semble pas valide.';
        input.focus();
        return;
      }
      msg.textContent = 'Merci, c’est noté. Nous vous écrirons au prochain lancement.';
      form.reset();
    });
  }

  /* =========================================================
     Init
     ========================================================= */
  initCart();
  initMenu();
  initNewsletter();
  initObservers();
  buildExploded();

  Bench.load().then(() => {
    initConfigurator();
    renderCards();
    renderCart();
  }).catch(() => {
    console.warn('Image produit introuvable :', SRC.url);
  });

  window.addEventListener('scroll', requestTick, { passive: true });
  window.addEventListener('resize', () => { vh = window.innerHeight; measureParallax(); requestTick(); });
  window.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    requestTick();
  }, { passive: true });
  window.addEventListener('load', () => { measureParallax(); requestTick(); });

  measureParallax();
  requestTick();
})();
