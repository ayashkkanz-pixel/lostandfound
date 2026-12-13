"""Проверка API на временной базе. Запуск: python server_test.py"""
import json
import os
import tempfile
import threading
import urllib.error
import urllib.request

os.environ['LF_DB'] = os.path.join(tempfile.mkdtemp(), 'test.db')
import server  # noqa: E402  (сначала задаём путь к базе)

server.init_db()
httpd = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{httpd.server_port}'


def call(method, path, body=None, token=None):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})})
    try:
        with urllib.request.urlopen(req) as res:
            return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def login(email, password, admin=False):
    return call('POST', '/api/login', {'email': email, 'password': password, 'admin': admin})[1]['token']


item = {'type': 'found', 'title': 'Чёрный рюкзак', 'desc': 'У фудкорта', 'category': 'bags', 'color': 'черный',
        'place': 'Mega', 'lat': 43.2, 'lng': 76.89, 'date': '2026-01-01', 'matches': [{'id': 'i0', 'score': 90}]}

status, body = call('POST', '/api/register', {'name': 'Тест', 'email': 'T@example.kz', 'password': 'test123'})
assert status == 200, body
alice = body['token']
assert call('POST', '/api/register', {'name': 'Тест', 'email': 't@example.kz', 'password': 'test123'})[0] == 409
assert call('POST', '/api/login', {'email': 't@example.kz', 'password': 'wrong'})[0] == 401

assert call('POST', '/api/items', item)[0] == 401, 'без входа объявление не создать'
assert call('POST', '/api/items', {**item, 'photo': 'data:image/svg+xml;base64,PHN2Zz4='}, alice)[0] == 400, 'SVG загружать нельзя'
status, body = call('POST', '/api/items', item, alice)
assert status == 200, body
new_id = body['id']

aigerim = login('aigerim@example.kz', 'demo123')
notifs = call('GET', '/api/state', token=aigerim)[1]['notifs']
assert any('Чёрный рюкзак' in n['text'] for n in notifs), 'автор похожего объявления получил уведомление'

assert call('DELETE', f'/api/items/{new_id}', token=aigerim)[0] == 403, 'чужое объявление удалить нельзя'
assert call('PUT', f'/api/items/{new_id}', {**item, 'title': 'Чужая правка'}, aigerim)[0] == 403, 'чужое объявление не изменить'
assert call('PUT', f'/api/items/{new_id}', {**item, 'title': 'Синий рюкзак', 'color': 'синий'}, alice)[0] == 200
assert call('PUT', f'/api/items/{new_id}', {**item, 'lat': None}, alice)[0] == 400, 'без места не сохранить'
edited = next(i for i in call('GET', '/api/state', token=alice)[1]['items'] if i['id'] == new_id)
assert (edited['title'], edited['color']) == ('Синий рюкзак', 'синий')
assert call('POST', f'/api/items/{new_id}/hidden', token=aigerim)[0] == 403, 'скрывать может только админ'

assert call('POST', '/api/login', {'email': 'admin@lostfound.kz', 'password': 'admin123'})[0] == 403, 'админ не входит через сайт'
assert call('POST', '/api/login', {'email': 'aigerim@example.kz', 'password': 'demo123', 'admin': True})[0] == 403, 'в панель только админ'
admin = login('admin@lostfound.kz', 'admin123', admin=True)
assert call('POST', f'/api/items/{new_id}/hidden', token=admin)[0] == 200
assert all(i['id'] != new_id for i in call('GET', '/api/state')[1]['items']), 'скрытое не видно гостям'
assert 'email' not in call('GET', '/api/state')[1]['users'][0], 'email не утекает гостям'

chat = call('POST', '/api/chats', {'itemId': 'i0'}, alice)[1]['id']
assert call('POST', f'/api/chats/{chat}/messages', {'text': 'Привет'}, alice)[0] == 200
assert call('POST', f'/api/chats/{chat}/messages', {'text': 'Чужой'}, admin)[0] == 404, 'чужой диалог закрыт'

# передача: одной стороны мало, отмена работает, после второго подтверждения объявление закрыто
assert call('POST', f'/api/chats/{chat}/handover', {}, alice)[1] == {'done': False}
assert call('DELETE', f'/api/chats/{chat}/handover', token=alice)[0] == 200
assert call('POST', f'/api/chats/{chat}/handover', {}, alice)[1] == {'done': False}
assert call('POST', f'/api/chats/{chat}/handover', {}, admin)[0] == 404, 'чужой не подтверждает'
assert call('POST', f'/api/chats/{chat}/handover', {}, aigerim)[1] == {'done': True}
assert next(i for i in call('GET', '/api/state')[1]['items'] if i['id'] == 'i0')['status'] == 'returned'
assert call('DELETE', f'/api/chats/{chat}/handover', token=alice)[0] == 400, 'после закрытия не отменить'

assert call('DELETE', f'/api/items/{new_id}', token=admin)[0] == 200
for path in ('/lostfound.db', '/server.py', '/../server.py'):
    try:
        urllib.request.urlopen(BASE + path)
        raise AssertionError(path + ' не должен отдаваться')
    except urllib.error.HTTPError as e:
        assert e.code == 404

httpd.shutdown()
print('server.py: все проверки пройдены')
