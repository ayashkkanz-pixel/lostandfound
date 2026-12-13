// Логика AI Matching. Чистые функции: их использует сайт и match.test.js (node).
// shortcut: фото сравниваются по цветовой гистограмме, а не нейросетью; для точности позже заменить на эмбеддинги CLIP на сервере.

const WEIGHTS = { photo: 0.25, text: 0.2, category: 0.15, color: 0.1, brand: 0.1, place: 0.1, date: 0.1 };
const PART_LABELS = { photo: 'Фото', text: 'Описание', category: 'Категория', color: 'Цвет', brand: 'Бренд', place: 'Место', date: 'Дата' };
const STOP = new Set('и в во на с со по у из за для от до не что это был была было около возле рядом очень мой моя мое мои его её'.split(' '));

const normalize = s => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();

// Грубый стемминг: первые 5 букв слова, чтобы «рюкзак» и «рюкзаком» совпадали.
function tokens(s) {
    const words = normalize(s).match(/[a-zа-я0-9]+/g) || [];
    return new Set(words.filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5)));
}

function textSim(a, b) {
    const A = tokens(a.title + ' ' + a.desc);
    const B = tokens(b.title + ' ' + b.desc);
    if (!A.size || !B.size) return 0;
    let common = 0;
    for (const w of A) if (B.has(w)) common++;
    return common / Math.min(A.size, B.size);
}

// RGBA-пиксели -> 64 корзины (по 4 уровня на канал), доли от 0 до 1.
function colorHist(px) {
    const h = new Array(64).fill(0);
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 128) continue;
        h[(px[i] >> 6) * 16 + (px[i + 1] >> 6) * 4 + (px[i + 2] >> 6)]++;
        n++;
    }
    return n ? h.map(v => +(v / n).toFixed(4)) : null;
}

function histSim(a, b) {
    let s = 0;
    for (let i = 0; i < 64; i++) s += Math.min(a[i], b[i]);
    return Math.min(1, s);
}

function km(a, b) {
    const rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
}

// Найти вещь раньше, чем её потеряли, нельзя (день запаса на путаницу с датой).
function dateSim(a, b) {
    const [lost, found] = a.type === 'lost' ? [a, b] : [b, a];
    const days = (Date.parse(found.date) - Date.parse(lost.date)) / 864e5;
    if (days < -1) return 0;
    return Math.max(0, 1 - Math.abs(days) / 30);
}

function matchScore(a, b) {
    const parts = {};
    if (a.hist && b.hist) parts.photo = histSim(a.hist, b.hist);
    parts.text = textSim(a, b);
    parts.category = a.category === b.category ? 1 : 0;
    if (a.color && b.color) parts.color = normalize(a.color) === normalize(b.color) ? 1 : 0;
    if (a.brand && b.brand) parts.brand = normalize(a.brand).replace(/\s/g, '') === normalize(b.brand).replace(/\s/g, '') ? 1 : 0;
    if (a.lat != null && b.lat != null) parts.place = Math.max(0, 1 - km(a, b) / 8);
    parts.date = dateSim(a, b);

    let sum = 0, weight = 0;
    for (const k in parts) { sum += parts[k] * WEIGHTS[k]; weight += WEIGHTS[k]; }
    return { score: Math.round(sum / weight * 100), parts };
}

function findMatches(item, items) {
    return items
        .filter(o => o.id !== item.id && o.type !== item.type && o.status === 'active')
        .map(o => ({ item: o, ...matchScore(item, o) }))
        .sort((x, y) => y.score - x.score);
}

if (typeof module !== 'undefined') module.exports = { tokens, textSim, colorHist, histSim, km, dateSim, matchScore, findMatches };
