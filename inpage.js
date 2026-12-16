// Content script: fills logins (bwliteFill, for the popup, the shortcut and the menu), notices submitted logins and
// typed cards and addresses (the save bar is savebar.js). background.js registers it from Settings (with menu.js, the menu under
// fields, when that is on) and leaves blocked sites out; fillTab (autofill.js) also injects it to fill, hence the guard.
if (!globalThis.bwliteFill) {
  // To background.js. When Ward is reloaded or updated under an open page, this copy is cut off (chrome.runtime is gone
  // or sendMessage throws "Extension context invalidated"): it then answers null and stays quiet.
  const ask = (m) => { try { if (chrome.runtime?.id) return chrome.runtime.sendMessage(m).catch(() => null); } catch {} return Promise.resolve(null); };
  // off-screen, invisible or untabbable fields are honeypots, not the username. Not opacity: sites animate it.
  const visible = (i) => {
    if (i.disabled || i.readOnly || i.tabIndex === -1) return false;
    const r = i.getBoundingClientRect();
    return r.width > 0 && r.right + scrollX > 0 && r.bottom + scrollY > 0 && getComputedStyle(i).visibility !== 'hidden'; // page, not viewport: scrolled-off fields are real
  };
  // Open shadow roots (and closed ones on custom elements via chrome.dom, when available) keep web-component inputs
  // like <adc-text-input> (aa.com) reachable without touching Ward's own closed plain-div hosts.
  const shadowOf = (el) => el?.shadowRoot || (globalThis.HTMLElement && el instanceof HTMLElement && el.tagName.includes('-')
    ? chrome?.dom?.openOrClosedShadowRoot?.(el) || null : null);
  const deepInputs = (root, out = [], depth = 0) => {
    if (depth > 12) return out;
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof HTMLInputElement) out.push(el);
      const s = shadowOf(el);
      if (s) deepInputs(s, out, depth + 1);
    }
    return out;
  };
  const deepActive = () => {
    let a = document.activeElement, s, n = 0;
    while (n++ < 16 && (s = shadowOf(a))?.activeElement && s.activeElement !== a) a = s.activeElement;
    return a;
  };
  const deepClosest = (el, sel) => {
    for (let cur = el, n = 0; cur && n++ < 16; cur = cur.getRootNode?.()?.host) {
      const hit = cur.closest?.(sel);
      if (hit) return hit;
    }
    return null;
  };
  const realTarget = (e) => e.composedPath?.()[0] || e.target;
  const hostHints = (i) => {
    const h = i.getRootNode?.()?.host;
    return h ? `${h.getAttribute?.('autocomplete') || ''} ${h.getAttribute?.('name') || ''} ${h.id || ''} ${h.getAttribute?.('label-text') || ''} ${h.getAttribute?.('aria-label') || ''}` : '';
  };
  // A field's own words: what it is called, for sites whose names say nothing ("Email or Mobile Number" on name="f1").
  const words = (i) => `${i.placeholder || ''} ${i.getAttribute?.('aria-label') || ''} ${[...(i.labels || [])].map((l) => l.textContent).join(' ')}`;
  const USER = /user|email|log.?[io]n|sign.?in|webauthn|identifier|(member|customer|account).?id/i;
  const USER_WORDS = /user.?(name|id)|e-?mail|log.?in|sign.?in|(member|customer|account|online).?(id|name)/i;
  const isUser = (i) => i.type === 'email' || USER.test(`${i.autocomplete} ${i.name} ${i.id} ${hostHints(i)}`) || USER_WORDS.test(words(i));
  const isPw = (i) => i.type === 'password' || i.autocomplete === 'current-password'; // also while "show password" makes it text
  // A one-time code box is no login field, masked or not: one digit wide, or called a code. Some sites put one-time-code
  // on a real username or password to stop managers, so its own words win.
  const isCode = (i, w = words(i), n = `${i.name} ${i.id} ${w}`) => i.maxLength === 1 || i.getBoundingClientRect().width < 64
    || (!USER_WORDS.test(w) && (/one.?time|otp|2fa|mfa|(verif\w*|enter|access).?code/i.test(n) || (i.autocomplete === 'one-time-code' && !/pass.?w/i.test(n))));
  // Only the focused field's form, so a search box elsewhere on the page is never taken for the username.
  // loose: with no password field, fall back to the only text field (the username step of a two-step login).
  // user is an input or undefined, never false: `false?.value` is undefined, and .trim() on it threw on every click.
  // card: an app's sign-in card (data-ward-site): its fields say what they are
  const loginFields = (loose, card) => {
    if (card) {
      const all = deepInputs(card).filter(visible), by = (a) => all.find((i) => i.autocomplete === a);
      return { all, user: by('username'), pw: by('current-password'), otp: by('one-time-code') };
    }
    const root = deepClosest(deepActive(), 'form') || document;
    const all = deepInputs(root).filter((i) => visible(i) && !isCode(i) && !(i.dataset && 'wardIgnore' in i.dataset)), pw = all.find(isPw);
    const texts = (pw ? all.slice(0, all.indexOf(pw)) : all).filter((i) => ['text', 'email', 'tel'].includes(i.type));
    // with a password: the text field before it, or the one in its form that says it is the username (a captcha or last name between)
    const user = pw ? (root !== document && texts.findLast(isUser)) || texts.at(-1) : texts.find(isUser) || (loose && texts.length === 1 ? texts[0] : undefined);
    return { all, user, pw };
  };

  let filling = false; // the fill focuses the fields; that must not reopen the menu under them
  // site: a card background.js trusts; the focused one naming it, else the newest
  globalThis.bwliteFill = (username, password, code, site, submit) => {
    const card = site && [deepClosest(deepActive(), '[data-ward-site]'), ...[...document.querySelectorAll('[data-ward-site]')].reverse()]
      .find((c) => c?.dataset.wardSite === site);
    if (site && !card) return false;
    const { user, pw, otp } = loginFields(true, card);
    let filled = false;
    const set = (el, v) => {
      filling = true;
      el.focus();
      filling = false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      filled = true;
    };
    if (user && username) set(user, username);
    if (pw && password) set(pw, password);
    if (otp && code) set(otp, code);
    if (code) navigator.clipboard.writeText(code).catch(() => {});
    if (submit === true && filled) {
      const step = pw ? (password && [user && username ? user : null, pw]) : user && username && loginFields(false, card).user === user && [user];
      const fields = step && step.filter(Boolean);
      const values = fields && fields.map((f) => f.value); // as the page left them after its own input handlers
      // background.js injects the submit rules (signin.js), which take this step
      if (fields) globalThis.wardSignInStep = [fields, values, Date.now()], ask({ wardSignIn: true });
    }
    return filled;
  };

  // Ward: the popup's look (popup.css): same colours, system font, letter avatars in the same hues. The page can't see
  // Settings > Appearance (popup storage), so these follow the system's light/dark.
  const THEME = `
    :host { all: initial; }
    .box { --bg: #151f1b; --panel: #1b2722; --raised: #24322c; --fg: #e4ece6; --muted: #8c9d94; --line: #2a3a33; --accent: #d6ac4f; --on-accent: #1c1505;
      box-sizing: border-box; background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 12px;
      box-shadow: 0 8px 24px #0000004d, 0 1px 3px #00000033; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    @media (prefers-color-scheme: light) { .box { --bg: #fafcfa; --panel: #eef3ef; --raised: #e3eae5; --fg: #12201a; --muted: #5b6b63;
      --line: #d2dcd5; --accent: #8a6512; --on-accent: #fff; box-shadow: 0 8px 24px #12201a1f, 0 1px 3px #12201a14; } }
    .box { animation: ward-in .14s cubic-bezier(.2, 0, 0, 1); }
    @keyframes ward-in { from { opacity: 0; transform: translateY(-4px) scale(.98); } }
    button { transition: background-color .1s, color .1s, filter .1s; }
    @media (prefers-reduced-motion: reduce) { .box { animation: none; } button { transition: none; } }`;
  // Ward: a closed menu or bar fades out (100 ms, opacity only) and takes no clicks meanwhile; at once with reduced motion
  const fadeOut = (host) => {
    if (!host) return;
    host.style.pointerEvents = 'none';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !host.animate) return host.remove();
    host.animate({ opacity: [1, 0] }, 100).finished.finally(() => host.remove());
  };
  // Ward local patch: the top layer. A modal <dialog> (chatgpt.com's sign-in), an open popover or a fullscreen element
  // paints above any z-index, and a modal dialog makes the rest of the page inert (no clicks). So Ward's own UI shows as
  // a popover, which puts it in the top layer above what is already there, inside the nearest such element: clickable
  // there, and a click on it is inside the dialog, so the dialog's light dismiss doesn't close it.
  // It follows the page: a dialog that opens, closes or is removed, a popover that toggles, fullscreen. After a move,
  // on.moved (the caller restarts its pause before a click counts); hidden by the page (hidePopover), on.hidden.
  const dialogs = document.getElementsByTagName('dialog'); // live: no document scan per page change
  const layerFor = (near) => {
    try {
      for (let n = near; n; n = n.parentElement || n.getRootNode().host) if (n.matches?.('dialog:modal, :popover-open, :fullscreen')) return n;
      for (let i = dialogs.length - 1; i >= 0; i--) if (dialogs[i].matches(':modal')) return dialogs[i];
      return document.fullscreenElement || document.documentElement;
    } catch { return document.documentElement; }
  };
  const onTop = (ui, near, on = {}) => {
    ui.popover = 'manual'; // before the caller's guard on attributes: nothing below writes one
    let placed = false;
    const place = () => {
      if (placed && !ui.parentNode) return stop(); // Ward removed it
      const at = layerFor(near), move = ui.parentNode !== at;
      if (placed && !move && !ui.matches(':popover-open')) return (stop(), on.hidden?.());
      if (move) at.append(ui); // a move hides a shown popover
      try { ui.showPopover(); } catch {} // already shown; or no popover API: a plain fixed element
      if (placed && move) on.moved?.();
      placed = true;
    };
    const watch = new MutationObserver(place);
    const stop = () => (watch.disconnect(), document.removeEventListener('toggle', place, true), document.removeEventListener('fullscreenchange', place));
    place();
    watch.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('toggle', place, true);
    document.addEventListener('fullscreenchange', place);
  };
  // for menu.js, which runs after this file in the same frame and world
  globalThis.wardPage = { ask, visible, deepInputs, loginFields, THEME, filling: () => filling, deepActive, deepClosest, realTarget, hostHints, fadeOut, onTop };

  // --- logins being submitted: background.js offers to save them after the page navigates
  // Ward: only a submit that follows real user input counts, at most one every 2 s, so a page can't script
  // submissions to probe whether a guessed password matches the saved one (no offer appears when it does).
  // Ward: and only password values the user typed (a trusted input event), so a page can't plant guesses.
  const typed = globalThis.bwliteTyped = new WeakMap(); // shared with formfill.js (same isolated world)
  // Ward: typing into something that looks like a card or address field asks background.js to watch this frame
  // (it injects formfill.js), so the card or address can be offered for saving after the form is submitted.
  const FORMISH = /cc-|card|cvv|cvc|csc|expir|\bexp|zip|postal|address|street|\bcity\b|first.?name|last.?name|given|family|phone/i;
  let watching = false;
  const note = (e) => {
    const el = realTarget(e);
    if (!e.isTrusted || !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
    typed.set(el, el.value);
    if (!watching && el.type !== 'password' && location.protocol === 'https:'
      && FORMISH.test(`${el.autocomplete} ${el.name} ${el.id} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${hostHints(el)}`)) {
      watching = true;
      ask({ wardWatch: true });
    }
  };
  document.addEventListener('input', note, true);
  document.addEventListener('change', note, true);
  let lastSent = '', lastAt = -1e9;
  function capture() {
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    // a watched card/address form (formfill.js) sends its draft; otherwise just say a form was submitted, which
    // completes a draft from a payment iframe (the Pay button is in this frame, the card fields in the iframe)
    if (globalThis.wardOnSubmit) globalThis.wardOnSubmit();
    else ask({ wardDraft: { submit: true } });
    const { all, user } = loginFields(true);
    const pws = all.filter((i) => i.type === 'password' && i.value && typed.get(i) === i.value);
    const username = user?.value.trim() || '';
    // no password yet: the username step of a two-step login, remembered for the password step
    const sig = `${username}\n${pws.at(-1)?.value || ''}`;
    if (sig === lastSent && performance.now() - lastAt < 2000) return; // the same values again: once is enough
    lastSent = sig, lastAt = performance.now();
    if (pws.length || username) ask({ bwliteSubmit: { username, password: pws.at(-1)?.value || '' } });
  }
  document.addEventListener('submit', capture, true);
  document.addEventListener('keydown', (e) => e.isTrusted && e.key === 'Enter' && realTarget(e) instanceof HTMLInputElement && capture(), true);
  document.addEventListener('click', (e) => e.isTrusted && deepClosest(realTarget(e), 'button, input[type=submit], [role=button]') && capture(), true);
  // a real focus in a one-time code field: background.js looks for a two-step setup QR code on the page (qrspot.js)
  let spotted;
  document.addEventListener('focusin', (e, f = realTarget(e)) => e.isTrusted && !spotted && window === top && f instanceof HTMLInputElement
    && /one-time|otp|2fa|mfa|code|token/i.test(`${f.autocomplete} ${f.name} ${f.id} ${f.placeholder}`) && (spotted = 1) && ask({ wardQrSpot: true }).then((r) => (spotted = r)), true);
}
