'use strict';
// Lost & Found — одностраничный сайт. Данные хранит server.py в базе SQLite.

const CATS = {
    docs: ['Документы'], electronics: ['Электроника'], keys: ['Ключи'],
    bags: ['Сумки и кошельки'], clothes: ['Одежда'], pets: ['Животные'],
    jewelry: ['Украшения'], other: ['Другое'],
};
const COLORS = {
    черный: '#262626', белый: '#f1f1f1', серый: '#8a8f96', серебристый: '#c4c8cc', синий: '#2f5fd0',
    красный: '#d23c3c', зеленый: '#2e9b57', желтый: '#f0c232', коричневый: '#7b4b2a', розовый: '#ef8fb3', другой: '#b5896a',
};
const CITIES = {
    Астана: [51.128, 71.43], Алматы: [43.238, 76.946], Шымкент: [42.315, 69.587], Караганда: [49.806, 73.085],
    Актобе: [50.283, 57.167], Тараз: [42.9, 71.367], Павлодар: [52.287, 76.967], 'Усть-Каменогорск': [49.948, 82.628],
    Семей: [50.411, 80.227], Атырау: [47.117, 51.883], Костанай: [53.214, 63.624], Кызылорда: [44.853, 65.509],
    Уральск: [51.233, 51.367], Петропавловск: [54.875, 69.162], Актау: [43.65, 51.167], Темиртау: [50.055, 72.964],
    Туркестан: [43.297, 68.252], Кокшетау: [53.283, 69.383], Талдыкорган: [45.017, 78.383], Экибастуз: [51.723, 75.323],
};
const CITY = CITIES[localStorage.getItem('lf_city')] ? localStorage.getItem('lf_city') : 'Астана';
const CENTER = CITIES[CITY];
const citySelect = () => `<select class="lang city" aria-label="Город" onchange="localStorage.setItem('lf_city', this.value); location.reload()">
  ${Object.keys(CITIES).map(c => `<option value="${c}" ${c === CITY ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
const LOGO = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="9" fill="#2d4bd2"/><path d="M11 23V11h11M29 17v12H18" fill="none" stroke="#fff" stroke-width="4.2"/><circle cx="19.6" cy="19.6" r="3" fill="#fff"/></svg>`;

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const fmtDate = d => new Date(d).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = t => new Date(t).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const typeLabel = t => t === 'lost' ? 'Потеряно' : 'Найдено';
const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;

/* ---------- Данные с сервера ---------- */

let db = null;
const hists = new Map(); // гистограммы фото считаются в браузере один раз на каждый URL

// Токен в sessionStorage: в двух вкладках можно войти разными людьми и проверить чат.
// У админ-панели свой ключ, чтобы вход в панель не означал вход на сайт в той же вкладке.
const ADMIN_PAGE = document.body.dataset.page === 'admin';
const TOKEN_KEY = ADMIN_PAGE ? 'lf_admin_token' : 'lf_token';
const token = () => sessionStorage.getItem(TOKEN_KEY);
const me = () => db.me;

async function api(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    let res;
    try {
        res = await fetch('/api/' + path, { method, headers, body: body && JSON.stringify(body) });
    } catch {
        throw new Error('Нет связи с сервером. Проверьте, что сайт запущен, и попробуйте ещё раз.');
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token()) sessionStorage.removeItem(TOKEN_KEY);
    if (!res.ok) throw new Error(data.error || 'Сервер недоступен. Запустите python server.py');
    return data;
}

async function refresh() {
    db = await api('GET', 'state');
    await Promise.all(db.items.filter(it => !hists.has(it.photo)).map(async it => hists.set(it.photo, await imageHist(it.photo))));
    for (const it of db.items) it.hist = hists.get(it.photo);
}

// Действие пользователя: запрос, свежие данные, перерисовка. Ошибку сервера показываем как есть.
async function act(method, path, body) {
    try {
        const result = await api(method, path, body);
        await refresh();
        route();
        return result;
    } catch (e) {
        toast(e.message, 'error');
        return null;
    }
}

/* ---------- Окна и уведомления ---------- */

// Своё окно вместо confirm/prompt: в стиле сайта, фокус внутри, Esc закрывает. Возвращает true/текст или null.
function ask({ title, text = '', ok = 'Да', cancel = 'Отмена', danger = false, input = null }) {
    return new Promise(resolve => {
        const d = document.createElement('dialog');
        d.className = 'dlg';
        d.innerHTML = `<form method="dialog">
      <h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}
      ${input ? `<label>${esc(input.label)}<textarea name="v" rows="3" maxlength="500" autofocus placeholder="${esc(input.placeholder || '')}"></textarea></label><p class="field-err" role="alert"></p>` : ''}
      <div class="btns"><button value="cancel" class="btn btn-outline">${cancel}</button><button value="ok" class="btn ${danger ? 'btn-danger' : ''}">${ok}</button></div>
    </form>`;
        document.body.append(d);
        const form = d.querySelector('form');
        form.addEventListener('submit', e => {
            if (!input || e.submitter?.value !== 'ok' || form.v.value.trim()) return;
            e.preventDefault();
            form.querySelector('.field-err').textContent = input.required;
            form.v.focus();
        });
        d.addEventListener('close', () => {
            const value = d.returnValue === 'ok' ? (input ? form.v.value.trim() : true) : null;
            d.remove();
            resolve(value);
        });
        d.showModal();
    });
}

// Короткое сообщение внизу экрана вместо alert: не блокирует страницу и исчезает само.
function toast(text, kind = '') {
    let box = document.getElementById('toasts');
    if (!box) {
        box = Object.assign(document.createElement('div'), { id: 'toasts', className: 'toasts' });
        box.setAttribute('aria-live', 'polite');
        document.body.append(box);
    }
    const t = Object.assign(document.createElement('div'), { className: 'toast ' + kind, textContent: text });
    box.append(t);
    setTimeout(() => t.remove(), kind === 'error' ? 7000 : 4000);
}

/* ---------- Фото ---------- */

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

async function imageHist(src) {
    try {
        const img = await loadImage(src);
        const c = document.createElement('canvas');
        c.width = c.height = 32;
        const ctx = c.getContext('2d');
        // Берём центральную половину кадра: там обычно сам предмет, а фон не перебивает его цвет.
        ctx.drawImage(img, img.width / 4, img.height / 4, img.width / 2, img.height / 2, 0, 0, 32, 32);
        return colorHist(ctx.getImageData(0, 0, 32, 32).data);
    } catch {
        return null; // без гистограммы сравнение просто пропустит фото
    }
}

// Уменьшаем фото перед отправкой, чтобы база не разрасталась.
async function readPhoto(file, max = 800) {
    const url = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
    });
    const img = await loadImage(url);
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
}

/* ---------- Общие помощники ---------- */

const visibleItems = () => db.items.filter(it => it.status !== 'hidden' && !db.users.find(u => u.id === it.ownerId)?.blocked);
const userName = id => db.users.find(u => u.id === id)?.name || 'Пользователь';

// Короткая справка об авторе: давно ли на сайте и сколько вещей вернулось через его объявления.
function trust(userId) {
    const x = db.users.find(u => u.id === userId);
    if (!x) return '';
    const since = new Date(x.since).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }).replace(/^(\S+)/, m => ({ январь: 'января', февраль: 'февраля', март: 'марта', апрель: 'апреля', май: 'мая', июнь: 'июня', июль: 'июля', август: 'августа', сентябрь: 'сентября', октябрь: 'октября', ноябрь: 'ноября', декабрь: 'декабря' }[m] || m));
    return `на сайте с ${since.replace(' г.', '')} · ${x.returns ? count(x.returns, 'возврат', 'возврата', 'возвратов') + ' через сайт' : 'возвратов пока нет'}`;
}

const safetyKey = () => 'lf_safety_hidden:v1:' + me()?.id;
function safetyOpen() {
    // На телефоне советы по умолчанию свёрнуты, чтобы переписка помещалась на экран.
    const byDefault = !matchMedia('(max-width: 760px)').matches;
    try { const v = localStorage.getItem(safetyKey()); return v === null ? byDefault : v !== '1'; } catch { return byDefault; }
}
function rememberSafety(open) {
    try { localStorage.setItem(safetyKey(), open ? '0' : '1'); } catch { /* без хранилища советы просто останутся открытыми */ }
}

// Советы зависят от роли: у кого вещь, тот проверяет приметы; кто её ищет, тот их называет.
function safetyTips(it) {
    const iHoldIt = it && (it.type === 'found' ? it.ownerId === me().id : it.ownerId !== me().id);
    const first = iHoldIt
        ? 'Попросите назвать приметы, которых нет в объявлении: содержимое, царапины, наклейки. Так вы убедитесь, что вещь его.'
        : 'Назовите приметы, которых нет в объявлении: содержимое, царапины, наклейки. Так нашедший убедится, что вещь ваша.';
    return `<details class="safety" ${safetyOpen() ? 'open' : ''} ontoggle="rememberSafety(this.open)">
    <summary>Как безопасно вернуть вещь</summary>
    <ul>
      <li>${first}</li>
      <li>Встречайтесь днём в людном месте: в торговом центре, у охраны, у входа в метро.</li>
      <li>Не переводите деньги заранее и никому не называйте коды из SMS.</li>
    </ul>
  </details>`;
}
const scoreClass = s => s >= 70 ? 'high' : s >= 45 ? 'mid' : '';


function requireLogin() {
    const u = me();
    if (!u) location.hash = '#/login?next=' + encodeURIComponent(location.hash);
    return u;
}

function makeMap(el, center = CENTER, zoom = 12) {
    if (!window.L) { el.innerHTML = '<p class="empty">Карта не загрузилась: нет подключения к интернету.</p>'; return null; }
    const map = L.map(el).setView(center, zoom);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    return map;
}

const pin = (it, map) => L.circleMarker([it.lat, it.lng], {
    radius: 9, color: '#fff', weight: 2, fillOpacity: 1,
    fillColor: it.type === 'lost' ? '#b8472c' : '#23784f',
}).addTo(map);

function search(items, q) {
    const words = q.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean);
    return items.filter(it => {
        const hay = [it.title, it.desc, it.brand, it.place, it.color, CATS[it.category][0]].join(' ').toLowerCase().replace(/ё/g, 'е');
        return words.every(w => hay.includes(w));
    });
}

function card(it) {
    const [catName] = CATS[it.category];
    return `<article class="card">
    <a href="#/item/${it.id}" class="card-img" tabindex="-1">
      <img src="${esc(it.photo)}" alt="${esc(it.title)}" loading="lazy">
      <span class="badge ${it.type}">${typeLabel(it.type)}</span>
      ${it.status === 'returned' ? '<span class="badge returned">Возвращено</span>' : ''}
    </a>
    <div class="card-body">
      <span><span class="chip">${icon(it.category, 'i-sm')}${catName}</span></span>
      <h3><a href="#/item/${it.id}">${esc(it.title)}</a></h3>
      <p class="desc">${esc(it.desc)}</p>
      <p class="meta"><span>${icon('map', 'i-sm')}${esc(it.place)}</span><span>${icon('date', 'i-sm')}${fmtDate(it.date)}</span></p>
    </div>
  </article>`;
}

const grid = (items, empty) => items.length ? `<div class="grid">${items.map(card).join('')}</div>` : `<p class="empty">${empty}</p>`;
const count = (n, one, few, many) => `${n} ${plural(n, one, few, many)}`;

/* ---------- Совпадения ---------- */

const verdict = s => s >= 70 ? 'Очень похоже' : s >= 45 ? 'Похоже' : 'Слабое сходство';

// Объясняем процент словами: 2–3 самых сильных совпавших признака и одно предупреждение.
function reasons(src, m) {
    const p = m.parts, it = m.item, found = [];
    if (p.place > 0.3) {
        const d = km(src, it);
        found.push([p.place, d < 0.3 ? 'то же место' : `${d < 1 ? Math.round(d * 1000) + ' м' : d.toFixed(1) + ' км'} друг от друга`]);
    }
    if (p.date > 0.5) {
        const days = Math.round(Math.abs(Date.parse(it.date) - Date.parse(src.date)) / 864e5);
        found.push([p.date, days === 0 ? 'в тот же день' : `${days} ${plural(days, 'день', 'дня', 'дней')} разницы`]);
    }
    if (p.brand === 1) found.push([1, `бренд ${it.brand}`]);
    if (p.color === 1) found.push([0.9, 'тот же цвет']);
    if (p.photo >= 0.7) found.push([p.photo, 'похожее фото']);
    if (p.text >= 0.4) found.push([p.text, 'похожее описание']);
    const list = found.sort((a, b) => b[0] - a[0]).slice(0, 3).map(r => `<li>${esc(r[1])}</li>`);
    if (!p.category) list.push('<li class="warn">другая категория</li>');
    return list.length ? `<ul class="reasons">${list.join('')}</ul>` : '';
}

const level = v => v >= 0.7 ? 'high' : v >= 0.4 ? 'mid' : 'low';

const factors = m => `<details class="factors"><summary>Как посчитан процент</summary><div class="parts">${Object.entries(m.parts).map(([k, v]) =>
    `<div>${PART_LABELS[k]} <b>${Math.round(v * 100)}%</b><div class="bar"><i class="${level(v)}" style="width:${v * 100}%"></i></div></div>`).join('')}</div></details>`;

function contactBtn(it, cls = 'btn btn-sm') {
    if (it.status !== 'active' || me()?.id === it.ownerId) return '';
    return `<button class="${cls}" onclick="openChat('${it.id}')">Написать ${it.type === 'found' ? 'нашедшему' : 'владельцу'}</button>`;
}

const scoreBadge = s => `<div class="score ${scoreClass(s)}"><b>${s}%</b><span>${verdict(s)}</span></div>`;

function matchRow(m, src) {
    const it = m.item;
    return `<article class="match">
    <a class="match-photo" href="#/item/${it.id}" tabindex="-1"><img src="${esc(it.photo)}" alt="${esc(it.title)}"></a>
    <div class="match-body">
      <span class="status ${it.type}">${typeLabel(it.type)}</span>
      <h3><a href="#/item/${it.id}">${esc(it.title)}</a></h3>
      <p class="muted">${esc(it.place)} · ${fmtDate(it.date)}</p>
      ${reasons(src, m)}
      ${factors(m)}
    </div>
    <div class="match-side">${scoreBadge(m.score)}${contactBtn(it)}</div>
  </article>`;
}

/* ---------- Шапка и роутер ---------- */

// Иконки нижней панели: один штрих 1.8, сетка 24.
const ICON = {
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
    match: '<circle cx="9" cy="12" r="5"/><circle cx="15" cy="12" r="5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    map: '<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z"/>',
    flag: '<path d="M5 21V4h12l-2 4 2 4H5"/>',
    clip: '<path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>',
    date: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    docs: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
    electronics: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
    keys: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v3M21 12v2"/>',
    bags: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    clothes: '<path d="M8 4L3 7l2 4 3-1v10h8V10l3 1 2-4-5-3a4 4 0 0 1-8 0z"/>',
    pets: '<circle cx="6.5" cy="10" r="1.6"/><circle cx="10" cy="6" r="1.6"/><circle cx="14" cy="6" r="1.6"/><circle cx="17.5" cy="10" r="1.6"/><path d="M12 11.5c-3 0-5 3-5 5 0 2 2 3 5 2 3 1 5 0 5-2 0-2-2-5-5-5z"/>',
    jewelry: '<circle cx="12" cy="15" r="6"/><path d="M9 4h6l-3 5z"/>',
    other: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
};
const icon = (name, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

function renderHeader(active) {
    const u = me();
    const unread = u ? db.notifs.filter(n => n.userId === u.id && !n.read).length : 0;
    const link = (href, text, key) => `<a href="#/${href}" class="${active === key ? 'on' : ''}">${text}</a>`;
    const tab = (href, ico, text, keys) => `<a href="#/${href}" class="${keys.includes(active) ? 'on' : ''}" ${keys.includes(active) ? 'aria-current="page"' : ''}>${icon(ico)}<span>${text}</span></a>`;
    document.getElementById('header').innerHTML = `
    <div class="navbar"><div class="wrap">
      <a class="logo" href="#/">${LOGO}<b>Lost<i>&amp;</i>Found</b></a>
      ${citySelect()}
      ${langSelect()}
      <form class="hsearch" role="search" onsubmit="event.preventDefault(); location.hash='#/listings?q='+encodeURIComponent(this.q.value)">
        <input name="q" type="search" placeholder="Что вы ищете? Например, чёрный рюкзак" aria-label="Поиск по объявлениям">
        <button aria-label="Найти">${icon('search')}</button>
      </form>
      <div class="user">${u
            ? `<a class="hicon bell" href="#/profile?tab=notifs" aria-label="Уведомления, непрочитанных: ${unread}">${icon('bell')}${unread ? `<i>${unread}</i>` : ''}</a>
           <a class="hicon" href="#/profile?tab=favs" aria-label="Избранное">${icon('star')}</a>
           <a class="hicon" href="#/profile" aria-label="Профиль: ${esc(u.name)}">${icon('user')}</a>
           <button class="btn-link" onclick="logout()">Выйти</button>`
            : `<a class="hicon" href="#/login" aria-label="Войти">${icon('user')}</a><a class="hlogin" href="#/login">Войти</a>`}
      </div>
      <div class="m-top">
        ${citySelect()}
        ${langSelect()}
        <a href="#/map" aria-label="Карта" class="${active === 'map' ? 'on' : ''}">${icon('map')}</a>
        ${u ? `<a class="bell" href="#/profile?tab=notifs" aria-label="Уведомления, непрочитанных: ${unread}">${icon('bell')}${unread ? `<i>${unread}</i>` : ''}</a>` : ''}
      </div>
    </div></div>
    <div class="subnav"><div class="wrap">
      <nav aria-label="Главное меню">
        ${link('listings', 'Все объявления', 'listings')}${link('listings?type=lost', 'Потерянные', '')}${link('listings?type=found', 'Найденные', '')}
        ${link('match', 'Умный подбор', 'match')}${link('map', 'Карта находок', 'map')}${link('chat', 'Сообщения', 'chat')}
      </nav>
      <a class="btn btn-sm" href="#/new">${icon('plus')}Разместить объявление</a>
    </div></div>
    <nav class="tabbar" aria-label="Разделы">
      ${tab('listings', 'list', 'Объявления', ['listings', 'item'])}
      ${tab('match', 'match', 'Подбор', ['match'])}
      <a href="#/new" class="tab-new ${active === 'new' ? 'on' : ''}" aria-label="Разместить объявление">${icon('plus')}<span>Разместить</span></a>
      ${tab('chat', 'chat', 'Чат', ['chat'])}
      ${u ? tab('profile', 'user', esc(u.name.split(' ')[0]), ['profile']) : tab('login', 'user', 'Войти', ['login', 'register'])}
    </nav>`;
}

const routes = {
    '': homeView, listings: listingsView, item: itemView, new: newView, edit: editView, match: matchView, map: mapView,
    profile: profileView, chat: chatView, login: loginView, register: registerView,
};

function route() {
    if (ADMIN_PAGE) return adminView();
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    const [name, arg] = path.split('/');
    renderHeader(name);
    $app.classList.remove('home');
    (routes[name] || notFound)(arg, new URLSearchParams(qs));
}

function notFound() {
    $app.innerHTML = '<div class="empty"><h1 class="h2">Страница не найдена</h1><a class="btn" href="#/">На главную</a></div>';
}

/* ---------- Главная ---------- */

function homeView() {
    const items = visibleItems();
    const active = items.filter(i => i.status === 'active');
    const returned = items.filter(i => i.status === 'returned').length;
    const counts = Object.keys(CATS).map(k => [k, items.filter(i => i.category === k).length]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
    const latest = [...active].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);

    const photoOf = k => items.find(i => i.category === k)?.photo;
    const heroItem = items.find(i => i.id === 'i4') || active[0];
    $app.classList.add('home');
    $app.innerHTML = `
    <section class="hero" ${heroItem ? `style="--hero-img: url('${esc(heroItem.photo)}')"` : ''}>
      <div class="hero-text">
        <h1>Потеряли вещь?<br>Найдём вместе</h1>
        <p class="lead">Сравним ваше объявление с находками по всему городу и покажем похожие</p>
        <div class="btns"><a class="btn btn-white" href="#/new?type=lost">Я потерял вещь</a><a class="btn btn-line" href="#/new?type=found">Я нашёл вещь</a></div>
      </div>
    </section>

    <ul class="perks">
      <li><span class="perk-ico">${icon('plus')}</span><div><b>Бесплатно</b><small>для всех объявлений</small></div></li>
      <li><span class="perk-ico">${icon('match')}</span><div><b>Умный подбор</b><small>фото, место и дата</small></div></li>
      <li><span class="perk-ico">${icon('chat')}</span><div><b>Чат на сайте</b><small>без номера телефона</small></div></li>
      <li><span class="perk-ico">${icon('shield')}</span><div><b>Модерация</b><small>${count(returned, 'вещь вернулась', 'вещи вернулись', 'вещей вернулись')} к владельцам</small></div></li>
    </ul>

    <section class="tiles">${counts.slice(0, 6).map(([k, n]) => `<a class="tile" href="#/listings?cat=${k}" style="--tile-img: url('${esc(photoOf(k))}')"><b>${CATS[k][0]}</b><small>${count(n, 'объявление', 'объявления', 'объявлений')}</small></a>`).join('')}</section>

    <section class="block">
      <div class="section-head"><h2>Новые объявления</h2><a class="more" href="#/listings">Все объявления</a></div>
      <div class="pills" role="tablist">
        ${[['all', 'Все'], ['lost', 'Потеряно'], ['found', 'Найдено']].map(([k, t], i) => `<button role="tab" aria-selected="${!i}" class="${i ? '' : 'on'}" onclick="homeTab(this, '${k}')">${t}</button>`).join('')}
      </div>
      <div id="home-grid">${grid(latest, 'Объявлений пока нет. Разместите первое.')}</div>
    </section>

    <section class="block">
      <h2>Часто ищут</h2>
      <div class="chips">${['Чёрный рюкзак', 'iPhone', 'Ключи', 'Кошелёк', 'Удостоверение', 'Корги', 'AirPods', 'Куртка Columbia'].map(q => `<a class="qchip" href="#/listings?q=${encodeURIComponent(q)}">${q}</a>`).join('')}</div>
    </section>

    <section class="block">
      <h2>Как вернуть вещь</h2>
      <ol class="how-list">
        <li><span class="how-num">1</span><div><h3>Разместите объявление</h3><p>Фото, пара слов о вещи, место на карте и дата. Особую примету оставьте при себе: по ней вы узнаете хозяина.</p></div></li>
        <li><span class="how-num">2</span><div><h3>Посмотрите подбор</h3><p>Сайт сравнит фото, цвет, бренд, место и дату и покажет похожие находки с процентом и объяснением.</p></div></li>
        <li><span class="how-num">3</span><div><h3>Напишите в чат</h3><p>Договоритесь о встрече прямо на сайте. Номер телефона показывать не нужно.</p></div></li>
        <li><span class="how-num">4</span><div><h3>Отметьте возврат</h3><p>Когда вещь у хозяина, обе стороны подтверждают передачу, и объявление закрывается.</p></div></li>
      </ol>
    </section>`;
}

function homeTab(btn, type) {
    btn.parentElement.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-selected', b === btn); });
    const items = visibleItems().filter(i => i.status === 'active' && (type === 'all' || i.type === type)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
    document.getElementById('home-grid').innerHTML = grid(items, 'Здесь пока пусто.');
}

/* ---------- Объявления ---------- */

function listingsView(_, q) {
    const text = q.get('q') || '', type = q.get('type') || '', cat = q.get('cat') || '', show = q.get('show') || 'active';
    let items = visibleItems().filter(i => show === 'all' || i.status === 'active');
    if (type) items = items.filter(i => i.type === type);
    if (cat) items = items.filter(i => i.category === cat);
    if (text) items = search(items, text);
    items.sort((a, b) => b.createdAt - a.createdAt);

    const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
    $app.innerHTML = `
    <div class="section-head"><h1 class="h2">Объявления</h1><a class="btn" href="#/new">+ Разместить объявление</a></div>
    <form class="filters panel" onchange="this.requestSubmit()" onsubmit="event.preventDefault(); location.hash='#/listings?'+new URLSearchParams(new FormData(this))">
      <label class="grow">Поиск<input name="q" type="search" value="${esc(text)}" placeholder="Название, бренд, место…"></label>
      <label>Статус<select name="type">${opt('', 'Все', type)}${opt('lost', 'Потеряно', type)}${opt('found', 'Найдено', type)}</select></label>
      <label>Категория<select name="cat">${opt('', 'Все категории', cat)}${Object.entries(CATS).map(([k, [n]]) => opt(k, n, cat)).join('')}</select></label>
      <label>Показать<select name="show">${opt('active', 'Только активные', show)}${opt('all', 'Включая возвращённые', show)}</select></label>
    </form>
    <p class="muted">${count(items.length, 'объявление', 'объявления', 'объявлений')}${text || type || cat || show !== 'active' ? ' · <a href="#/listings">Сбросить фильтры</a>' : ''}</p>
    ${grid(items, 'По этому запросу объявлений нет. Попробуйте другие слова или сбросьте фильтры.')}`;
}

function itemView(id) {
    const it = db.items.find(i => i.id === id);
    if (!it || (it.status === 'hidden' && me()?.role !== 'admin')) return notFound();
    const u = me();
    const own = u?.id === it.ownerId;
    const fav = u?.favs.includes(it.id);
    const matches = findMatches(it, visibleItems()).filter(m => m.score >= 45 || (m.score >= 40 && m.item.category === it.category)).slice(0, 4);

    $app.innerHTML = `
    <p><a href="#/listings">← Все объявления</a></p>
    <div class="item-layout">
      <div>
        <div class="item-photo"><img src="${esc(it.photo)}" alt="${esc(it.title)}"></div>
        <div id="minimap" class="minimap"></div>
      </div>
      <div class="panel">
        <span class="status ${it.type}">${typeLabel(it.type)}</span>
        ${it.status === 'returned' ? '<span class="status" style="background:var(--header)">Возвращено владельцу</span>' : ''}
        ${it.status === 'hidden' ? '<span class="status" style="background:var(--muted)">Скрыто модератором</span>' : ''}
        <h1 class="h2" style="margin-top:12px">${esc(it.title)}</h1>
        <p>${esc(it.desc)}</p>
        <dl class="facts">
          <dt>Категория</dt><dd>${CATS[it.category][0]}</dd>
          <dt>Цвет</dt><dd>${esc(cap(it.color)) || '—'}</dd>
          <dt>Бренд</dt><dd>${esc(it.brand) || '—'}</dd>
          <dt>${it.type === 'lost' ? 'Где потеряно' : 'Где найдено'}</dt><dd>${esc(it.place)}</dd>
          <dt>Дата</dt><dd>${fmtDate(it.date)}</dd>
          <dt>Автор</dt><dd>${esc(userName(it.ownerId))}<small class="trust">${trust(it.ownerId)}</small></dd>
        </dl>
        <div class="btns">${own
            ? `${it.status === 'active' ? `<button class="btn btn-found" onclick="markReturned('${it.id}')">${it.type === 'lost' ? 'Вещь нашлась' : 'Вернул владельцу'}</button>
             <a class="btn btn-outline" href="#/edit/${it.id}">Изменить</a>` : ''}
             <button class="btn btn-danger" onclick="deleteItem('${it.id}')">Удалить объявление</button>`
            : `${contactBtn(it, 'btn')}
             <button class="btn btn-outline" onclick="toggleFav('${it.id}')">${icon('star', fav ? 'i-fill' : '')}${fav ? 'В избранном' : 'В избранное'}</button>
             <button class="btn btn-outline" onclick="complain('${it.id}')">${icon('flag')}Пожаловаться</button>`}
        </div>
      </div>
    </div>
    <section class="section">
      <div class="section-head"><h2>Возможные совпадения</h2><a class="btn btn-outline btn-sm" href="#/match/${it.id}">Все совпадения →</a></div>
      ${matches.length ? matches.map(m => matchRow(m, it)).join('') : '<p class="empty">Похожих объявлений пока нет. Если появится очень похожее, придёт уведомление.</p>'}
    </section>`;

    const map = makeMap(document.getElementById('minimap'), [it.lat, it.lng], 14);
    if (map) pin(it, map);
}

function toggleFav(id) {
    if (requireLogin()) act('POST', `items/${id}/fav`);
}

async function complain(id) {
    if (!requireLogin()) return;
    const reason = await ask({
        title: 'Пожаловаться на объявление', ok: 'Отправить жалобу',
        input: { label: 'Что не так с объявлением?', placeholder: 'Например: мошенничество, спам, чужие личные данные', required: 'Опишите причину, чтобы модератор понял, что проверять.' },
    });
    if (reason && await act('POST', `items/${id}/complaints`, { reason })) toast('Жалоба отправлена. Модератор проверит объявление.');
}

async function markReturned(id) {
    const it = db.items.find(i => i.id === id);
    if (await ask({ title: `Закрыть «${it.title}» как возвращённое?`, text: 'Объявление перейдёт в историю возвратов, вернуть его в поиск будет нельзя.', ok: 'Закрыть объявление' })) act('POST', `items/${id}/returned`);
}

async function deleteItem(id) {
    const it = db.items.find(i => i.id === id);
    if (!await ask({ title: `Удалить объявление «${it?.title}»?`, text: 'Переписка по нему тоже удалится. Отменить это нельзя.', ok: 'Удалить', danger: true })) return;
    if (await act('DELETE', `items/${id}`) && location.hash.startsWith('#/item/')) location.hash = '#/listings';
}

/* ---------- Создание объявления ---------- */

function newView(_, q) {
    if (requireLogin()) itemForm(null, q.get('type') === 'found' ? 'found' : 'lost');
}

function editView(id) {
    const u = requireLogin();
    if (!u) return;
    const it = db.items.find(i => i.id === id);
    if (!it || it.ownerId !== u.id || it.status !== 'active') return notFound();
    itemForm(it, it.type);
}

const FIELD_CHECKS = {
    title: v => v.trim() ? '' : 'Напишите, что это за вещь.',
    category: v => v ? '' : 'Выберите категорию.',
    date: v => !v ? 'Укажите дату.' : v > day(0) ? 'Дата не может быть позже сегодняшней.' : '',
    desc: v => v.trim() ? '' : 'Опишите приметы: по ним владелец или нашедший узнает вещь.',
    place: v => v.trim() ? '' : 'Напишите, где это было.',
};

function setFieldError(form, name, msg) {
    form.querySelector('#e-' + name).textContent = msg;
    const input = form.elements[name];
    if (input?.setAttribute) msg ? input.setAttribute('aria-invalid', 'true') : input.removeAttribute('aria-invalid');
}

// Одна форма на создание и правку. it = null — новое объявление.
function itemForm(it, type) {
    const v = k => esc(it?.[k] ?? '');
    const err = k => `<small class="field-err" id="e-${k}"></small>`;
    const sel = (a, b) => a === b ? 'selected' : '';
    const lost = type === 'lost';
    $app.innerHTML = `
    <form class="panel form-wide" id="newForm" novalidate>
      <h1 class="h2">${it ? 'Изменить объявление' : 'Новое объявление'}</h1>
      ${it ? '' : `<div class="type-switch" role="radiogroup" aria-label="Тип объявления">
        <label><input type="radio" name="type" value="lost" ${lost ? 'checked' : ''}><span class="l">Я потерял вещь</span></label>
        <label><input type="radio" name="type" value="found" ${lost ? '' : 'checked'}><span class="f">Я нашёл вещь</span></label>
      </div>`}
      <label>Название предмета *<input name="title" required maxlength="80" value="${v('title')}" aria-describedby="e-title" placeholder="Например: чёрный рюкзак Nike">${err('title')}</label>
      <div class="field">
        <span class="flabel">Фотография <span class="muted">(необязательно, но с фото подбор точнее)</span></span>
        <label class="drop" id="drop">
          <input name="photo" type="file" accept="image/jpeg,image/png" class="sr-only">
          <img id="preview" class="preview ${it ? '' : 'hidden'}" src="${it ? esc(it.photo) : ''}" alt="Фото объявления">
          <span class="drop-text"><b>${it ? 'Заменить фото' : 'Выберите фото'}</b> или перетащите его сюда<small>JPG или PNG</small></span>
        </label>
        ${err('photo')}
      </div>
      <div class="row">
        <label>Цвет<select name="color"><option value="">Не указан</option>${Object.keys(COLORS).map(c => `<option value="${c}" ${sel(c, it?.color)}>${cap(c)}</option>`).join('')}</select></label>
        <label>Бренд<input name="brand" maxlength="40" value="${v('brand')}" placeholder="Apple, Nike…"></label>
        <label>Категория *<select name="category" required aria-describedby="e-category"><option value="">Выберите</option>${Object.entries(CATS).map(([k, [n]]) => `<option value="${k}" ${sel(k, it?.category)}>${n}</option>`).join('')}</select>${err('category')}</label>
        <label><span data-when>${lost ? 'Когда потеряли' : 'Когда нашли'}</span> *<input name="date" type="date" required max="${day(0)}" value="${it ? v('date') : day(0)}" aria-describedby="e-date">${err('date')}</label>
      </div>
      <label>Подробное описание *<textarea name="desc" required maxlength="1000" aria-describedby="e-desc" placeholder="Особые приметы, содержимое, наклейки, царапины…">${v('desc')}</textarea>${err('desc')}</label>
      <label><span data-where>${lost ? 'Где потеряли' : 'Где нашли'}</span> *<input name="place" required maxlength="100" value="${v('place')}" aria-describedby="e-place" placeholder="Например: ТРЦ Mega, фудкорт">${err('place')}</label>
      <p class="muted" style="margin:0">Нажмите на карту, чтобы отметить место *: по нему подбор ищет вещи поблизости.</p>
      <div id="pickmap" class="pickmap" aria-describedby="e-map"></div>
      ${err('map')}
      <div class="btns">
        <button class="btn" style="padding:14px 32px">${it ? 'Сохранить изменения' : 'Опубликовать'}</button>
        ${it ? `<a class="btn btn-outline" href="#/item/${it.id}">Отмена</a>` : ''}
      </div>
    </form>`;

    const form = document.getElementById('newForm');
    let point = it ? { lat: it.lat, lng: it.lng } : null;
    let photo = null; // новое фото; при правке null значит «оставить прежнее»
    const map = makeMap(document.getElementById('pickmap'), point ? [point.lat, point.lng] : CENTER, point ? 14 : 12);
    if (map) {
        let marker = point && L.marker([point.lat, point.lng]).addTo(map);
        map.on('click', e => {
            point = e.latlng;
            marker ? marker.setLatLng(e.latlng) : (marker = L.marker(e.latlng).addTo(map));
            setFieldError(form, 'map', '');
        });
    }

    form.querySelectorAll('[name=type]').forEach(r => r.addEventListener('change', () => {
        const isLost = form.elements.type.value === 'lost';
        form.querySelector('[data-when]').textContent = isLost ? 'Когда потеряли' : 'Когда нашли';
        form.querySelector('[data-where]').textContent = isLost ? 'Где потеряли' : 'Где нашли';
    }));

    const drop = document.getElementById('drop');
    const takePhoto = async file => {
        if (!file) return;
        setFieldError(form, 'photo', '');
        if (!/^image\/(jpeg|png)$/.test(file.type)) return setFieldError(form, 'photo', 'Подойдёт только JPG или PNG.');
        try {
            photo = await readPhoto(file);
            Object.assign(document.getElementById('preview'), { src: photo, className: 'preview' });
        } catch {
            photo = null;
            setFieldError(form, 'photo', 'Не удалось открыть фото. Попробуйте другой файл JPG или PNG.');
        }
    };
    form.photo.onchange = () => takePhoto(form.photo.files[0]);
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); takePhoto(e.dataTransfer.files[0]); });

    // После первой ошибки поле перепроверяется на ходу, чтобы подсказка исчезала сразу после исправления.
    form.addEventListener('input', e => {
        const check = FIELD_CHECKS[e.target.name];
        if (check && e.target.hasAttribute('aria-invalid')) setFieldError(form, e.target.name, check(e.target.value));
    });

    form.onsubmit = async e => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(form));
        const bad = Object.entries(FIELD_CHECKS).filter(([k, check]) => {
            const msg = check(String(f[k] ?? ''));
            setFieldError(form, k, msg);
            return msg;
        }).map(([k]) => k);
        setFieldError(form, 'map', point ? '' : 'Отметьте место на карте.');
        if (bad.length) return form.elements[bad[0]].focus();
        if (!point) return document.getElementById('pickmap').scrollIntoView({ behavior: 'smooth', block: 'center' });

        const item = {
            type: it ? it.type : f.type, title: f.title.trim(), desc: f.desc.trim(), category: f.category, color: f.color,
            brand: f.brand.trim(), place: f.place.trim(), lat: point.lat, lng: point.lng, date: f.date, photo,
        };
        const btn = form.querySelector('button.btn');
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = it ? 'Сохраняем…' : 'Публикуем…';
        if (it) {
            if (await act('PUT', `items/${it.id}`, item)) {
                toast('Изменения сохранены');
                location.hash = '#/item/' + it.id;
            }
        } else {
            // Сильные совпадения отправляем вместе с объявлением: сервер уведомит их авторов.
            const hist = photo && await imageHist(photo);
            item.matches = findMatches({ ...item, id: 'new', hist }, visibleItems()).filter(m => m.score >= 60).map(m => ({ id: m.item.id, score: m.score }));
            const created = await act('POST', 'items', item);
            if (created) location.hash = '#/match/' + created.id;
        }
        btn.disabled = false;
        btn.textContent = label;
    };
}

/* ---------- Умный подбор ---------- */

function matchView(id) {
    const u = me();
    const items = visibleItems().filter(i => i.status === 'active');
    const mine = u ? items.filter(i => i.ownerId === u.id) : [];
    const src = items.find(i => i.id === id) || mine[0] || items[0];
    if (!src) return ($app.innerHTML = '<h1 class="h2">Умный подбор</h1><p class="empty">Пока нет объявлений для сравнения.</p>');
    const [best, ...rest] = findMatches(src, items).filter(m => m.score >= 25);
    const strong = rest.filter(m => m.score >= 45);
    const weak = rest.filter(m => m.score < 45 && m.item.category === src.category).slice(0, 6);
    const option = i => `<option value="${i.id}" ${i.id === src.id ? 'selected' : ''}>${typeLabel(i.type)}: ${esc(i.title)}</option>`;
    const figure = it => `<figure>
      <a href="#/item/${it.id}"><img src="${esc(it.photo)}" alt="${esc(it.title)}"></a>
      <figcaption><span class="status ${it.type}">${typeLabel(it.type)}</span><b>${esc(it.title)}</b><small>${esc(it.place)} · ${fmtDate(it.date)}</small></figcaption>
    </figure>`;

    $app.innerHTML = `
    <div class="match-head">
      <div>
        <h1>Умный подбор <span class="tag">AI</span></h1>
        <p class="muted">Сравниваем фото, описание, место и дату с объявлениями противоположного типа и объясняем, почему вещь может быть вашей.</p>
      </div>
      <label class="picker">Подбираем для
        <select onchange="location.hash='#/match/'+this.value">
          ${mine.length ? `<optgroup label="Мои объявления">${mine.map(option).join('')}</optgroup>` : ''}
          <optgroup label="Все объявления">${items.filter(i => !mine.includes(i)).map(option).join('')}</optgroup>
        </select>
      </label>
    </div>

    ${best ? `<section class="best" aria-label="Лучшее совпадение">
      <div class="pair">
        ${figure(src)}
        <div class="best-score ${scoreClass(best.score)}"><b>${best.score}<small>%</small></b><span>${verdict(best.score)}</span></div>
        ${figure(best.item)}
      </div>
      <div class="best-foot">
        ${reasons(src, best) || '<p>Совпадают только общие признаки.</p>'}
        <div class="btns">${contactBtn(best.item, 'btn')}<a class="btn btn-ghost" href="#/item/${best.item.id}">Открыть объявление</a></div>
      </div>
      ${factors(best)}
    </section>` : `<div class="panel empty"><h2>Совпадений пока нет</h2><p>Как только появится похожее объявление, мы пришлём уведомление.</p></div>`}

    ${strong.length ? `<section class="section"><h2>Ещё похожие</h2>${strong.map(m => matchRow(m, src)).join('')}</section>` : ''}
    ${weak.length ? `<details class="section weak"><summary>Слабые совпадения: ${weak.length}</summary>${weak.map(m => matchRow(m, src)).join('')}</details>` : ''}

    <section class="section how">
      <h2>Как работает подбор</h2>
      <dl>
        <div><dt>Фото</dt><dd>Сравниваем цветовой профиль снимков, 25% оценки.</dd></div>
        <div><dt>Описание</dt><dd>Ищем общие слова в названии и описании, 20%.</dd></div>
        <div><dt>Категория, цвет, бренд</dt><dd>Проверяем совпадение, 35% вместе.</dd></div>
        <div><dt>Место и дата</dt><dd>Ближе 8 км и не раньше даты потери, 20%.</dd></div>
      </dl>
    </section>`;
}

/* ---------- Карта ---------- */

function mapView(_, q) {
    const type = q.get('type') || '', cat = q.get('cat') || '', period = q.get('period') || '';
    let items = visibleItems().filter(i => i.status === 'active');
    if (type) items = items.filter(i => i.type === type);
    if (cat) items = items.filter(i => i.category === cat);
    if (period) items = items.filter(i => i.date >= day(+period));
    const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;

    $app.innerHTML = `
    <div class="section-head"><h1 class="h2">Карта потерь и находок</h1></div>
    <form class="filters panel" onchange="location.hash='#/map?'+new URLSearchParams(new FormData(this))" onsubmit="event.preventDefault()">
      <label>Показать<select name="type">${opt('', 'Всё', type)}${opt('lost', 'Места потери', type)}${opt('found', 'Места находок', type)}</select></label>
      <label>Категория<select name="cat">${opt('', 'Все категории', cat)}${Object.entries(CATS).map(([k, [n]]) => opt(k, n, cat)).join('')}</select></label>
      <label>Период<select name="period">${opt('', 'За всё время', period)}${opt('3', 'За 3 дня', period)}${opt('7', 'За неделю', period)}${opt('30', 'За месяц', period)}</select></label>
    </form>
    <div class="map-layout">
      <div>
        <div id="bigmap"></div>
        <div class="legend"><span><i class="dot" style="background:var(--lost)"></i>Потеряно</span><span><i class="dot" style="background:var(--found)"></i>Найдено</span><span class="muted">Объявлений на карте: ${items.length}</span></div>
      </div>
      <aside class="panel">
        <h3>Ближайшие объявления</h3>
        <button class="btn btn-outline btn-sm" id="locate">Показать рядом со мной</button>
        <p class="muted" id="nearFrom" style="font-size:.85rem">Расстояние от центра города</p>
        <div id="nearList"></div>
      </aside>
    </div>`;

    const map = makeMap(document.getElementById('bigmap'));
    if (map) {
        for (const it of items) {
            pin(it, map).bindPopup(`<b>${esc(it.title)}</b><br>${typeLabel(it.type)} · ${fmtDate(it.date)}<br><a href="#/item/${it.id}">Подробнее</a>`);
        }
    }

    const showNear = (lat, lng) => {
        const near = items.map(it => [it, km({ lat, lng }, it)]).sort((a, b) => a[1] - b[1]).slice(0, 6);
        document.getElementById('nearList').innerHTML = near.map(([it, d]) => `
      <a class="near" href="#/item/${it.id}"><img src="${esc(it.photo)}" alt=""><span><b>${esc(it.title)}</b><small>${typeLabel(it.type)} · ${d.toFixed(1)} км</small></span></a>`).join('') || '<p class="muted">По этим фильтрам объявлений нет.</p>';
    };
    showNear(...CENTER);

    document.getElementById('locate').onclick = () => {
        if (!navigator.geolocation) return toast('Этот браузер не умеет определять местоположение. Объявления показаны от центра города.', 'error');
        navigator.geolocation.getCurrentPosition(p => {
            showNear(p.coords.latitude, p.coords.longitude);
            document.getElementById('nearFrom').textContent = 'Расстояние от вас';
            if (map) map.setView([p.coords.latitude, p.coords.longitude], 13);
        }, () => toast('Не удалось определить, где вы. Разрешите сайту доступ к местоположению в настройках браузера и нажмите кнопку ещё раз.', 'error'));
    };
}

/* ---------- Личный кабинет ---------- */

function profileView(_, q) {
    const u = requireLogin();
    if (!u) return;
    const tab = q.get('tab') || 'data';
    const myItems = db.items.filter(i => i.ownerId === u.id);
    const myNotifs = db.notifs.filter(n => n.userId === u.id).sort((a, b) => b.at - a.at);
    const unread = myNotifs.filter(n => !n.read).length;
    const active = myItems.filter(i => i.status !== 'returned').length;
    const tabs = [['data', 'Личные данные'], ['items', 'Мои объявления', active], ['matches', 'Возможные совпадения'], ['favs', 'Избранное', u.favs.length], ['returns', 'История возвратов', myItems.filter(i => i.status === 'returned').length], ['notifs', 'Уведомления']];

    let body = '';
    if (tab === 'data') {
        body = `${myItems.length ? '' : `<section class="panel start">
      <h2>С чего начать</h2>
      <p>Разместите объявление. Умный подбор сразу покажет похожие, а о новых совпадениях и сообщениях вы узнаете из уведомлений.</p>
      <div class="btns"><a class="btn btn-lost" href="#/new?type=lost">Я потерял вещь</a><a class="btn btn-found" href="#/new?type=found">Я нашёл вещь</a></div>
    </section>`}
    <form class="panel" onsubmit="saveProfile(event)">
      <h2>Личные данные</h2>
      <label>Имя<input name="name" required maxlength="60" value="${esc(u.name)}"></label>
      <div class="row">
        <label>Email<input value="${esc(u.email)}" disabled></label>
        <label>Телефон<input name="phone" maxlength="20" value="${esc(u.phone)}"></label>
        <label>Город<input name="city" maxlength="40" value="${esc(u.city)}"></label>
      </div>
      <button class="btn">Сохранить</button> <span id="saved" class="muted"></span>
    </form>`;
    } else if (tab === 'items') {
        body = `<div class="section-head"><h2>Мои объявления</h2><a class="btn btn-sm" href="#/new">+ Новое объявление</a></div>${grid(myItems.filter(i => i.status !== 'returned'), 'Активных объявлений нет. Потеряли или нашли что-то? Разместите объявление.')}`;
    } else if (tab === 'matches') {
        const blocks = myItems.filter(i => i.status === 'active').map(i => {
            const ms = findMatches(i, visibleItems()).filter(m => m.score >= 45).slice(0, 3);
            return ms.length ? `<h3>Для «${esc(i.title)}»</h3>${ms.map(m => matchRow(m, i)).join('')}` : '';
        }).join('');
        body = `<h2>Возможные совпадения</h2>${blocks || '<p class="empty">Для ваших объявлений пока нет похожих. Если появится очень похожее, придёт уведомление.</p>'}`;
    } else if (tab === 'favs') {
        body = `<h2>Избранное</h2>${grid(visibleItems().filter(i => u.favs.includes(i.id)), 'В избранном пусто. Нажмите «В избранное» на странице объявления, чтобы сохранить его здесь.')}`;
    } else if (tab === 'returns') {
        body = `<h2>История возвратов</h2>${grid(myItems.filter(i => i.status === 'returned'), 'Здесь появятся ваши вещи, которые вернулись к владельцам.')}`;
    } else if (tab === 'notifs') {
        body = `<div class="section-head"><h2>Уведомления</h2>${unread ? '<button class="btn btn-outline btn-sm" onclick="readAll()">Отметить все прочитанными</button>' : ''}</div>
      ${myNotifs.map(n => `<div class="notif ${n.read ? '' : 'new'}"><a href="${esc(n.link)}">${esc(n.text)}</a><small>${fmtTime(n.at)}</small></div>`).join('') || '<p class="empty">Уведомлений пока нет. Здесь появятся новые сообщения и похожие объявления.</p>'}`;
    }

    $app.innerHTML = `<h1 class="sr-only">Личный кабинет</h1><div class="profile-layout">
    <aside class="panel">
      <div class="avatar">${esc(u.name[0])}</div>
      <b>${esc(u.name)}</b>
      <p class="muted" style="margin-top:0">${esc(u.email)}<br>${count(myItems.length, 'объявление', 'объявления', 'объявлений')} · ${count(myItems.filter(i => i.status === 'returned').length, 'возврат', 'возврата', 'возвратов')}</p>
      <nav class="side-nav">${tabs.map(([k, t, n]) => `<a href="#/profile?tab=${k}" class="${k === tab ? 'on' : ''}" ${k === tab ? 'aria-current="page"' : ''}>${t}${k === 'notifs' && unread ? `<em>${unread} <span class="sr-only">непрочитанных</span></em>` : n ? `<span class="n">${n}</span>` : ''}</a>`).join('')}<button class="side-logout" onclick="logout()">Выйти из аккаунта</button></nav>
    </aside>
    <div>${body}</div>
  </div>`;
}

async function saveProfile(e) {
    e.preventDefault();
    try {
        await api('PUT', 'me', Object.fromEntries(new FormData(e.target)));
        await refresh();
        renderHeader('profile');
        document.getElementById('saved').textContent = 'Изменения сохранены';
    } catch (err) {
        toast(err.message, 'error');
    }
}

function readAll() {
    act('POST', 'notifs/read');
}

/* ---------- Чат ---------- */

async function openChat(itemId) {
    if (!requireLogin()) return;
    const chat = await act('POST', 'chats', { itemId });
    if (chat) location.hash = '#/chat/' + chat.id;
}

function chatView(id) {
    const u = requireLogin();
    if (!u) return;
    const last = c => c.messages.at(-1)?.at || 0;
    const mine = db.chats.filter(c => c.members.includes(u.id)).sort((a, b) => last(b) - last(a));
    const cur = mine.find(c => c.id === id) || (!id && mine[0]);
    const other = c => userName(c.members.find(m => m !== u.id));
    const itemOf = c => db.items.find(i => i.id === c.itemId);

    const list = mine.map(c => `<a href="#/chat/${c.id}" class="${c === cur ? 'on' : ''}"><b>${esc(other(c))}</b><small>${esc(itemOf(c)?.title || 'Объявление удалено')}</small><small>${esc(c.messages.at(-1)?.text || (c.messages.length ? 'Фото' : 'Нет сообщений'))}</small></a>`).join('');

    if (!cur) {
        $app.innerHTML = `<h1 class="h2">Сообщения</h1><div class="chat-layout"><div class="chat-list">${list}</div>
      <div class="chat-main"><p class="empty">${mine.length ? 'Выберите диалог в списке.' : 'Диалогов пока нет. Чтобы начать переписку, откройте объявление и нажмите «Написать».'}</p></div></div>`;
        return;
    }

    const it = itemOf(cur);
    $app.innerHTML = `<h1 class="h2">Сообщения</h1>
    <div class="chat-layout ${id ? 'open' : ''}">
      <div class="chat-list">${list}</div>
      <div class="chat-main">
        <div class="chat-head">
          <a class="chat-back" href="#/chat" aria-label="Все диалоги">←</a>
          <div class="chat-who"><b>${esc(other(cur))}</b> <small class="trust">${trust(cur.members.find(m => m !== u.id))}</small><br>${it ? `<a href="#/item/${it.id}" class="muted">${typeLabel(it.type)}: ${esc(it.title)}</a>` : ''}</div>
          ${handoverButton(cur, it)}
        </div>
        ${handoverBar(cur, it)}
        ${it?.status === 'returned' ? returnedCard(cur, it) : safetyTips(it)}
        <div class="msgs" id="msgs">${cur.messages.map(m => `
          <div class="msg ${m.from === u.id ? 'me' : ''}">${m.photo ? `<img src="${esc(m.photo)}" alt="Фото в чате">` : ''}${esc(m.text)}<small>${fmtTime(m.at)}</small></div>`).join('') || '<p class="muted">Начните диалог: уточните приметы вещи и договоритесь о встрече.</p>'}
        </div>
        <div class="quick">${['Опишите, пожалуйста, особые приметы', 'Где вам удобно встретиться?', 'Вещь у меня, могу вернуть', 'Спасибо, договорились!'].map(t => `<button type="button" onclick="sendMsg('${cur.id}', this.textContent)">${t}</button>`).join('')}</div>
        <form class="composer" onsubmit="event.preventDefault(); sendMsg('${cur.id}', this.t.value)">
          <label class="attach" title="Прикрепить фото" aria-label="Прикрепить фото">${icon('clip')}<input type="file" accept="image/jpeg,image/png" onchange="sendPhoto('${cur.id}', this.files[0])"></label>
          <input type="text" name="t" placeholder="Сообщение…" aria-label="Сообщение" autocomplete="off" maxlength="1000">
          <button class="btn">Отправить</button>
        </form>
      </div>
    </div>`;
    const box = document.getElementById('msgs');
    box.scrollTop = box.scrollHeight;
}

function pushMessage(chatId, msg) {
    act('POST', `chats/${chatId}/messages`, msg);
}

function sendMsg(chatId, text) {
    if (text.trim()) pushMessage(chatId, { text: text.trim() });
}

async function sendPhoto(chatId, file) {
    if (!file) return;
    try { pushMessage(chatId, { text: '', photo: await readPhoto(file, 600) }); } catch { toast('Не удалось отправить фото. Выберите файл JPG или PNG.', 'error'); }
}

/* ---------- Передача вещи ---------- */

// Бирка бюро находок с галочкой: рисуется один раз, когда собеседники впервые видят закрытый возврат.
const RETURN_MARK = `<svg class="return-mark" viewBox="0 0 64 64" aria-hidden="true">
  <path class="t-body" pathLength="1" d="M24 10h26a4 4 0 0 1 4 4v36a4 4 0 0 1-4 4H24L10 40V24z"/>
  <circle class="t-hole" cx="20" cy="32" r="3.5"/>
  <path class="t-check" pathLength="1" d="M29 33l6 6 11-13"/>
</svg>`;

function firstSight(chatId) {
    const key = `lf_return_seen:v1:${me().id}:${chatId}`;
    try {
        if (localStorage.getItem(key)) return false;
        localStorage.setItem(key, '1');
    } catch { /* без хранилища анимация просто покажется ещё раз */ }
    return true;
}

async function confirmHandover(chatId) {
    await act('POST', `chats/${chatId}/handover`);
}

function handoverButton(chat, it) {
    if (it?.status !== 'active' || chat.handover.length) return '';
    return `<button class="btn btn-found btn-sm" onclick="confirmHandover('${chat.id}')">Вещь передана</button>`;
}

function handoverBar(chat, it) {
    if (it?.status !== 'active' || !chat.handover.length) return '';
    const u = me();
    const name = esc(userName(chat.members.find(m => m !== u.id)));
    return chat.handover.includes(u.id)
        ? `<div class="handover" role="status"><span>Вы отметили, что вещь передана. Ждём подтверждения собеседника: ${name}.</span><button class="btn btn-outline btn-sm" onclick="act('DELETE', 'chats/${chat.id}/handover')">Отменить</button></div>`
        : `<div class="handover ask" role="status"><span>${name} отметил(а), что вещь передана. Если это так, подтвердите, и объявление закроется.</span><button class="btn btn-found btn-sm" onclick="confirmHandover('${chat.id}')">Подтверждаю</button></div>`;
}

function returnedCard(chat, it) {
    const u = me();
    const name = esc(userName(chat.members.find(m => m !== u.id)));
    const title = esc(it.title);
    const both = chat.handover.length === 2;
    const iHeldIt = it.type === 'found' ? it.ownerId === u.id : it.ownerId !== u.id;
    const total = db.items.filter(i => i.status === 'returned').length;
    const thanked = chat.messages.some(m => m.from === u.id && m.at > it.returnedAt && /спасибо|рақмет|thank/i.test(m.text));
    const text = !both ? 'Объявление закрыто: вещь вернулась к владельцу.'
        : iHeldIt ? `Вы вернули «${title}» владельцу. Спасибо, что не прошли мимо.`
            : `«${title}» снова у вас. ${name} помог(ла) вернуть вещь${thanked ? '.' : ', скажите спасибо в чате.'}`;
    return `<section class="returned ${firstSight(chat.id) ? 'play' : ''}" role="status">
    ${RETURN_MARK}
    <div>
      <h3>Вещь вернулась к владельцу</h3>
      <p>${text}</p>
      <p class="muted">Это ${total}-й возврат через Lost &amp; Found.</p>
      ${both && !iHeldIt && !thanked ? `<button class="btn btn-sm" onclick="sendMsg('${chat.id}', tr('Спасибо, что вернули мою вещь!'))">Сказать спасибо</button>` : ''}
    </div>
  </section>`;
}

/* ---------- Админ-панель ---------- */

function adminView() {
    const u = me();
    document.getElementById('header').innerHTML = `<div class="navbar"><div class="wrap">
    <a class="logo" href="/" target="_blank">${LOGO}<b>Lost<i>&amp;</i>Found</b></a>
    <span>Админ-панель</span>
    ${langSelect()}
    ${u ? `<span style="margin-left:auto">${esc(u.name)}</span><button class="btn-link" onclick="logout()">Выйти</button>` : ''}
  </div></div>`;
    if (u?.role !== 'admin') {
        $app.innerHTML = `<form class="panel narrow" onsubmit="onLogin(event)">
      <h1 class="h2">Вход для администратора</h1>
      <label>Email<input name="email" type="email" required autocomplete="email"></label>
      <label>Пароль<input name="password" type="password" required autocomplete="current-password"></label>
      <p id="authErr" class="err" role="alert"></p>
      <button class="btn" style="width:100%">Войти</button>
    </form>`;
        return;
    }
    const items = db.items;
    const returned = items.filter(i => i.status === 'returned');
    const openComplaints = db.complaints.filter(c => c.status === 'open');
    const rate = items.length ? Math.round(returned.length / items.length * 100) : 0;
    const byCat = Object.keys(CATS).map(k => [k, items.filter(i => i.category === k).length]);
    const maxCat = Math.max(1, ...byCat.map(c => c[1]));
    const statusText = { active: 'Активно', returned: 'Возвращено', hidden: 'Скрыто' };
    const week = items.filter(i => i.createdAt > Date.now() - 7 * 864e5).length;
    const days = Array.from({ length: 14 }, (_, k) => day(13 - k));
    const perDay = days.map(d => [d, items.filter(i => new Date(i.createdAt).toISOString().slice(0, 10) === d).length]);
    const maxDay = Math.max(1, ...perDay.map(d => d[1]));
    const places = Object.entries(items.reduce((acc, i) => ({ ...acc, [i.place]: (acc[i.place] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const closed = db.complaints.filter(c => c.status !== 'open');
    const newUsers = [...db.users].sort((a, b) => b.since - a.since).slice(0, 5);

    $app.innerHTML = `
    <h1 class="h2">Админ-панель</h1>
    <div class="kpis">
      <div class="kpi"><b>${db.users.length}</b><span>${plural(db.users.length, 'пользователь', 'пользователя', 'пользователей')}</span></div>
      <div class="kpi"><b>${items.filter(i => i.status === 'active').length}</b><span>активных</span></div>
      <div class="kpi"><b>${items.filter(i => i.type === 'lost').length} / ${items.filter(i => i.type === 'found').length}</b><span>потеряно / найдено</span></div>
      <div class="kpi"><b>${returned.length}</b><span>вернулись к владельцам (${rate}% объявлений)</span></div>
      <div class="kpi"><b>${openComplaints.length}</b><span>${plural(openComplaints.length, 'открытая жалоба', 'открытые жалобы', 'открытых жалоб')}</span></div>
      <div class="kpi"><b>${week}</b><span>новых за неделю</span></div>
      <div class="kpi"><b>${db.users.filter(x => x.blocked).length}</b><span>заблокировано</span></div>
    </div>

    <section class="section panel"><h3>Новые объявления за 14 дней</h3>
      <div class="days">${perDay.map(([d, n]) => `<div title="${fmtDate(d)}: ${n}"><span><i style="height:${n / maxDay * 100}%"></i></span><b>${n}</b><small>${d.slice(8)}</small></div>`).join('')}</div>
    </section>

    <div class="admin-grid">
      <section class="panel"><h3>Популярные места</h3>
        ${places.map(([p, n]) => `<div class="hbar"><span>${esc(p)}</span><div class="bar"><i style="width:${n / places[0][1] * 100}%"></i></div><b>${n}</b></div>`).join('') || '<p class="muted">Пока нет</p>'}
      </section>
      <section class="panel"><h3>Новые пользователи</h3>
        ${newUsers.map(x => `<div class="notif"><b>${esc(x.name)}</b> <span class="muted">${esc(x.email)}</span><small>${fmtDate(x.since)}</small></div>`).join('')}
      </section>
    </div>

    <div class="admin-grid">
      <section class="panel"><h3>Объявления по категориям</h3>
        ${byCat.map(([k, n]) => `<div class="hbar"><span>${CATS[k][0]}</span><div class="bar"><i style="width:${n / maxCat * 100}%"></i></div><b>${n}</b></div>`).join('')}
      </section>
      <section class="panel"><h3>Жалобы</h3>
        ${openComplaints.map(c => {
        const it = items.find(i => i.id === c.itemId);
        return `<div class="notif new"><b><a target="_blank" href="/#/item/${c.itemId}">${esc(it?.title || 'Объявление удалено')}</a></b> — ${esc(c.reason)}<small>от ${esc(userName(c.from))}, ${fmtTime(c.at)}</small>
            <div class="btns" style="margin-top:8px"><button class="btn btn-danger btn-sm" onclick="deleteItem('${c.itemId}')">Удалить объявление</button><button class="btn btn-outline btn-sm" onclick="closeComplaint('${c.id}')">Отклонить жалобу</button></div></div>`;
    }).join('') || '<p class="muted">Открытых жалоб нет.</p>'}
      </section>
    </div>

    <section class="section panel"><h3>Проверка объявлений</h3>
      <input type="search" placeholder="Найти объявление или автора…" aria-label="Фильтр объявлений" oninput="const q=this.value.toLowerCase(); this.nextElementSibling.querySelectorAll('tr[data-q]').forEach(r => r.hidden = !r.dataset.q.includes(q))" style="margin-bottom:12px">
      <div class="table-wrap"><table>
      <tr><th>Объявление</th><th>Тип</th><th>Автор</th><th>Дата</th><th>Статус</th><th></th></tr>
      ${[...items].sort((a, b) => b.createdAt - a.createdAt).map(i => `<tr data-q="${esc((i.title + ' ' + userName(i.ownerId)).toLowerCase())}">
        <td><a target="_blank" href="/#/item/${i.id}">${esc(i.title)}</a></td><td><span class="status ${i.type}">${typeLabel(i.type)}</span></td>
        <td>${esc(userName(i.ownerId))}</td><td>${fmtDate(i.date)}</td><td>${statusText[i.status]}</td>
        <td class="btns">${i.status !== 'returned' ? `<button class="btn btn-outline btn-sm" onclick="toggleHidden('${i.id}')">${i.status === 'hidden' ? 'Показать' : 'Скрыть'}</button>` : ''}<button class="btn btn-danger btn-sm" onclick="deleteItem('${i.id}')">Удалить</button></td></tr>`).join('')}
    </table></div></section>

    <section class="section panel"><h3>Пользователи</h3><div class="table-wrap"><table>
      <tr><th>Имя</th><th>Email</th><th>Объявлений</th><th>Роль</th><th></th></tr>
      ${db.users.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${items.filter(i => i.ownerId === x.id).length}</td>
        <td>${x.role === 'admin' ? 'Админ' : x.blocked ? 'Заблокирован' : 'Пользователь'}</td>
        <td>${x.role === 'admin' ? '' : `<button class="btn btn-outline btn-sm" onclick="toggleBlock('${x.id}')">${x.blocked ? 'Разблокировать' : 'Заблокировать'}</button>`}</td></tr>`).join('')}
    </table></div></section>

    <section class="section panel"><h3>Рассмотренные жалобы</h3><div class="table-wrap"><table>
      <tr><th>Объявление</th><th>Причина</th><th>От кого</th><th>Когда</th></tr>
      ${closed.map(c => `<tr><td>${esc(items.find(i => i.id === c.itemId)?.title || 'Объявление удалено')}</td><td>${esc(c.reason)}</td><td>${esc(userName(c.from))}</td><td>${fmtTime(c.at)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Пока нет</td></tr>'}
    </table></div></section>

    <section class="section panel"><h3>Успешные возвраты</h3><div class="table-wrap"><table>
      <tr><th>Вещь</th><th>Автор объявления</th><th>Дата возврата</th></tr>
      ${returned.map(i => `<tr><td><a target="_blank" href="/#/item/${i.id}">${esc(i.title)}</a></td><td>${esc(userName(i.ownerId))}</td><td>${i.returnedAt ? fmtTime(i.returnedAt) : '—'}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Пока нет</td></tr>'}
    </table></div></section>`;
}

/* ---------- Вход и регистрация ---------- */

function loginView(_, q) {
    $app.innerHTML = `<form class="panel narrow" onsubmit="onLogin(event)">
    <h1 class="h2">Вход</h1>
    ${q.get('next') ? `<p class="muted">${q.get('next').startsWith('#/new') ? 'Войдите, чтобы разместить объявление: так вам смогут написать.' : 'Войдите, чтобы продолжить.'}</p>` : ''}
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Пароль<input name="password" type="password" required autocomplete="current-password"></label>
    <p id="authErr" class="err" role="alert"></p>
    <button class="btn" style="width:100%">Войти</button>
    <p class="muted">Нет аккаунта? <a href="#/register?next=${encodeURIComponent(q.get('next') || '')}">Зарегистрироваться</a></p>
  </form>`;
}

function registerView() {
    $app.innerHTML = `<form class="panel narrow" onsubmit="onRegister(event)">
    <h1 class="h2">Регистрация</h1>
    <label>Имя и фамилия<input name="name" required maxlength="60" autocomplete="name"></label>
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Телефон <span class="muted">(необязательно, другие пользователи его не видят)</span><input name="phone" type="tel" maxlength="20" autocomplete="tel" placeholder="+7 7xx xxx xx xx"></label>
    <label>Пароль (не меньше 6 символов)<input name="password" type="password" required minlength="6" autocomplete="new-password"></label>
    <p id="authErr" class="err" role="alert"></p>
    <button class="btn" style="width:100%">Создать аккаунт</button>
    <p class="muted">Уже есть аккаунт? <a href="#/login">Войти</a></p>
  </form>`;
}

function toggleHidden(id) {
    act('POST', `items/${id}/hidden`);
}

function toggleBlock(id) {
    act('POST', `users/${id}/block`);
}

function closeComplaint(id) {
    act('POST', `complaints/${id}/close`);
}

async function auth(e, path) {
    e.preventDefault();
    try {
        const { token } = await api('POST', path, { ...Object.fromEntries(new FormData(e.target)), admin: ADMIN_PAGE });
        sessionStorage.setItem(TOKEN_KEY, token);
        await refresh();
        if (ADMIN_PAGE) return route();
        const next = new URLSearchParams(location.hash.split('?')[1]).get('next');
        location.hash = next && next.startsWith('#/') ? next : '#/profile';
    } catch (err) {
        document.getElementById('authErr').textContent = err.message;
    }
}

const onLogin = e => auth(e, 'login');
const onRegister = e => auth(e, 'register');

async function logout() {
    await api('POST', 'logout').catch(() => { });
    sessionStorage.removeItem(TOKEN_KEY);
    await refresh();
    location.hash = '#/';
    route();
}

/* ---------- Запуск ---------- */

// Раз в 5 секунд подтягиваем новые сообщения и уведомления. Перерисовываем, только если что-то изменилось,
// чтобы не стереть недописанный текст.
const signature = () => JSON.stringify([db.chats.map(c => [c.messages.length, c.handover.length]), db.notifs.length]);

async function poll() {
    if (document.hidden || !me() || ADMIN_PAGE) return;
    const before = signature();
    try { await refresh(); } catch { return; }
    if (signature() === before) return;
    const page = location.hash.split(/[/?]/)[1];
    if (['chat', 'profile'].includes(page)) keepInput(route); else renderHeader(page);
}

// Перерисовка по опросу не должна съедать набранный текст, фокус и место в переписке.
function keepInput(render) {
    const active = document.activeElement;
    const focused = $app.contains(active) && active.name;
    const caret = focused && active.selectionStart;
    const typed = [...$app.querySelectorAll('input[name]:not([type=file]):not([type=radio]), textarea[name]')].map(el => [el.name, el.value]);
    const box = document.getElementById('msgs');
    const scrolledUp = box && box.scrollHeight - box.scrollTop - box.clientHeight > 40;
    const top = box?.scrollTop;
    render();
    for (const [name, value] of typed) {
        const el = $app.querySelector(`[name="${name}"]`);
        if (el && el.type !== 'file') el.value = value;
    }
    if (focused) {
        const el = $app.querySelector(`[name="${focused}"]`);
        el?.focus();
        if (el?.setSelectionRange && caret != null) el.setSelectionRange(caret, caret);
    }
    if (scrolledUp) document.getElementById('msgs').scrollTop = top;
}

window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

(async () => {
    try {
        await refresh();
    } catch (e) {
        $app.innerHTML = `<div class="empty"><h1 class="h2">Сервер недоступен</h1><p>Запустите в папке проекта: <code>python server.py</code></p></div>`;
        return;
    }
    route();
    setInterval(poll, 5000);
})();
