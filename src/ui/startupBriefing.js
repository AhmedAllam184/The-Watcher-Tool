// Startup briefing: a modal with the latest items that matter in Egypt and
// Saudi Arabia, shown on every page load once the loading screen has left.
// Data comes from GET /api/briefing (server/providers/briefing.js).

export const BRIEFING_ENDPOINT = '/api/briefing';
export const BRIEFING_TIMEOUT_MS = 30_000;

const CATEGORY_LABEL = Object.freeze({
  conflict: 'CONFLICT',
  accident: 'ACCIDENT',
  alert: 'ALERT',
  quake: 'QUAKE',
  fire: 'FIRE',
  news: 'NEWS',
  unusual: 'UNUSUAL',
  military: 'MILITARY',
  space: 'SPACE',
});

/** "5 min ago", "3 h ago", "2 d ago"; empty for an unusable time. */
export function relativeTime(iso, now = Date.now()) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function categoryLabel(category) {
  return CATEGORY_LABEL[category] ?? CATEGORY_LABEL.news;
}

/** Only http(s) links are ever rendered as links. */
export function safeUrl(url) {
  return /^https?:\/\//i.test(String(url ?? '')) ? String(url) : null;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Render one country section into a new element. */
export function renderCountry(doc, country, now = Date.now()) {
  const section = el(doc, 'section', 'sb-country');
  section.dataset.country = country.code;
  const heading = el(doc, 'h3', 'sb-country-name', country.name);
  section.append(heading);
  const items = Array.isArray(country.items) ? country.items : [];
  const sky = Array.isArray(country.sky) ? country.sky : [];
  if (!items.length) {
    section.append(el(doc, 'p', 'sb-empty', 'Nothing major in the last 24 h'));
  } else section.append(renderList(doc, items, now));
  if (sky.length) {
    section.append(el(doc, 'h4', 'sb-group-name', 'Sky & space'));
    section.append(renderList(doc, sky, now));
  }
  return section;
}

function renderList(doc, items, now) {
  const list = el(doc, 'ul', 'sb-list');
  for (const item of items) {
    const li = el(doc, 'li', 'sb-item');
    const meta = el(doc, 'div', 'sb-meta');
    const chip = el(
      doc,
      'span',
      `sb-chip sb-chip-${CATEGORY_LABEL[item.category] ? item.category : 'news'}`,
      categoryLabel(item.category),
    );
    meta.append(chip);
    const when = relativeTime(item.time, now);
    meta.append(
      el(
        doc,
        'span',
        'sb-time',
        [when, item.source].filter(Boolean).join(' · '),
      ),
    );
    const href = safeUrl(item.url);
    let title;
    if (href) {
      title = el(doc, 'a', 'sb-title', String(item.title ?? ''));
      title.href = href;
      title.target = '_blank';
      title.rel = 'noopener noreferrer';
    } else {
      title = el(doc, 'span', 'sb-title', String(item.title ?? ''));
    }
    li.append(meta, title);
    if (item.summary)
      li.append(el(doc, 'p', 'sb-summary', String(item.summary)));
    list.append(li);
  }
  return list;
}

/**
 * Create the modal and start loading. Returns {close, element, loaded} where
 * `loaded` settles once the content (or error state) is rendered.
 */
export function openStartupBriefing({
  doc = document,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const previousFocus = doc.activeElement;
  const backdrop = el(doc, 'div', 'sb-backdrop');
  backdrop.id = 'startup-briefing';
  const card = el(doc, 'div', 'sb-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'sb-title');
  card.tabIndex = -1;

  const header = el(doc, 'header', 'sb-header');
  const brand = el(doc, 'div', 'sb-brand');
  const h2 = el(doc, 'h2', 'sb-wordmark');
  h2.id = 'sb-title';
  h2.append('THE ');
  h2.append(el(doc, 'span', 'title-accent', 'WATCHER'));
  brand.append(h2, el(doc, 'p', 'sb-credit', 'by Ahmed Allam'));
  const closeButton = el(doc, 'button', 'sb-close', '×');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Close briefing');
  header.append(brand, closeButton);

  const sub = el(doc, 'p', 'sb-sub', 'Latest that matters');
  const body = el(doc, 'div', 'sb-body');
  body.setAttribute('aria-live', 'polite');
  body.append(el(doc, 'p', 'sb-status', 'Loading the latest updates...'));
  card.append(header, sub, body);
  backdrop.append(card);

  let closed = false;
  const controller = new AbortController();
  const close = () => {
    if (closed) return;
    closed = true;
    controller.abort();
    doc.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (previousFocus && typeof previousFocus.focus === 'function')
      previousFocus.focus();
  };
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const nodes = [...card.querySelectorAll(FOCUSABLE)];
    if (!nodes.length) {
      event.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = doc.activeElement;
    if (event.shiftKey && (active === first || !card.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !card.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }
  closeButton.addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  doc.addEventListener('keydown', onKey, true);
  doc.body.append(backdrop);
  closeButton.focus();

  const timer = setTimeout(() => controller.abort(), BRIEFING_TIMEOUT_MS);
  const loaded = (async () => {
    try {
      const res = await fetchImpl(BRIEFING_ENDPOINT, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (closed) return;
      body.replaceChildren();
      const countries = Array.isArray(data?.countries) ? data.countries : [];
      if (!countries.length) throw new Error('empty response');
      const t = now();
      for (const country of countries)
        body.append(renderCountry(doc, country, t));
      const failed = (data.sources ?? []).filter((s) => s.status === 'failed');
      if (failed.length)
        body.append(
          el(
            doc,
            'p',
            'sb-note',
            `Some sources are unavailable right now (${failed.map((s) => s.name).join(', ')}).`,
          ),
        );
    } catch {
      if (closed) return;
      body.replaceChildren(
        el(
          doc,
          'p',
          'sb-status sb-error',
          'The briefing could not be loaded right now. Try again later.',
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  })();
  return { close, element: backdrop, loaded };
}

/**
 * Open the briefing once the loading screen has gone (or after a fallback
 * delay), on every page load. `?briefing=0` suppresses it.
 */
export function scheduleStartupBriefing({
  win = window,
  doc = document,
  open = () => openStartupBriefing({ doc }),
  fallbackMs = 12_000,
} = {}) {
  if (new URLSearchParams(win.location?.search ?? '').get('briefing') === '0')
    return () => {};
  let done = false;
  let observer = null;
  let timer = null;
  const fire = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    clearTimeout(timer);
    // Let the loading screen's fade finish before the modal appears.
    setTimeout(open, 700);
  };
  const screen = doc.getElementById('loading-screen');
  if (!screen || screen.classList.contains('hidden')) fire();
  else {
    observer = new win.MutationObserver(() => {
      if (screen.classList.contains('hidden')) fire();
    });
    observer.observe(screen, { attributes: true, attributeFilter: ['class'] });
    timer = setTimeout(fire, fallbackMs);
  }
  return () => {
    done = true;
    observer?.disconnect();
    clearTimeout(timer);
  };
}
