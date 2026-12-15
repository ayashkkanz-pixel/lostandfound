"""Lost & Found: API и база данных SQLite на стандартной библиотеке Python.

Запуск:  python server.py   ->  http://localhost:5517
Файл базы lostfound.db создаётся рядом при первом запуске и заполняется демо-данными.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from collections import namedtuple
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get('LF_DB', os.path.join(ROOT, 'lostfound.db'))
STATIC = STATIC = {'index.html', 'admin.html',
                   'styles.css', 'app.js', 'match.js', 'i18n.js', 'icon.png'}
MAX_BODY = 6 * 1024 * 1024
PHOTO_RE = re.compile(r'data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+')

CATS = {'docs': '📄', 'electronics': '📱', 'keys': '🔑', 'bags': '👜',
        'clothes': '🧥', 'pets': '🐾', 'jewelry': '💍', 'other': '📦'}
COLORS = {
    'черный': '#262626', 'белый': '#f1f1f1', 'серый': '#8a8f96', 'серебристый': '#c4c8cc', 'синий': '#2f5fd0',
    'красный': '#d23c3c', 'зеленый': '#2e9b57', 'желтый': '#f0c232', 'коричневый': '#7b4b2a', 'розовый': '#ef8fb3', 'другой': '#b5896a',
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Астана', role TEXT NOT NULL DEFAULT 'user', pass_hash TEXT NOT NULL DEFAULT '',
  blocked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('lost', 'found')), title TEXT NOT NULL,
  description TEXT NOT NULL, category TEXT NOT NULL, color TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, date TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, photo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'returned', 'hidden')),
  created_at INTEGER NOT NULL, returned_at INTEGER
);
CREATE TABLE IF NOT EXISTS favs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', photo TEXT, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, link TEXT NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open'
);
CREATE INDEX IF NOT EXISTS idx_items_owner ON items(owner_id);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, at);
CREATE INDEX IF NOT EXISTS idx_notifs_user ON notifs(user_id);
CREATE TABLE IF NOT EXISTS handovers (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
"""

ITEM_COLS = 'i.id, i.type, i.title, i.description, i.category, i.color, i.brand, i.place, i.lat, i.lng, i.date, i.owner_id, i.status, i.created_at, i.returned_at, length(i.photo) AS photo_len'
Binary = namedtuple('Binary', 'mime data')


class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


def now():
    return int(time.time() * 1000)


def day(n):
    return time.strftime('%Y-%m-%d', time.localtime(time.time() - n * 86400))


def new_id():
    return secrets.token_hex(6)


def connect():
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute('PRAGMA foreign_keys = ON')
    return con


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + '$' + hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 200_000).hex()


def check_password(password, stored):
    return bool(stored) and secrets.compare_digest(hash_password(password, stored.split('$')[0]), stored)


def svg_photo(emoji, color):
    # Иллюстрация вместо фото: предмет перекрашен в свой цвет на светлом фоне, чтобы сравнение фото по цвету было осмысленным.
    # shortcut: настоящие фотографии для демо нужно загрузить вручную через форму объявления.
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">'
           f'<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3efea"/><stop offset="1" stop-color="#e2dcd4"/></linearGradient>'
           f'<filter id="tint" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0" result="g"/>'
           f'<feComponentTransfer in="g" result="l"><feFuncR type="linear" slope="1.3" intercept="0.12"/><feFuncG type="linear" slope="1.3" intercept="0.12"/><feFuncB type="linear" slope="1.3" intercept="0.12"/></feComponentTransfer>'
           f'<feFlood flood-color="{color}"/><feBlend in2="l" mode="multiply"/><feComposite in2="SourceAlpha" operator="in"/></filter></defs>'
           f'<rect width="400" height="300" fill="url(#bg)"/><ellipse cx="200" cy="248" rx="96" ry="12" fill="#000" fill-opacity=".12"/>'
           f'<text x="200" y="215" font-size="150" text-anchor="middle" filter="url(#tint)">{emoji}</text></svg>')
    return 'data:image/svg+xml;base64,' + base64.b64encode(svg.encode()).decode()


def seed_photo(item_id, emoji, color):
    # Демо-фото с Unsplash (seed_photos/SOURCES.txt); если файла нет — рисунок.
    path = os.path.join(ROOT, 'seed_photos', f'{item_id}.jpg')
    if os.path.exists(path):
        with open(path, 'rb') as f:
            return 'data:image/jpeg;base64,' + base64.b64encode(f.read()).decode()
    return svg_photo(emoji, color)


def decode_photo(url):
    head, _, data = url.partition(',')
    return Binary(head[5:].split(';')[0], base64.b64decode(data))


def field(body, key, limit, required=True):
    value = str(body.get(key) or '').strip()
    if required and not value:
        raise ApiError(400, 'Заполните поля со звёздочкой.')
    return value[:limit]


def photo_field(body):
    photo = body.get('photo')
    if not photo:
        return None
    if not isinstance(photo, str) or not PHOTO_RE.fullmatch(photo):
        raise ApiError(400, 'Фото должно быть в формате JPG или PNG.')
    return photo


def notify(con, user_id, text, link):
    con.execute('INSERT INTO notifs (user_id, text, link, at) VALUES (?, ?, ?, ?)',
                (user_id, text, link, now()))


def new_session(con, user_id):
    token = secrets.token_urlsafe(32)
    con.execute('INSERT INTO sessions VALUES (?, ?, ?)',
                (token, user_id, now()))
    return token


def get_item(con, item_id):
    row = con.execute(
        'SELECT id, type, title, owner_id, status FROM items WHERE id = ?', (item_id,)).fetchone()
    if not row:
        raise ApiError(404, 'Объявление не найдено.')
    return row


def is_admin(user):
    return bool(user) and user['role'] == 'admin'


def item_json(r):
    return {
        'id': r['id'], 'type': r['type'], 'title': r['title'], 'desc': r['description'], 'category': r['category'],
        'color': r['color'], 'brand': r['brand'], 'place': r['place'], 'lat': r['lat'], 'lng': r['lng'], 'date': r['date'],
        'ownerId': r['owner_id'], 'status': r['status'], 'createdAt': r['created_at'], 'returnedAt': r['returned_at'],
        'photo': f"/api/items/{r['id']}/photo?v={r['photo_len']}",
    }


# ---------- Маршруты API ----------

ROUTES = []


def endpoint(method, pattern, need='user'):
    """need: None — доступно всем, 'user' — нужен вход, 'admin' — только администратор."""
    def register(fn):
        ROUTES.append((method, re.compile(f'/api/{pattern}'), fn, need))
        return fn
    return register


@endpoint('GET', 'state', need=None)
def state(con, user, body):
    admin = is_admin(user)
    users = []
    # Возврат засчитывается автору объявления и тому, кто подтвердил передачу в чате.
    returns = dict(con.execute("""SELECT uid, COUNT(DISTINCT item) FROM (
        SELECT owner_id AS uid, id AS item FROM items WHERE status = 'returned'
        UNION SELECT h.user_id, c.item_id FROM handovers h JOIN chats c ON c.id = h.chat_id
              JOIN items i ON i.id = c.item_id WHERE i.status = 'returned'
    ) GROUP BY uid""").fetchall())
    for u in con.execute('SELECT * FROM users ORDER BY created_at'):
        # Дата регистрации и число возвратов видны всем: по ним решают, доверять ли автору.
        entry = {'id': u['id'], 'name': u['name'], 'blocked': bool(
            u['blocked']), 'since': u['created_at'], 'returns': returns.get(u['id'], 0)}
        if admin or (user and u['id'] == user['id']):
            entry.update(email=u['email'], phone=u['phone'],
                         city=u['city'], role=u['role'])
        users.append(entry)

    sql = f'SELECT {ITEM_COLS} FROM items i JOIN users u ON u.id = i.owner_id'
    if not admin:
        sql += " WHERE i.status != 'hidden' AND u.blocked = 0"
    items = [item_json(r) for r in con.execute(
        sql + ' ORDER BY i.created_at DESC')]

    me, chats, notifs = None, [], []
    if user:
        uid = user['id']
        favs = [r[0] for r in con.execute(
            'SELECT item_id FROM favs WHERE user_id = ?', (uid,))]
        me = {'id': uid, 'name': user['name'], 'email': user['email'],
              'phone': user['phone'], 'city': user['city'], 'role': user['role'], 'favs': favs}
        for c in con.execute('SELECT * FROM chats WHERE ? IN (a, b)', (uid,)).fetchall():
            messages = [{'from': m['from_id'], 'text': m['text'], 'at': m['at'], 'photo': f"/api/messages/{m['id']}/photo" if m['has_photo'] else None}
                        for m in con.execute('SELECT id, from_id, text, at, photo IS NOT NULL AS has_photo FROM messages WHERE chat_id = ? ORDER BY at', (c['id'],))]
            handover = [r[0] for r in con.execute(
                'SELECT user_id FROM handovers WHERE chat_id = ? ORDER BY at', (c['id'],))]
            chats.append({'id': c['id'], 'itemId': c['item_id'], 'members': [
                         c['a'], c['b']], 'messages': messages, 'handover': handover})
        notifs = [{'id': n['id'], 'userId': n['user_id'], 'text': n['text'], 'link': n['link'], 'at': n['at'], 'read': bool(n['read'])}
                  for n in con.execute('SELECT * FROM notifs WHERE user_id = ? ORDER BY at DESC LIMIT 100', (uid,))]

    complaints = []
    if admin:
        complaints = [{'id': k['id'], 'itemId': k['item_id'], 'from': k['from_id'], 'reason': k['reason'], 'at': k['at'], 'status': k['status']}
                      for k in con.execute('SELECT * FROM complaints ORDER BY at DESC')]
    return {'me': me, 'users': users, 'items': items, 'chats': chats, 'notifs': notifs, 'complaints': complaints}


@endpoint('POST', 'register', need=None)
def register(con, user, body):
    name = field(body, 'name', 60)
    email = field(body, 'email', 100).lower()
    password = str(body.get('password') or '')
    if not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', email):
        raise ApiError(400, 'Проверьте email.')
    if len(password) < 6:
        raise ApiError(400, 'Пароль должен быть не короче 6 символов.')
    if con.execute('SELECT 1 FROM users WHERE email = ?', (email,)).fetchone():
        raise ApiError(409, 'Пользователь с таким email уже есть.')
    uid = new_id()
    con.execute('INSERT INTO users (id, name, email, phone, pass_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                (uid, name, email, field(body, 'phone', 20, False), hash_password(password), now()))
    notify(con, uid, 'Добро пожаловать в Lost & Found! Разместите первое объявление.', '#/new')
    return {'token': new_session(con, uid)}


@endpoint('POST', 'login', need=None)
def login(con, user, body):
    found = con.execute('SELECT * FROM users WHERE email = ?',
                        (field(body, 'email', 100).lower(),)).fetchone()
    if not found or not check_password(str(body.get('password') or ''), found['pass_hash']):
        raise ApiError(401, 'Неверный email или пароль.')
    if found['blocked']:
        raise ApiError(403, 'Аккаунт заблокирован администратором.')
    # Сайт и админ-панель входят раздельно: так админ не попадает в панель через обычную форму входа и наоборот.
    if bool(body.get('admin')) != (found['role'] == 'admin'):
        raise ApiError(
            403, 'Администратор входит на странице /admin.' if found['role'] == 'admin' else 'Это не аккаунт администратора.')
    return {'token': new_session(con, found['id'])}


@endpoint('POST', 'logout')
def logout(con, user, body):
    # Выходим на всех устройствах: так не нужно передавать сюда сам токен.
    con.execute('DELETE FROM sessions WHERE user_id = ?', (user['id'],))


@endpoint('PUT', 'me')
def update_me(con, user, body):
    con.execute('UPDATE users SET name = ?, phone = ?, city = ? WHERE id = ?',
                (field(body, 'name', 60), field(body, 'phone', 20, False), field(body, 'city', 40, False), user['id']))


def item_fields(body):
    kind, category, color = body.get('type'), body.get(
        'category'), body.get('color') or ''
    if kind not in ('lost', 'found') or category not in CATS or (color and color not in COLORS):
        raise ApiError(400, 'Неверный тип, категория или цвет.')
    date = field(body, 'date', 10)
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', date) or date > day(-1):
        raise ApiError(400, 'Дата не может быть в будущем.')
    try:
        lat, lng = float(body['lat']), float(body['lng'])
        assert -90 <= lat <= 90 and -180 <= lng <= 180
    except (KeyError, TypeError, ValueError, AssertionError):
        raise ApiError(400, 'Отметьте место на карте.')
    return {'type': kind, 'title': field(body, 'title', 80), 'description': field(body, 'desc', 1000), 'category': category,
            'color': color, 'brand': field(body, 'brand', 40, False), 'place': field(body, 'place', 100),
            'lat': lat, 'lng': lng, 'date': date}


@endpoint('POST', 'items')
def create_item(con, user, body):
    f = item_fields(body)
    kind, title = f['type'], f['title']
    f['photo'] = photo_field(body) or svg_photo(
        CATS[f['category']], COLORS.get(f['color'], COLORS['другой']))
    item_id = new_id()
    f.update(id=item_id, owner_id=user['id'], created_at=now())
    con.execute(
        f'INSERT INTO items ({", ".join(f)}) VALUES ({", ".join("?" * len(f))})', tuple(f.values()))

    # shortcut: процент сходства считает браузер (match.js) и присылает сюда; сервер проверяет только, что объявления существуют.
    notified = 0
    for m in (body.get('matches') or [])[:20]:
        if not isinstance(m, dict):
            continue
        other = con.execute("SELECT id, type, title, owner_id FROM items WHERE id = ? AND status = 'active'", (str(
            m.get('id')),)).fetchone()
        if not other or other['type'] == kind or other['owner_id'] == user['id']:
            continue
        score = max(0, min(100, int(m.get('score') or 0)))
        notify(con, other['owner_id'],
               f'Новое объявление «{title}» похоже на ваше «{other["title"]}» ({score}%)', f'#/match/{other["id"]}')
        notified += 1
    if notified:
        notify(
            con, user['id'], f'Найдено возможных совпадений: {notified}', f'#/match/{item_id}')
    return {'id': item_id}


@endpoint('PUT', r'items/([\w-]+)')
def update_item(con, user, body, item_id):
    item = get_item(con, item_id)
    if item['owner_id'] != user['id']:
        raise ApiError(403, 'Изменить объявление может только автор.')
    if item['status'] != 'active':
        raise ApiError(400, 'Закрытое объявление изменить нельзя.')
    f = item_fields(body)
    photo = photo_field(body)
    drawn = con.execute(
        "SELECT photo LIKE 'data:image/svg%' FROM items WHERE id = ?", (item_id,)).fetchone()[0]
    if photo or drawn:
        # Своё фото заменяем только новым; нарисованное перерисовываем под новую категорию и цвет.
        f['photo'] = photo or svg_photo(
            CATS[f['category']], COLORS.get(f['color'], COLORS['другой']))
    con.execute(
        f'UPDATE items SET {", ".join(k + " = ?" for k in f)} WHERE id = ?', (*f.values(), item_id))


@endpoint('DELETE', r'items/([\w-]+)')
def delete_item(con, user, body, item_id):
    item = get_item(con, item_id)
    if item['owner_id'] != user['id'] and not is_admin(user):
        raise ApiError(
            403, 'Удалить объявление может только автор или администратор.')
    con.execute('DELETE FROM items WHERE id = ?', (item_id,))


@endpoint('POST', r'items/([\w-]+)/returned')
def mark_returned(con, user, body, item_id):
    item = get_item(con, item_id)
    if item['owner_id'] != user['id']:
        raise ApiError(403, 'Отметить возврат может только автор объявления.')
    if item['status'] != 'active':
        raise ApiError(400, 'Объявление уже закрыто.')
    close_item(con, item, skip={user['id']})


def close_item(con, item, skip):
    con.execute(
        "UPDATE items SET status = 'returned', returned_at = ? WHERE id = ?", (now(), item['id']))
    for chat in con.execute('SELECT a, b FROM chats WHERE item_id = ?', (item['id'],)).fetchall():
        for member in {chat['a'], chat['b']} - skip:
            notify(
                con, member, f'«{item["title"]}» отмечено как возвращённое. Спасибо за помощь!', f'#/item/{item["id"]}')


def member_chat(con, user, chat_id):
    chat = con.execute(
        'SELECT * FROM chats WHERE id = ? AND ? IN (a, b)', (chat_id, user['id'])).fetchone()
    if not chat:
        raise ApiError(404, 'Диалог не найден.')
    return chat, (chat['b'] if chat['a'] == user['id'] else chat['a'])


# Передачу подтверждают оба участника диалога: тогда объявление закрывается само.
@endpoint('POST', r'chats/([\w-]+)/handover')
def confirm_handover(con, user, body, chat_id):
    chat, other = member_chat(con, user, chat_id)
    item = get_item(con, chat['item_id'])
    if item['status'] != 'active':
        raise ApiError(400, 'Объявление уже закрыто.')
    con.execute('INSERT OR IGNORE INTO handovers VALUES (?, ?, ?)',
                (chat_id, user['id'], now()))
    if con.execute('SELECT COUNT(*) FROM handovers WHERE chat_id = ?', (chat_id,)).fetchone()[0] < 2:
        notify(
            con, other, f'{user["name"]} отметил(а), что вещь «{item["title"]}» передана. Подтвердите в чате.', f'#/chat/{chat_id}')
        return {'done': False}
    close_item(con, item, skip={user['id'], other})
    notify(con, other,
           f'Готово: вещь «{item["title"]}» вернулась к владельцу.', f'#/chat/{chat_id}')
    return {'done': True}


@endpoint('DELETE', r'chats/([\w-]+)/handover')
def cancel_handover(con, user, body, chat_id):
    chat, _ = member_chat(con, user, chat_id)
    if get_item(con, chat['item_id'])['status'] != 'active':
        raise ApiError(400, 'Передача уже подтверждена обеими сторонами.')
    con.execute(
        'DELETE FROM handovers WHERE chat_id = ? AND user_id = ?', (chat_id, user['id']))


@endpoint('POST', r'items/([\w-]+)/hidden', need='admin')
def toggle_hidden(con, user, body, item_id):
    item = get_item(con, item_id)
    if item['status'] == 'returned':
        raise ApiError(400, 'Возвращённое объявление скрывать не нужно.')
    con.execute('UPDATE items SET status = ? WHERE id = ?',
                ('active' if item['status'] == 'hidden' else 'hidden', item_id))


@endpoint('POST', r'items/([\w-]+)/fav')
def toggle_fav(con, user, body, item_id):
    get_item(con, item_id)
    if con.execute('DELETE FROM favs WHERE user_id = ? AND item_id = ?', (user['id'], item_id)).rowcount == 0:
        con.execute('INSERT INTO favs VALUES (?, ?)', (user['id'], item_id))


@endpoint('POST', r'items/([\w-]+)/complaints')
def create_complaint(con, user, body, item_id):
    get_item(con, item_id)
    con.execute('INSERT INTO complaints (item_id, from_id, reason, at) VALUES (?, ?, ?, ?)',
                (item_id, user['id'], field(body, 'reason', 300), now()))


@endpoint('GET', r'items/([\w-]+)/photo', need=None)
def item_photo(con, user, body, item_id):
    row = con.execute('SELECT photo FROM items WHERE id = ?',
                      (item_id,)).fetchone()
    if not row:
        raise ApiError(404, 'Фото не найдено.')
    return decode_photo(row['photo'])


@endpoint('POST', r'complaints/(\d+)/close', need='admin')
def close_complaint(con, user, body, complaint_id):
    con.execute(
        "UPDATE complaints SET status = 'closed' WHERE id = ?", (complaint_id,))


@endpoint('POST', r'users/([\w-]+)/block', need='admin')
def toggle_block(con, user, body, user_id):
    target = con.execute(
        'SELECT role, blocked FROM users WHERE id = ?', (user_id,)).fetchone()
    if not target or target['role'] == 'admin':
        raise ApiError(400, 'Этого пользователя нельзя заблокировать.')
    con.execute('UPDATE users SET blocked = ? WHERE id = ?',
                (0 if target['blocked'] else 1, user_id))
    con.execute('DELETE FROM sessions WHERE user_id = ?', (user_id,))


@endpoint('POST', 'chats')
def open_chat(con, user, body):
    item = get_item(con, str(body.get('itemId')))
    if item['owner_id'] == user['id']:
        raise ApiError(400, 'Это ваше объявление.')
    row = con.execute('SELECT id FROM chats WHERE item_id = ? AND a = ?',
                      (item['id'], user['id'])).fetchone()
    if row:
        return {'id': row['id']}
    chat_id = new_id()
    con.execute('INSERT INTO chats VALUES (?, ?, ?, ?)',
                (chat_id, item['id'], user['id'], item['owner_id']))
    return {'id': chat_id}


@endpoint('POST', r'chats/([\w-]+)/messages')
def send_message(con, user, body, chat_id):
    chat = con.execute(
        'SELECT a, b FROM chats WHERE id = ? AND ? IN (a, b)', (chat_id, user['id'])).fetchone()
    if not chat:
        raise ApiError(404, 'Диалог не найден.')
    text, photo = field(body, 'text', 1000, False), photo_field(body)
    if not text and not photo:
        raise ApiError(400, 'Пустое сообщение.')
    # Случайный id — единственная защита фото в чате: <img> не передаёт токен.
    con.execute('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)',
                (secrets.token_urlsafe(16), chat_id, user['id'], text, photo, now()))
    other = chat['b'] if chat['a'] == user['id'] else chat['a']
    notify(
        con, other, f'Новое сообщение от {user["name"]}', f'#/chat/{chat_id}')


@endpoint('GET', r'messages/([\w-]+)/photo', need=None)
def message_photo(con, user, body, message_id):
    row = con.execute(
        'SELECT photo FROM messages WHERE id = ? AND photo IS NOT NULL', (message_id,)).fetchone()
    if not row:
        raise ApiError(404, 'Фото не найдено.')
    return decode_photo(row['photo'])


@endpoint('POST', 'notifs/read')
def read_notifs(con, user, body):
    con.execute('UPDATE notifs SET read = 1 WHERE user_id = ?', (user['id'],))


# ---------- HTTP ----------

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        path = urlparse(self.path).path
        if path.startswith('/api/'):
            return self.handle_api('GET')
        # панель — отдельная страница, в меню сайта её нет
        if unquote(path).rstrip('/').lower() in ('/admin', '/админ'):
            path = '/admin.html'
        name = path.lstrip('/') or 'index.html'
        if name not in STATIC:  # не отдаём базу и исходники сервера
            return self.send_error(404)
        self.path = '/' + name
        super().do_GET()

    def end_headers(self):
        # Без этого браузер держит старые app.js и styles.css, и правки не видны до жёсткой перезагрузки.
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_POST(self):
        self.handle_api('POST')

    def do_PUT(self):
        self.handle_api('PUT')

    def do_DELETE(self):
        self.handle_api('DELETE')

    def send(self, code, data, mime='application/json; charset=utf-8'):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header(
            'Cache-Control', 'max-age=86400' if mime.startswith('image/') else 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, code, obj):
        self.send(code, json.dumps(obj, ensure_ascii=False).encode())

    def read_body(self):
        size = int(self.headers.get('Content-Length') or 0)
        if size > MAX_BODY:
            raise ApiError(413, 'Фото слишком большое. Выберите файл до 4 МБ.')
        try:
            body = json.loads(self.rfile.read(size) or b'{}')
        except ValueError:
            raise ApiError(400, 'Неверный формат запроса.')
        if not isinstance(body, dict):
            raise ApiError(400, 'Неверный формат запроса.')
        return body

    def current_user(self, con):
        auth = self.headers.get('Authorization', '')
        if not auth.startswith('Bearer '):
            return None
        return con.execute('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.blocked = 0', (auth[7:],)).fetchone()

    def handle_api(self, method):
        path = urlparse(self.path).path
        for route_method, pattern, fn, need in ROUTES:
            match = pattern.fullmatch(path)
            if match and route_method == method:
                break
        else:
            return self.send_json(404, {'error': 'Не найдено'})

        con = connect()
        try:
            body = self.read_body() if method in ('POST', 'PUT') else {}
            user = self.current_user(con)
            if need and not user:
                raise ApiError(401, 'Войдите в аккаунт, чтобы продолжить.')
            if need == 'admin' and not is_admin(user):
                raise ApiError(403, 'Только для администратора.')
            result = fn(con, user, body, *match.groups())
            con.commit()
        except ApiError as e:
            return self.send_json(e.code, {'error': e.msg})
        except Exception:
            self.log_error('Ошибка в %s %s', method, path)
            import traceback
            traceback.print_exc()
            return self.send_json(500, {'error': 'На сервере что-то пошло не так. Попробуйте ещё раз.'})
        finally:
            con.close()

        if isinstance(result, Binary):
            self.send(200, result.data, result.mime)
        else:
            self.send_json(200, result if result is not None else {'ok': True})


# ---------- База и демо-данные ----------

SEED_ITEMS = [
    ('lost', 'Чёрный рюкзак Nike', 'Оставил рюкзак у фудкорта. Внутри ноутбук Lenovo и тетради, на молнии красный брелок.',
     'bags', 'черный', 'Nike', 'ТРЦ Mega Silk Way', 51.0889, 71.4085, 3, 'u1', '🎒'),
    ('found', 'Найден чёрный рюкзак', 'Рюкзак лежал на стуле возле фудкорта, внутри ноутбук. Передал на охрану, могу помочь забрать.',
     'bags', 'черный', 'Nike', 'ТРЦ Mega Silk Way', 51.0893, 71.4093, 2, 'u2', '🎒'),
    ('lost', 'iPhone 13 в синем чехле', 'Потеряла телефон на набережной вечером. Синий силиконовый чехол, на экране трещина в углу.',
     'electronics', 'синий', 'Apple', 'Набережная Есиля', 51.1262, 71.4312, 5, 'u3', '📱'),
    ('found', 'Телефон Apple в синем чехле', 'Нашёл iPhone на скамейке в парке, экран треснул. Телефон заблокирован.',
     'electronics', 'синий', 'Apple', 'Центральный парк', 51.1560, 71.4185, 4, 'u1', '📱'),
    ('lost', 'Связка ключей с брелоком', 'Три ключа и брелок-сердечко серебристого цвета. Скорее всего выпали на парковке.',
     'keys', 'серебристый', '', 'ТРЦ Keruen', 51.1287, 71.4302, 1, 'u2', '🔑'),
    ('found', 'Ключи на зелёном брелоке', 'Ключи от домофона и квартиры на зелёном брелоке, нашла у входа на рынок.',
     'keys', 'зеленый', '', 'Центральный рынок', 51.1716, 71.4175, 6, 'u3', '🔑'),
    ('lost', 'Удостоверение личности', 'Потерял удостоверение в синей обложке в зоне вылета. Фамилия Касымов.',
     'docs', 'синий', '', 'Аэропорт Астаны', 51.0222, 71.4669, 8, 'u2', '🪪'),
    ('found', 'Коричневый кожаный кошелёк', 'Кошелёк без денег, внутри скидочные карты. Нашёл у входа в торговый центр.',
     'bags', 'коричневый', 'Tommy Hilfiger', 'Хан Шатыр', 51.1323, 71.4036, 2, 'u2', '👛'),
    ('lost', 'Собака корги по кличке Бублик', 'Рыжий корги, откликается на Бублик, на шее синий ошейник. Убежал во время прогулки.',
     'pets', 'желтый', '', 'Ботанический сад', 51.1085, 71.4130, 1, 'u3', '🐕'),
    ('found', 'Серебряное кольцо', 'Кольцо с маленьким камнем, нашёл в аудитории 304. Отдам по описанию гравировки.',
     'jewelry', 'серебристый', 'Pandora', 'ЕНУ им. Гумилёва, ул. Сатпаева', 51.1615, 71.4660, 3, 'u1', '💍'),
    ('lost', 'Красная куртка Columbia', 'Оставила куртку на скамейке у фонтана, размер S, в кармане перчатки.',
     'clothes', 'красный', 'Columbia', 'Центральный парк', 51.1563, 71.4190, 7, 'u2', '🧥'),
    ('found', 'Красная куртка у фонтана', 'Красная женская куртка, небольшой размер, в кармане перчатки. Отнёс администрации парка.',
     'clothes', 'красный', 'Columbia', 'Центральный парк', 51.1558, 71.4182, 6, 'u3', '🧥'),
    ('found', 'Наушники AirPods', 'Белый кейс с наушниками, нашла в автобусе 12.',
     'electronics', 'белый', 'Apple', 'Остановка на пр. Абая', 51.1650, 71.4250, 12, 'u1', '🎧'),
]


def seed(con):
    created = now() - 30 * 86400_000
    demo_hash = hash_password('demo123')
    users = [
        ('u1', 'Айгерим Садыкова', 'aigerim@example.kz',
         '+7 701 000 11 22', 'user', demo_hash),
        ('u2', 'Данияр Касымов', 'daniyar@example.kz',
         '+7 702 000 33 44', 'user', demo_hash),
        ('u3', 'Мария Петрова', 'maria@example.kz',
         '+7 705 000 55 66', 'user', demo_hash),
        ('admin', 'Администратор', 'admin@lostfound.kz',
         '', 'admin', hash_password('admin123')),
    ]
    con.executemany('INSERT INTO users (id, name, email, phone, role, pass_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    [u + (created,) for u in users])

    for i, (kind, title, desc, cat, color, brand, place, lat, lng, ago, owner, emoji) in enumerate(SEED_ITEMS):
        at = now() - ago * 86400_000
        con.execute('INSERT INTO items (id, type, title, description, category, color, brand, place, lat, lng, date, owner_id, photo, created_at) '
                    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    (f'i{i}', kind, title, desc, cat, color, brand, place, lat, lng, day(ago), owner, seed_photo(f'i{i}', emoji, COLORS[color]), at))
    con.execute("UPDATE items SET status = 'returned', returned_at = ? WHERE id = 'i12'",
                (now() - 10 * 86400_000,))

    con.execute("INSERT INTO chats VALUES ('c1', 'i0', 'u2', 'u1')")
    con.executemany('INSERT INTO messages VALUES (?, ?, ?, ?, NULL, ?)', [
        (secrets.token_urlsafe(16), 'c1', 'u2',
         'Здравствуйте! Кажется, я нашёл ваш рюкзак. Какой брелок на молнии?', now() - 86400_000),
        (secrets.token_urlsafe(16), 'c1', 'u1',
         'Красный, в форме мяча. И внутри ноутбук Lenovo.', now() - 86300_000),
    ])
    con.execute("INSERT INTO complaints (item_id, from_id, reason, at) VALUES ('i9', 'u3', 'Похоже на спам', ?)", (now() - 20_000_000,))


def init_db():
    con = connect()
    con.execute('PRAGMA journal_mode = WAL')
    con.executescript(SCHEMA)
    if not con.execute('SELECT 1 FROM users').fetchone():
        seed(con)
    # Перерисовать сгенерированные картинки (не загруженные фото): у демо-вещей заменить на фото из seed_photos.
    emojis = {f'i{i}': row[-1] for i, row in enumerate(SEED_ITEMS)}
    for item_id, category, color, photo in con.execute("SELECT id, category, color, photo FROM items WHERE photo LIKE 'data:image/svg+xml%'").fetchall():
        art = (emojis.get(item_id, CATS[category]),
               COLORS.get(color, COLORS['другой']))
        fresh = seed_photo(
            item_id, *art) if item_id in emojis else svg_photo(*art)
        if fresh != photo:
            con.execute('UPDATE items SET photo = ? WHERE id = ?',
                        (fresh, item_id))
    # Демо-вещи переехали из Алматы в Астану: обновить место у уже созданной базы.
    con.executemany("UPDATE items SET description = ?, place = ?, lat = ?, lng = ? WHERE id = ? AND lat < 45",
                    [(r[2], r[6], r[7], r[8], f'i{i}') for i, r in enumerate(SEED_ITEMS)])
    con.execute("UPDATE users SET city = 'Астана' WHERE city = 'Алматы'")
    con.commit()
    con.close()


if __name__ == '__main__':
    init_db()
    port = int(os.environ.get('PORT', 5517))
    print(f'Lost & Found: http://localhost:{port}  (база: {DB_PATH})')
    # В Docker нужен HOST=0.0.0.0, иначе порт не пробросится наружу
    ThreadingHTTPServer(
        (os.environ.get('HOST', '127.0.0.1'), port), Handler).serve_forever()
