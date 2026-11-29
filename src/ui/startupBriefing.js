// Startup briefing: a modal with the latest items that matter in Egypt and
// Saudi Arabia, shown on every page load once the loading screen has left.
// Data comes from GET /api/briefing (server/providers/briefing.js).

export const BRIEFING_ENDPOINT = '/api/briefing';
export const BRIEFING_TIMEOUT_MS = 30_000;
export const BRIEFING_SCOPES = Object.freeze([
  Object.freeze({ id: 'ALL', label: 'All' }),
  Object.freeze({ id: 'EG', label: 'Egypt' }),
  Object.freeze({ id: 'SA', label: 'Saudi Arabia' }),
  Object.freeze({ id: 'WORLD', label: 'World' }),
]);
export const BRIEFING_WINDOWS = Object.freeze([
  Object.freeze({ hours: 6, label: '6h' }),
  Object.freeze({ hours: 24, label: '24h' }),
  Object.freeze({ hours: 48, label: '2 days' }),
]);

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

/** Window event the map listens for (see installFlyToListener in camera.js). */
export const FLY_TO_EVENT = 'watcher:fly-to';
export const FLY_TO_HEIGHT_M = 100_000;

const hasPoint = (item) =>
  Number.isFinite(item?.lat) && Number.isFinite(item?.lon);

/**
 * Render one country section into a new element. `onShowOnMap(item)` runs when
 * a "Show on map" button is pressed.
 */
export function renderCountry(
  doc,
  country,
  now = Date.now(),
  { onShowOnMap = () => {}, hours = 24 } = {},
) {
  const section = el(doc, 'section', 'sb-country');
  section.dataset.country = country.code;
  const heading = el(doc, 'h3', 'sb-country-name', country.name);
  section.append(heading);
  const items = Array.isArray(country.items) ? country.items : [];
  const sky = Array.isArray(country.sky) ? country.sky : [];
  if (!items.length) {
    const span = hours === 48 ? '2 days' : `${hours} h`;
    section.append(
      el(doc, 'p', 'sb-empty', `No major news reported in the last ${span}`),
    );
  } else section.append(renderList(doc, items, now, onShowOnMap));
  if (sky.length) {
    section.append(el(doc, 'h4', 'sb-group-name', 'Sky & space'));
    section.append(renderList(doc, sky, now, onShowOnMap));
  }
  return section;
}

function renderItem(doc, item, now, onShowOnMap, id) {
  const li = el(doc, 'li', 'sb-item');
  const toggle = el(doc, 'button', 'sb-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  const meta = el(doc, 'div', 'sb-meta');
  meta.append(
    el(
      doc,
      'span',
      `sb-chip sb-chip-${CATEGORY_LABEL[item.category] ? item.category : 'news'}`,
      categoryLabel(item.category),
    ),
  );
  const when = relativeTime(item.time, now);
  const stamp = [when, item.source].filter(Boolean).join(' · ');
  meta.append(el(doc, 'span', 'sb-time', stamp));
  const title = String(item.title ?? '');
  toggle.append(meta, el(doc, 'span', 'sb-title', title));

  const detail = el(doc, 'div', 'sb-detail');
  detail.id = id;
  detail.hidden = true;
  detail.append(el(doc, 'p', 'sb-detail-title', title));
  if (item.summary)
    detail.append(el(doc, 'p', 'sb-summary', String(item.summary)));
  detail.append(el(doc, 'p', 'sb-detail-meta', stamp));
  const actions = el(doc, 'div', 'sb-actions');
  const rawLinks =
    Array.isArray(item.links) && item.links.length
      ? item.links
      : item.url
        ? [{ label: item.urlLabel || 'Open source', url: item.url }]
        : [];
  const seenUrls = new Set();
  for (const entry of rawLinks) {
    const href = safeUrl(entry?.url);
    if (!href || seenUrls.has(href)) continue;
    seenUrls.add(href);
    const link = el(
      doc,
      'a',
      'sb-action',
      String(entry?.label || 'Open source'),
    );
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
  }
  if (hasPoint(item)) {
    const show = el(
      doc,
      'button',
      'sb-action',
      String(item.mapLabel || 'Show on map'),
    );
    show.type = 'button';
    show.addEventListener('click', () => onShowOnMap(item));
    actions.append(show);
  }
  if (actions.children.length) detail.append(actions);

  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    detail.hidden = !open;
  });
  li.append(toggle, detail);
  return li;
}

let itemCounter = 0;

function renderList(doc, items, now, onShowOnMap) {
  const list = el(doc, 'ul', 'sb-list');
  for (const item of items) {
    itemCounter += 1;
    list.append(
      renderItem(doc, item, now, onShowOnMap, `sb-detail-${itemCounter}`),
    );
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
  onEnableLayer = null,
} = {}) {
  const existing = doc.getElementById('startup-briefing');
  if (existing) {
    existing.querySelector('.sb-close')?.focus?.();
    return {
      close: () => existing.querySelector('.sb-close')?.click?.(),
      element: existing,
      loaded: Promise.resolve(),
    };
  }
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
  const filters = el(doc, 'div', 'sb-filters');
  const scopeGroup = el(doc, 'div', 'sb-filter-group');
  scopeGroup.setAttribute('role', 'group');
  scopeGroup.setAttribute('aria-label', 'Region filter');
  const timeGroup = el(doc, 'div', 'sb-filter-group');
  timeGroup.setAttribute('role', 'group');
  timeGroup.setAttribute('aria-label', 'Time window filter');

  let activeScope = 'ALL';
  let activeHours = 24;
  let lastData = null;

  const scopeButtons = BRIEFING_SCOPES.map((scope) => {
    const btn = el(doc, 'button', 'sb-pill', scope.label);
    btn.type = 'button';
    btn.dataset.scope = scope.id;
    btn.setAttribute('aria-pressed', String(scope.id === activeScope));
    scopeGroup.append(btn);
    return btn;
  });
  const timeButtons = BRIEFING_WINDOWS.map((winOpt) => {
    const btn = el(doc, 'button', 'sb-pill', winOpt.label);
    btn.type = 'button';
    btn.dataset.hours = String(winOpt.hours);
    btn.setAttribute('aria-pressed', String(winOpt.hours === activeHours));
    timeGroup.append(btn);
    return btn;
  });
  filters.append(scopeGroup, timeGroup);

  const body = el(doc, 'div', 'sb-body');
  body.setAttribute('aria-live', 'polite');
  body.append(el(doc, 'p', 'sb-status', 'Gathering the latest updates...'));
  card.append(header, sub, filters, body);
  backdrop.append(card);

  let closed = false;
  let controller = null;
  let timer = null;
  const close = () => {
    if (closed) return;
    closed = true;
    controller?.abort();
    clearTimeout(timer);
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

  const showOnMap = (item) => {
    close();
    const hasScopedPoints =
      Array.isArray(item.points) && item.points.length > 0;
    if (!hasScopedPoints && item.layer && typeof onEnableLayer === 'function') {
      try {
        Promise.resolve(onEnableLayer(item.layer)).catch(() => {});
      } catch {
        /* best-effort layer activation */
      }
    }
    const height =
      Number.isFinite(item.flyHeight) && item.flyHeight > 0
        ? item.flyHeight
        : FLY_TO_HEIGHT_M;
    (doc.defaultView ?? window).dispatchEvent(
      new CustomEvent(FLY_TO_EVENT, {
        detail: {
          lat: item.lat,
          lon: item.lon,
          height,
          ...(item.layer && !hasScopedPoints ? { layer: item.layer } : {}),
          ...(hasScopedPoints
            ? { points: item.points, title: item.title }
            : {}),
        },
      }),
    );
  };

  const renderData = (data) => {
    body.replaceChildren();
    const allCountries = Array.isArray(data?.countries) ? data.countries : [];
    const visible =
      activeScope === 'ALL'
        ? allCountries
        : allCountries.filter((c) => c.code === activeScope);
    if (!visible.length) {
      body.append(
        el(doc, 'p', 'sb-empty', 'No updates for this filter right now.'),
      );
      return;
    }
    const t = now();
    const hours = data?.hours ?? activeHours;
    for (const country of visible)
      body.append(
        renderCountry(doc, country, t, { onShowOnMap: showOnMap, hours }),
      );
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
  };

  const loadForHours = async (hours) => {
    controller?.abort();
    clearTimeout(timer);
    const currentController = new AbortController();
    controller = currentController;
    timer = setTimeout(() => currentController.abort(), BRIEFING_TIMEOUT_MS);
    body.replaceChildren(
      el(doc, 'p', 'sb-status', 'Gathering the latest updates...'),
    );
    try {
      const url =
        hours === 24
          ? BRIEFING_ENDPOINT
          : `${BRIEFING_ENDPOINT}?hours=${encodeURIComponent(hours)}`;
      const res = await fetchImpl(url, {
        signal: currentController.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (closed || controller !== currentController) return;
      const countries = Array.isArray(data?.countries) ? data.countries : [];
      if (!countries.length) throw new Error('empty response');
      lastData = data;
      renderData(data);
    } catch {
      if (closed || controller !== currentController) return;
      body.replaceChildren(
        el(
          doc,
          'p',
          'sb-status sb-error',
          'The briefing could not be loaded right now. Try again later.',
        ),
      );
    } finally {
      if (controller === currentController) clearTimeout(timer);
    }
  };

  for (const btn of scopeButtons) {
    btn.addEventListener('click', () => {
      activeScope = btn.dataset.scope;
      for (const b of scopeButtons)
        b.setAttribute('aria-pressed', String(b === btn));
      if (lastData) renderData(lastData);
    });
  }
  for (const btn of timeButtons) {
    btn.addEventListener('click', () => {
      const nextHours = Number(btn.dataset.hours) || 24;
      if (nextHours === activeHours && lastData) return;
      activeHours = nextHours;
      for (const b of timeButtons)
        b.setAttribute('aria-pressed', String(b === btn));
      void loadForHours(activeHours);
    });
  }

  const loaded = loadForHours(activeHours);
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

/**
 * Wire the desktop (#briefing-btn) and mobile (#mobile-briefing) toolbar
 * buttons so the user can reopen "Latest that matters" at any time.
 */
export function installBriefingTriggers({
  doc = document,
  open = () => openStartupBriefing({ doc }),
} = {}) {
  const onClick = (event) => {
    const target = event.target?.closest?.('#briefing-btn, #mobile-briefing');
    if (!target) return;
    open();
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}
