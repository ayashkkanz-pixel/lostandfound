// Запуск: node match.test.js
const assert = require('node:assert');
const M = require('./match.js');

const lost = { id: 'a', type: 'lost', status: 'active', title: 'Чёрный рюкзак Nike', desc: 'Потерял рюкзак с ноутбуком', category: 'bags', color: 'черный', brand: 'Nike', date: '2026-12-01', lat: 43.2017, lng: 76.8925 };
const found = { ...lost, id: 'b', type: 'found', title: 'Найден чёрный рюкзак', desc: 'рюкзак у фудкорта', date: '2026-12-02' };
const ring = { id: 'c', type: 'found', status: 'active', title: 'Серебряное кольцо', desc: 'кольцо', category: 'jewelry', color: 'серебристый', brand: 'Pandora', date: '2026-11-01', lat: 43.35, lng: 77.04 };

assert.ok(M.matchScore(lost, found).score > 80, 'похожие вещи должны совпасть');
assert.ok(M.matchScore(lost, ring).score < 20, 'разные вещи не должны совпасть');
assert.equal(M.dateSim(lost, { ...found, date: '2026-11-20' }), 0, 'найдено раньше, чем потеряно');
assert.deepEqual(M.findMatches(lost, [lost, found, ring]).map(m => m.item.id), ['b', 'c']);

const red = M.colorHist([255, 0, 0, 255, 255, 0, 0, 255]);
assert.equal(M.histSim(red, red), 1);
assert.equal(M.histSim(red, M.colorHist([0, 0, 255, 255])), 0);

console.log('match.js: все проверки пройдены');
