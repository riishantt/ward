// Content script: Ward's menu under login, card and address fields. background.js registers it after inpage.js (which it
// builds on) only while Settings > Autofill shows the menu, never on blocked sites.
if (globalThis.wardPage && !globalThis.wardMenu) {
  globalThis.wardMenu = true;
  const { ask, loginFields, THEME, filling, deepInputs, deepActive, deepClosest, realTarget, hostHints, fadeOut, onTop } = globalThis.wardPage;
  // --- menu under a login field: logins for this frame's site. A closed shadow root on a plain div (never a custom tag
  // the page could define) hides the usernames; only a real click fills.
  let menu, menuFor, menuShownAt = 0, menuVisible = null, menuWatch;
  let menuGuard, menuSite, lockedFor, lockedVal, lockedWhat, reopenAt = 0;
  const closeMenu = () => (menuWatch?.disconnect(), menuGuard?.disconnect(), fadeOut(menu), (menu = menuFor = menuWatch = menuGuard = null), (menuVisible = null));
  // Ward: opens only right after a real press on the field or Tab, never on the page's own field.focus() (decoys).
  let pressedOn = null, pressedPath = null, pressedAt = -1e9, keyedAt = -1e9;
  document.addEventListener('pointerdown', (e) => e.isTrusted && ((pressedOn = realTarget(e)), (pressedPath = e.composedPath?.() || null), (pressedAt = performance.now())), true);
  document.addEventListener('keydown', (e) => e.isTrusted && e.key === 'Tab' && (keyedAt = performance.now()), true);
  const pressedField = (f) => pressedOn === f || pressedOn?.control === f || pressedOn?.closest?.('label')?.control === f
    || !!pressedPath?.some((n) => n === f || n?.control === f)
    || (pressedOn instanceof Node && [...(f.labels || [])].some((l) => l.contains(pressedOn)));
  const userFocused = (f) => (pressedField(f) && performance.now() - pressedAt < 1500) || performance.now() - keyedAt < 800;
  // Ward: is the menu what the user saw? Chromium's isVisible is false when anything covers or hides it; elsewhere, computed styles.
  const styleHides = (cs) => cs.opacity !== '1' || cs.visibility !== 'visible' || cs.filter !== 'none' || cs.clipPath !== 'none'
    || cs.mixBlendMode !== 'normal' || (cs.mask && cs.mask !== 'none') || cs.transform !== 'none' || cs.webkitTextFillColor !== cs.color;
  // the page can paint on the host's own ::before and ::after
  const paintedOver = (h) => ['::before', '::after'].some((p) => !/^(none|normal)$/.test(getComputedStyle(h, p).content));
  // 'ok' fills, 'wait' ignores the click (too early, or visibility not confirmed yet), 'no' closes the menu.
  let menuRect = '', fieldRect = '';
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return `${r.left},${r.top},${r.width},${r.height}`; };
  // x, y: the click, or the middle of the row Enter picks; nothing of the page's may sit there
  const genuine = (e, x = e.clientX, y = e.clientY) => {
    if (!e.isTrusted || !menu) return 'no';
    if (performance.now() - menuShownAt < 400) return 'wait'; // too soon after it appeared: maybe swapped in under the cursor
    if (menuVisible === false) return 'no';
    if (menuVisible === null && 'isVisible' in IntersectionObserverEntry.prototype) return 'wait';
    if (rectOf(menu) !== menuRect) return 'no'; // the page moved it
    const root = getComputedStyle(document.documentElement), own = getComputedStyle(menu);
    return !styleHides(own) && !paintedOver(menu) && root.opacity === '1' && root.filter === 'none' && document.elementFromPoint(x, y) === menu ? 'ok' : 'no';
  };
  const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  // Ward local patch: a row's site logo, PNG bytes from background.js drawn on a canvas in the closed root, so no image
  // URL is loaded in the page (its CSP can't block it, and it never reaches the browser's favicon cache).
  const drawLogo = async (av, png, tone) => {
    if (typeof png !== 'string' || png.length > 100000 || !['light', 'dark', 'mid'].includes(tone)) return;
    try {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
      const c = document.createElement('canvas');
      c.width = c.height = 36;
      c.getContext('2d').drawImage(bmp, 0, 0, 36, 36);
      av.style.background = '';
      av.classList.add('fav');
      av.dataset.tone = tone;
      av.replaceChildren(c);
    } catch {}
  };
  const ICON = { lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', card: 'M3 6h18v12H3zM3 10h18M7 15h3', // popup.js ICONS
    person: 'M12 5a3 3 0 1 0 0 6a3 3 0 0 0 0-6M6 19a6 6 0 0 1 12 0' };
  const PALETTE = ['#3a6fb0', '#c2513d', '#2e8a5a', '#7b56b5', '#c9852a', '#24879a', '#b54670', '#5a6670']; // popup.js
  const hue = (s) => PALETTE[[...String(s || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
  // Ward: the page never sees presses on the menu (southwest.com's login popover closes on any outside mouseup).
  // document_start, so these run before the page's window listeners; the click goes to the row under the pointer.
  let menuRoot, menuActions = new Map(), menuRows = [], menuOn = -1;
  const highlight = (i) => {
    menuOn = i;
    menuRows.forEach((b, n) => b.classList.toggle('on', n === i));
    // Ward local patch: keep the highlighted row in view when the rows scroll (menu capped to the window)
    const b = menuRows[i], p = b?.parentElement;
    if (!p?.classList.contains('rows')) return;
    if (b.offsetTop < p.scrollTop) p.scrollTop = b.offsetTop;
    else if (b.offsetTop + b.offsetHeight > p.scrollTop + p.clientHeight) p.scrollTop = b.offsetTop + b.offsetHeight - p.clientHeight;
  };
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu']) {
    addEventListener(t, (e) => {
      if (!menu || e.target !== menu) return;
      e.stopImmediatePropagation();
      if (t === 'mousedown') e.preventDefault(); // keep focus in the field so the click lands
      if (t === 'click') menuActions.get(menuRoot.elementFromPoint(e.clientX, e.clientY)?.closest('button'))?.(genuine(e));
    }, true);
  }
  // Ward: keyboard-first. While the menu is open under the focused field, ArrowDown/ArrowUp move the highlighted row
  // (the first from the start) and Enter picks it; focus stays in the field. Only real key presses there count. Typing
  // drops the highlight: Enter submits again.
  // Enter on a menu too new, covered or restyled goes to the page.
  addEventListener('keydown', (e) => {
    if (!menu || !e.isTrusted || realTarget(e) !== menuFor || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const n = menuRows.length, down = e.key === 'ArrowDown';
    if (down || e.key === 'ArrowUp') highlight(menuOn < 0 ? (down ? 0 : n - 1) : (menuOn + (down ? 1 : n - 1)) % n);
    else if (e.key === 'Enter' && menuRows[menuOn]) {
      const b = menuRows[menuOn], r = b.getBoundingClientRect(), verdict = genuine(e, r.left + r.width / 2, r.top + r.height / 2);
      if (verdict !== 'ok') return verdict === 'no' && closeMenu();
      menuActions.get(b)(verdict);
    } else return;
    e.preventDefault(); // the page never sees these keys (no caret jump, no form submit, no site dropdown)
    e.stopImmediatePropagation();
  }, true);
  document.addEventListener('input', (e) => menu && e.isTrusted && realTarget(e) === menuFor && highlight(-1), true);
  const pick = (b, message, fillKey) => menuRows.push(b) && menuActions.set(b, async (verdict) => {
    // the page can hide this menu and draw a decoy over or under it: act only on a click or Enter on the visible menu
    if (verdict === 'wait') return;
    if (verdict !== 'ok') return closeMenu();
    closeMenu();
    if (message) return typeof message === 'function' ? message() : ask(message);
    const c = await ask({ bwliteFillKey: fillKey, site: menuSite });
    if (c) bwliteFill(c.username, c.password, c.code, c.site, c.submit === true);
  });
  function showMenu(field, logins) {
    const r = field.getBoundingClientRect();
    menuFor = field;
    fieldRect = rectOf(field);
    menu = document.createElement('div');
    menu.dataset.wardMenu = '';
    menu.style.cssText = `all: initial; position: fixed; z-index: 2147483647; left: ${r.left}px; top: ${r.bottom + 4}px;`;
    const root = menuRoot = menu.attachShadow({ mode: 'closed' });
    menuActions = new Map();
    menuRows = [];
    root.append(el('style', `${THEME}
      .box { min-width: ${Math.max(r.width, 240)}px; max-width: 360px; padding: 4px; display: flex; flex-direction: column; }
      .rows { position: relative; flex: 0 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }
      .head { padding: 5px 8px 3px; font: 600 14px/1 ui-serif, "New York", "Iowan Old Style", Georgia, serif; color: var(--fg); }
      button { all: unset; display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; padding: 6px; border-radius: 8px; cursor: pointer; }
      button.on { background: var(--raised); } button:active { background: var(--line); }
      .av { width: 28px; height: 28px; border-radius: 7px; flex: none; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; }
      .av.fav { background: var(--raised); box-shadow: inset 0 0 0 1px var(--line); }
      .av.fav canvas { width: 18px; height: 18px; }
      .av.fav[data-tone="dark"] { background: #fff; box-shadow: none; }
      @media (prefers-color-scheme: light) {
        .av.fav[data-tone="dark"] { background: var(--raised); box-shadow: inset 0 0 0 1px var(--line); }
        .av.fav[data-tone="light"] { background: #1f2329; box-shadow: none; } }
      .info { flex: 1; min-width: 0; }
      b, small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      b { font-weight: 600; } small { color: var(--muted); font-size: 11.5px; }
      .link { margin-top: 4px; padding: 7px 8px 3px; border-top: 1px solid var(--line); border-radius: 0; color: var(--muted); font-size: 12px; }
      .link.on { color: var(--fg); } .hint { margin: 0; padding: 7px 8px; border: 0; border-radius: 8px; }
      .foot { display: flex; gap: 4px; margin-top: 4px; border-top: 1px solid var(--line); }
      .foot .link { width: auto; margin: 0; border: 0; }`));
    const box = root.appendChild(el('div'));
    box.className = 'box';
    box.addEventListener('pointermove', (e) => e.isTrusted && menuRows.includes(e.target.closest?.('button')) && highlight(menuRows.indexOf(e.target.closest('button'))));
    const hint = logins.find((x) => x.hint);
    if (!hint) box.appendChild(el('div', 'Ward')).className = 'head';
    const rows = box.appendChild(el('div')); // Ward local patch: the rows scroll when the menu won't fit the window
    rows.className = 'rows';
    const row = (avatar, colour, name, sub) => {
      const b = rows.appendChild(document.createElement('button'));
      const av = el('span', avatar);
      av.className = 'av';
      av.style.background = colour;
      const info = el('span');
      info.className = 'info';
      info.append(el('b', name), el('small', sub));
      info.title = `${name}\n${sub}`;
      b.append(av, info);
      return b;
    };
    const iconRow = (path, colour, name, sub) => {
      const b = row('', colour, name, sub);
      const svg = (n) => document.createElementNS('http://www.w3.org/2000/svg', n), icon = b.firstChild.appendChild(svg('svg'));
      for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
        'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) icon.setAttribute(k, v);
      icon.appendChild(svg('path')).setAttribute('d', path);
      return b;
    };
    const locked = logins.find((x) => x.locked);
    if (locked) {
      lockedFor = field; lockedVal = field.value; lockedWhat = locked.what || 'logins';
      pick(iconRow(ICON.lock, '#66756e', locked.signin ? 'Sign in to Ward' : 'Ward is locked',
        `${locked.signin ? 'Sign in' : 'Unlock'} to fill your ${locked.what || 'logins'}`), { wardUnlock: true });
    } else lockedFor = null, reopenAt = 0;
    // Ward: cards or identities under a card or address field; a pick fills the whole form (background.js)
    for (const l of logins.filter((x) => x.form)) {
      const card = l.form === 'card';
      pick(iconRow(card ? ICON.card : ICON.person, card ? '#3d4a45' : '#24879a', l.name, [l.detail, l.vault].filter(Boolean).join(' · ')), { wardFormFill: l.k });
    }
    for (const l of logins.filter((x) => !x.device && !x.locked && !x.form && !x.hint)) {
      const sub = [l.pk && 'Passkey', l.username || '(no username)', l.vault].filter(Boolean).join(' · ');
      // a passkey row answers the page's passkey autofill request (background.js signs); the others fill
      const b = row((l.name || '?').trim()[0]?.toUpperCase() || '?', hue(l.name), l.name || '(no name)', sub);
      if (l.logo) drawLogo(b.firstChild, l.logo, l.tone); // Ward local patch
      pick(b, l.pk ? { wardPasskey: l.k } : null, l.k);
    }
    if (logins.some((l) => l.device)) { // Ward holds the page's passkey autofill request
      const b = box.appendChild(el('button', 'Use device or security key'));
      b.className = 'link';
      b.title = 'Hand this sign-in to the browser: a phone, security key or the computer\'s own passkeys';
      pick(b, { wardPasskey: 'device' });
    }
    // The page put the cursor here itself: one row that names no login and fills nothing. A real press on it counts as one
    // on the field, so the list still opens only after the user's own press.
    if (hint) {
      const b = box.appendChild(el('button', hint.hint));
      b.className = 'link hint';
      pick(b, () => { pressedOn = field; pressedPath = null; pressedAt = performance.now(); maybeShow(field); });
    } else {
      // Ward local patch: switch the menu off from the menu itself, on this site or (under a card or address field) for those
      const foot = box.appendChild(el('div'));
      foot.className = 'foot';
      const off = (text, title, what) => { const b = foot.appendChild(el('button', text)); b.className = 'link'; b.title = title; pick(b, { wardHide: what }); };
      off('Hide on this site', 'No Ward menu, save offers or passkey prompts on this site. Undo in Settings > Blocked sites.', 'site');
      if (logins.some((l) => l.form || l.what)) off('Hide for cards and addresses', 'No Ward menu under card and address fields on any site. Undo in Settings > Autofill.', 'forms');
    }
    // the first row starts highlighted (Enter fills it); never a hint or Hide switch (Ward local patch), arrows still reach them
    highlight(!hint && menuRows[0] && !menuRows[0].closest('.foot') ? 0 : -1);
    onTop(menu, field, { moved: () => (menuShownAt = performance.now()), hidden: closeMenu }); // above a modal dialog the field is in (inpage.js)
    // Ward local patch: keep the whole menu in the window. Below the field when it fits, else on the roomier side,
    // capped to that side's height (the rows scroll); pulled left when it would run off the right edge.
    const m = menu.getBoundingClientRect(), below = innerHeight - r.bottom - 12, above = r.top - 12;
    if (m.height > below) {
      const up = above > below, room = Math.max(up ? above : below, 120);
      box.style.maxHeight = `${room}px`;
      if (up) menu.style.top = `${Math.max(8, r.top - 4 - Math.min(m.height, room))}px`;
    }
    if (m.right > innerWidth - 8) menu.style.left = `${Math.max(8, innerWidth - 8 - m.width)}px`;
    menuShownAt = performance.now();
    menuRect = rectOf(menu);
    // any change the page makes to it closes it
    menuGuard = new MutationObserver(() => closeMenu());
    menuGuard.observe(menu, { attributes: true });
    try {
      menuWatch = new IntersectionObserver((entries) => { const en = entries.at(-1); menuVisible = 'isVisible' in en ? en.isVisible : null; },
        { trackVisibility: true, delay: 100 });
      menuWatch.observe(menu);
    } catch { menuWatch = null; }
  }
  // Ward: maybe a card or address field (formfill.js decides). Not in a small frame (Stripe's card box): cut off there
  const FIELDISH = /cc-|card|cv[vc]|csc|exp|\bmm\b|zip|post|addr|street|city|town|name|given|family|phone|mobile|tel|mail|state|province|region|country|apart|suite|company/i;
  const formish = (f) => location.protocol === 'https:' && (window === top || innerHeight > 150) && (f instanceof HTMLInputElement ? /^(text|email|tel|number)$/.test(f.type) : f instanceof HTMLTextAreaElement)
    && FIELDISH.test(`${f.autocomplete} ${f.name} ${f.id} ${f.placeholder} ${f.getAttribute('aria-label') || ''} ${hostHints(f)} ${
      [...(f.labels || [])].map((l) => l.textContent).join(' ')} ${(f.parentElement?.textContent || '').slice(0, 80)}`);
  // A lone "new password" field on a page that says it is for signing in: mislabelled by the site, so it gets the menu.
  const newPw = (f) => f.autocomplete === 'new-password' && !(/log.?[io]n|sign.?in/i.test(location.pathname)
    && deepInputs(deepClosest(f, 'form') || document).filter((i) => i.type === 'password').length === 1);
  // The page focused a login field by itself (autofocus): once it stops moving, the hint, once per field.
  const hinted = new WeakSet();
  async function maybeHint(f) {
    if (hinted.has(f) || !(f instanceof HTMLInputElement)) return;
    for (let was, n = 0; was !== (was = rectOf(f)) && n++ < 20;) await new Promise((r) => setTimeout(r, 150));
    const idle = () => deepActive() === f && !f.value && !menu && !filling() && document.hasFocus();
    if (!idle() || hinted.has(f)) return;
    const site = deepClosest(f, '[data-ward-site]')?.dataset.wardSite, { user, pw } = loginFields(false, deepClosest(f, '[data-ward-site]'));
    if ((f !== user && f !== pw) || newPw(f)) return;
    const rows = await ask({ bwliteMenu: true, site });
    if (!rows?.length || rows.some((r) => r.signin) || !idle()) return;
    hinted.add(f);
    showMenu(f, [{ hint: rows[0].locked ? 'Ward is locked' : 'Fill with Ward' }]);
  }
  async function maybeShow(f, unlocked) {
    if (filling() || f === menuFor) return;
    closeMenu();
    if (!(f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement)) return;
    if (!unlocked && !userFocused(f)) return maybeHint(f);
    const card = deepClosest(f, '[data-ward-site]'), site = menuSite = card?.dataset.wardSite;
    const { user, pw } = loginFields(false, card);
    let rows;
    if ((f === user || f === pw) && !newPw(f)) rows = await ask({ bwliteMenu: true, site, ...(globalThis.wardHeld && { pk: true }) });
    if (!rows?.length && formish(f)) rows = await ask({ wardFormMenu: true });
    if (rows?.length && (!unlocked || !rows.every((r) => r.locked)) && deepActive() === f && !menu) showMenu(f, rows);
  }
  const waiting = () => lockedFor && deepActive() === lockedFor && lockedFor.value === lockedVal;
  const tryReopen = () => {
    if (!waiting() || performance.now() - reopenAt > 30e3 || !document.hasFocus()) return;
    const f = lockedFor; lockedFor = null; reopenAt = 0;
    maybeShow(f, true);
  };
  chrome.runtime?.onMessage?.addListener((m, _, reply) => { if (m?.wardUnlocked && waiting()) { reply([lockedWhat, menuSite]); reopenAt = performance.now(); tryReopen(); } });
  addEventListener('focus', () => reopenAt && tryReopen());
  addEventListener('blur', closeMenu);
  document.addEventListener('focusin', (e) => maybeShow(realTarget(e)), true);
  document.addEventListener('click', (e) => {
    const a = deepActive(), t = realTarget(e);
    if (e.isTrusted && a && (t === a || t?.control === a || t?.closest?.('label')?.control === a || e.composedPath?.().includes(a))) maybeShow(a);
  }, true);
  const active = deepActive();
  if (active instanceof HTMLInputElement) maybeShow(active);
  document.addEventListener('focusout', (e) => { const t = realTarget(e); if (t === menuFor) closeMenu(); if (t === lockedFor && document.hasFocus()) lockedFor = null, reopenAt = 0; }, true); // not when another window takes it
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu(), true);
  // Only a scroll that moves the field: carousels and other scrollers leave the menu alone. A page that scrolls the field
  // into place as it is pressed gets the menu again where it lands (maybeShow asks for that press again).
  addEventListener('scroll', () => {
    if (!menu || rectOf(menuFor) === fieldRect) return;
    const f = menuFor, fresh = performance.now() - pressedAt < 1000;
    closeMenu();
    if (fresh) reshow(f);
  }, true);
  async function reshow(f) {
    for (let was; was !== (was = rectOf(f)) && performance.now() - pressedAt < 1400;) await new Promise((r) => setTimeout(r, 100));
    if (deepActive() === f && !menu) maybeShow(f);
  }
  addEventListener('resize', closeMenu);
}
