"use strict";

const QuestBook = (() => {
  const kinds = {
    quest: { id: "quest", label: "Квест", layer: "collectibles", icon: "stranger-missions" },
    event: { id: "event", label: "Встреча", layer: "activities", icon: "random-event" },
    vehicle: { id: "vehicle", label: "Транспорт", layer: "vehicles", icon: "vehicle-spawn" },
  };
  const savedKey = "leonida-atlas.bookmarks.v1";
  let stopWords;
  const pageTitle = document.title;
  let active = false, entries, loading, saved = new Set(), canSave = true;
  let guide = null, pin = null, rows = [], matches = [], limit = 32;
  let mapUrl = location.pathname, mapCamera, mapScroll, listScroll = 0;
  let type = "all", savedOnly = false, cluster = null;
  let browserFocus = null;

  function glyph(id) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + id);
    svg.append(use);
    return svg;
  }
  function urlFor(id, number, overview = false) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set("view", "quests");
    if (id) url.searchParams.set("quest", id);
    if (number) url.searchParams.set("step", number);
    if (overview) url.searchParams.set("map", 1);
    return url.pathname + url.search;
  }
  function jump(url, replace = false) {
    if (replace) history.replaceState(history.state, "", url);
    else history.pushState({ from: location.pathname + location.search }, "", url);
    route();
  }
  function returnTo(url) {
    if (history.state?.from === url) history.back();
    else jump(url, true);
  }
  function linkTo(a, url, fn) {
    a.href = url;
    a.addEventListener("click", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
      event.preventDefault();
      fn();
    });
  }
  function back() {
    if (guide && (pin || isOverview())) returnTo(urlFor(guide.id));
    else if (guide) returnTo(urlFor());
    else if (isOverview()) returnTo(urlFor());
    else if ($("quest-search").value || type !== "all" || savedOnly || cluster) reset();
    else returnTo(mapUrl);
  }
  function isOverview() { return new URLSearchParams(location.search).has("map"); }
  function key(text) {
    return normalize(text).replace(/(?:гта|gta) (?:6|vi)\b/g, " ").replace(/брон[еи]ров[а-я]*/g, "бронир")
      .replace(/маньяк[а-я]*/g, "маньяк").replace(/машин[а-я]*/g, "машин")
      .replace(/автомобил[а-я]*/g, "автомобил").replace(/инкассатор[а-я]*/g, "инкассатор")
      .replace(/ваис сити/g, "vice city").replace(/порт гел+хорн/g, "port gellhorn")
      .replace(/ки ленто/g, "key lento").replace(/амброзия/g, "ambrosia");
  }
  async function load() {
    const res = await fetch("./assets/quests.json?v=1");
    if (!res.ok) throw Error("quests");
    const data = await res.json();
    for (const g of data) {
      const cat = kinds[g.type];
      g.key = key([g.title, g.name, g.aliases, g.area, g.intro, g.tip, cat.label].join(" "));
      g.steps.forEach((s, i) => {
        s.key = key([s.title, s.area, s.text].join(" "));
        s.category = cat;
        s.number = i + 1;
        s.guideId = g.id;
        s.name = g.title + " · " + (s.title || s.area);
      });
    }
    entries = new Map(data.map(g => [g.id, g]));
    try {
      const values = JSON.parse(localStorage.getItem(savedKey) || "[]");
      if (Array.isArray(values)) saved = new Set(values.filter(id => entries.has(id)));
    } catch { canSave = false; }
  }
  function synchronizeSaved() {
    $("saved-only").setAttribute("aria-pressed", savedOnly);
    $("saved-only").querySelector("span").textContent = saved.size;
    if (!guide) return;
    const on = saved.has(guide.id);
    $("save-quest").setAttribute("aria-pressed", on);
    $("save-quest").querySelector("span").textContent = on ? "В закладках" : "В закладки";
    $("bookmark-notice").hidden = canSave;
  }
  function toggleSaved() {
    if (!guide) return;
    if (saved.has(guide.id)) saved.delete(guide.id);
    else saved.add(guide.id);
    try { localStorage.setItem(savedKey, JSON.stringify([...saved])); }
    catch { canSave = false; }
    synchronizeSaved();
  }
  function count(n) {
    return format.format(n) + " " + wordEnding(n, ["место", "места", "мест"]);
  }
  function search(changed = true) {
    if (!entries || guide) return;
    if (changed) {
      cluster = null;
      limit = 32;
      listScroll = 0;
    }
    const terms = key($("quest-search").value).split(" ").filter(t => t && !stopWords.has(t));
    matches = [];
    rows = [];
    for (const g of entries.values()) {
      if ((type !== "all" && g.type !== type) || (savedOnly && !saved.has(g.id))) continue;
      const needs = terms.filter(t => !g.key.includes(t));
      const places = g.steps.filter(s => (!cluster || cluster.has(s.id)) && needs.every(t => s.key.includes(t)));
      if (!places.length) continue;
      matches.push({ g, places });
      rows.push(...places);
    }
    $("quest-total").textContent = matches.length
      ? format.format(matches.length) + " " + wordEnding(matches.length, ["запись", "записи", "записей"]) + " · " + count(rows.length)
      : "Нет совпадений";
    $("quest-reset").hidden = !($("quest-search").value || cluster || savedOnly || type !== "all");
    $("quest-overview").hidden = !rows.length;
    for (const btn of document.querySelectorAll(".book-types button")) {
      btn.setAttribute("aria-pressed", btn.dataset.type === type);
    }
    synchronizeSaved();
    $("quest-list").replaceChildren();
    renderList(0);
    $("quest-scroll").scrollTop = listScroll;
    if (active && changed) fit(rows);
  }
  function reset() {
    type = "all";
    savedOnly = false;
    $("quest-search").value = "";
    search();
  }
  function renderList(start) {
    const fragment = document.createDocumentFragment();
    if (!matches.length) {
      const empty = savedOnly && !saved.size
        ? "Добавь задание в закладки, чтобы быстро вернуться к нему во время игры."
        : "Попробуй другое название, район или английское имя.";
      fragment.append(el("p", empty, "empty"));
    }
    for (const { g, places } of matches.slice(start, limit)) {
      const cat = kinds[g.type];
      const row = el("a", null, "book-row");
      const copy = el("span", null, "book-caption");
      let detail = g.area || (places.length > 1 ? count(places.length) : places[0].area);
      if (places.length !== g.steps.length && g.alternatives) detail = places[0].area + " · " + count(places.length);
      copy.append(el("strong", g.title), el("small", detail));
      const badge = categoryBadge(cat);
      badge.title = cat.label;
      row.append(badge, copy, glyph(saved.has(g.id) ? "bookmark" : "next"));
      const target = urlFor(g.id);
      linkTo(row, target, () => {
        browserFocus = g.id;
        jump(target);
        if (places.length < g.steps.length) revealStep(places[0]);
      });
      row.dataset.quest = g.id;
      fragment.append(row);
    }
    $("quest-list").append(fragment);
    $("quest-more").hidden = matches.length <= limit;
  }
  function source(label, url) {
    const a = el("a", label + " ↗");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  }
  function revealStep(place) {
    const row = $("quest-body").querySelector('[data-step="' + place.number + '"]');
    if (row && !mobileMap()) row.scrollIntoView({ block: "nearest" });
  }
  function mobileMap() {
    return mobile.matches && (Boolean(pin) || isOverview());
  }
  function showStep(s) {
    jump(urlFor(guide.id, s.number), Boolean(pin));
  }
  function renderGuide() {
    const g = guide;
    const body = $("quest-body");
    const cat = kinds[g.type];
    const label = el("div", null, "book-label");
    label.append(categoryBadge(cat), el("span", cat.label + (g.area ? " · " + g.area : "")));
    const heading = el("h2", g.title);
    heading.tabIndex = -1;
    body.replaceChildren(label, heading);
    if (g.title !== g.name) body.append(el("p", g.name, "english-name"));
    const notice = el("p", "Закладки сохранятся только до закрытия страницы.", "book-note");
    notice.id = "bookmark-notice";
    body.append(notice);
    synchronizeSaved();
    if (g.intro) body.append(el("p", g.intro, "book-intro"));
    if (g.type === "event") {
      body.append(el("p", "Здесь игроки видели эту встречу. Она может появиться не при каждом визите.", "book-note"));
    }
    if (g.steps.length > 1) {
      const heading = el("h3", (g.alternatives ? "Где искать" : "Маршрут") + " · " + count(g.steps.length));
      const overview = el("button", "На карте");
      overview.type = "button";
      overview.id = "guide-overview";
      overview.setAttribute("aria-label", "Показать все места на карте");
      overview.prepend(glyph("map"));
      overview.onclick = () => jump(urlFor(g.id, null, true));
      heading.append(overview);
      body.append(heading);
    }
    const steps = el("ol", null, "book-steps");
    for (const s of g.steps) {
      const item = el("li");
      const a = el("a", null, "book-step");
      a.dataset.step = s.number;
      const text = el("span");
      text.append(el("strong", s.title || s.area));
      if (s.text) text.append(el("span", s.text, "step-description"));
      const show = el("span", "На карте", "show-place");
      show.prepend(glyph("pin"));
      text.append(show);
      a.append(el("span", s.number, "step-number"), text);
      linkTo(a, urlFor(g.id, s.number), () => showStep(s));
      item.append(a);
      steps.append(item);
    }
    body.append(steps);
    if (g.tip) body.append(el("p", g.tip, "book-note"));
    if (g.spoiler) {
      const spoiler = el("details", null, "spoiler");
      spoiler.append(el("summary", "Показать развязку · Спойлер"), el("p", g.spoiler));
      body.append(spoiler);
    }
    const links = el("div", null, "source-links");
    for (const [name, url] of Object.entries(g.links || {})) links.append(source(name, url));
    links.append(source("Open GTA 6 Map", "https://github.com/fbritoferreira/gta6"),
      source("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"));
    const credit = el("footer", "Данные игроков от 24 декабря 2026 г. Координаты пересчитаны, тексты адаптированы.");
    credit.append(links);
    body.append(credit);
    body.scrollTop = 0;
    if (!mobileMap()) heading.focus({ preventScroll: true });
  }
  function dock() {
    const overview = isOverview() && mobile.matches;
    $("quest-dock").hidden = !active || (!pin && !overview);
    $("map-area").inert = active && mobile.matches && !mobileMap();
    $("quest-panel").hidden = !active || (mobileMap() && Boolean(entries));
    if ($("quest-dock").hidden) return;
    $("dock-back").querySelector("span").textContent = !guide ? "К списку"
      : mobile.matches ? (guide.type === "quest" ? "К заданию" : "К описанию") : "Обзор";
    $("dock-arrows").hidden = !pin || guide.steps.length === 1;
    if (pin) {
      $("quest-prev").disabled = pin.number === 1;
      $("quest-next").disabled = pin.number === guide.steps.length;
      const title = pin.title || pin.area;
      $("dock-place").replaceChildren(
        el("small", pin.number + " / " + guide.steps.length + (mobile.matches ? " · " + guide.title : "")),
        el("strong", title));
      if (pin.text) $("dock-place").append(el("span", pin.text));
    } else {
      $("dock-place").replaceChildren(el("strong", count(rows.length)));
    }
  }
  function select(places) {
    if (guide) {
      showStep(places.find(s => s !== pin) || places[0]);
    } else if (places.length === 1) {
      const s = places[0];
      jump(urlFor(s.guideId, s.number));
    } else {
      cluster = new Set(places.map(s => s.id));
      listScroll = 0;
      jump(urlFor(), true);
    }
  }
  function setMode(open) {
    if (open === active) return;
    active = open;
    if (open) {
      mapCamera = { ...camera };
      mapScroll = $("catalog").scrollTop;
      setPanel(false);
      clearDetail();
    }
    $("catalog").hidden = $("search-tools").hidden = $("top-count").hidden = open;
    $("quest-count").hidden = $("quest-panel").hidden = !open;
    $("nav-quests").setAttribute("aria-current", open ? "page" : "false");
    $("nav-map").setAttribute("aria-current", open ? "false" : "page");
    document.body.classList.toggle("quests-mode", open);
    updateStatus();
    resize();
    if (!open) {
      pin = guide = null;
      rows = [];
      camera = mapCamera;
      $("catalog").scrollTop = mapScroll;
      document.title = pageTitle;
      dock();
      renderResults();
      requestDraw();
      $("nav-map").focus({ preventScroll: true });
    }
  }
  function route() {
    const query = new URLSearchParams(location.search);
    const open = query.get("view") === "quests";
    if (active && !guide && entries && !$("quest-panel").hidden) listScroll = $("quest-scroll").scrollTop;
    setMode(open);
    if (!open) {
      mapUrl = location.pathname + location.search;
      return;
    }
    if (!entries) {
      const status = $("quest-loading");
      status.hidden = false;
      status.textContent = "Загружаем квесты…";
      $("map-area").inert = mobile.matches;
      if (!loading) {
        loading = load().then(() => { if (active) route(); }, () => {
          loading = null;
          status.textContent = "Не удалось загрузить квесты.";
          const retry = el("button", "Повторить", "secondary-button");
          retry.onclick = route;
          status.append(retry);
        });
      }
      return;
    }
    const previous = guide, previousPin = pin;
    guide = entries.get(query.get("quest")) || null;
    pin = guide?.steps[Number(query.get("step")) - 1] || null;
    $("quest-loading").hidden = true;
    $("quest-browser").hidden = Boolean(guide);
    $("quest-guide").hidden = !guide;
    $("quest-count").textContent = guide ? guide.name : "Обновлено 24 декабря 2026";
    document.title = (guide?.title || "Квесты и встречи") + " · Атлас Леониды";
    if (guide) {
      rows = guide.steps;
      if (guide !== previous) renderGuide();
      if (pin) {
        camera.scale = Math.min(maximumScale, Math.max(.54, minimumScale * 24));
        camera.x = pin.x;
        camera.y = pin.y - screenHeight * (mobile.matches ? .12 : .04) / camera.scale;
      } else if (guide !== previous || previousPin || isOverview()) fit(rows);
    } else {
      search(false);
      fit(rows);
    }
    dock();
    if (guide) {
      for (const a of $("quest-body").querySelectorAll(".book-step")) {
        a.setAttribute("aria-current", Number(a.dataset.step) === pin?.number ? "step" : "false");
      }
      if (pin || (previousPin && previous === guide)) revealStep(pin || previousPin);
    } else if (!mobileMap()) {
      const row = browserFocus && $("quest-list").querySelector('[data-quest="' + browserFocus + '"]');
      (row || $("quest-heading")).focus({ preventScroll: true });
    }
    if (mobileMap()) $("dock-back").focus({ preventScroll: true });
    requestDraw();
  }
  function init() {
    stopWords = new Set(["как", "где", "найти", "встретить", "получить", "искать",
      "взять", "находится", "в", "на", "игре"].map(normalize));
    linkTo($("nav-map"), "./", () => { if (active) returnTo(mapUrl); });
    linkTo($("nav-quests"), urlFor(), () => {
      if (!active) jump(urlFor());
      else if (guide || isOverview()) returnTo(urlFor());
      else $("quest-search").focus();
    });
    $("quest-search").addEventListener("input", () => search());
    $("quest-search").addEventListener("keydown", event => {
      if (event.key === "Enter") $("quest-list").querySelector("a")?.click();
    });
    for (const btn of document.querySelectorAll(".book-types button")) {
      btn.onclick = () => { type = btn.dataset.type; search(); };
    }
    $("quest-more").onclick = () => { limit += 48; renderList(limit - 48); };
    $("quest-reset").onclick = reset;
    $("quest-overview").onclick = () => jump(urlFor(null, null, true));
    $("quest-back").onclick = () => returnTo(urlFor());
    $("save-quest").onclick = toggleSaved;
    $("saved-only").onclick = () => { savedOnly = !savedOnly; search(); };
    $("dock-back").onclick = back;
    $("quest-prev").onclick = () => showStep(rows[pin.number - 2]);
    $("quest-next").onclick = () => showStep(rows[pin.number]);
    window.addEventListener("popstate", route);
    mobile.addEventListener("change", () => { if (active) dock(); });
    route();
  }
  return {
    init, back, select,
    get active() { return active; },
    get rows() { return rows; },
    get pin() { return pin; },
    get numbered() { return Boolean(guide); },
  };
})();
