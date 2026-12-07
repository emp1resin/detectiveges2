import assert from 'node:assert/strict';
import test from 'node:test';
import {act, advanceClock, createRoom, joinRoom, saveVoiceAccess, summary} from '../game.mjs';

const minute = 60_000;
const originals = ['sheet', 'fund', 'receipt', 'track', 'wide', 'portraits', 'statement'];
const recordings = {'03': 'audioClip', '04': 'audioClip', '05': 'egorShort', '06': 'ingaAlibi',
  '07': 'levVoice', '12': 'veraTape', '13': 'veraTape', '14': 'levTape'};
const questions = {
  family: 'За что Егор получил деньги?',
  sound: 'Кто звучит на этой фонограмме?',
  image: 'В какой момент были сняты фотографии в коллаже?',
  wide: 'Пришлите непрерывный общий план.'
};

function lobby(mode = 'company') {
  const capacity = mode === 'duo' ? 2 : 7;
  const room = createRoom('VOICES', {mode, size: 7, cooperative: true, name: 'Читатель 1', claim: '1'.repeat(32)});
  for (let i = 2; i <= capacity; i++) {
    joinRoom(room, {name: 'Читатель ' + i, claim: String(i).repeat(32)});
  }
  return room;
}

function humans(room) {
  return room.players.filter(player => !player.bot && player.active);
}

function send(room, player, action) {
  const reply = act(room, player, action);
  saveVoiceAccess(room);
  return reply;
}

function started(mode) {
  const room = lobby(mode);
  send(room, room.players[0], {type: 'start'});
  return room;
}

function finishRound(room) {
  const players = humans(room);
  for (const [index, player] of players.entries()) {
    send(room, player, {type: 'intro'});
    send(room, player, {type: 'note', round: room.round, text: 'Надо проверить подпись к пересылке.', refs: ['collage']});
    send(room, player, {type: 'ready', round: room.round, partner: players[(index + 1) % players.length].id});
  }
}

function vote(room, yes = true) {
  const draft = room.proposal.id;
  for (const player of humans(room)) {
    if (room.proposal?.id !== draft) break;
    send(room, player, {type: 'vote', draft, yes});
  }
}

function council(room, branch) {
  finishRound(room);
  assert.equal(room.phase, 'council');
  send(room, humans(room)[0], {type: 'propose', text: questions[branch], refs: ['collage'], keep: true});
  vote(room);
  assert.equal(room.history.at(-1).branch, branch);
}

function ask(room, player, branch) {
  return send(room, player, {type: 'ask', round: room.round, text: questions[branch], refs: ['collage']});
}

function share(room, sender, reader, doc) {
  return send(room, sender, {type: 'share', to: reader.id, refs: [doc]});
}

function participant(room, role) {
  return room.players.find(player => player.role === role);
}

function ids(room, player) {
  const view = summary(room, player);
  for (const cue of view.voices) {
    assert.ok(cue.title?.trim() && cue.actor?.trim() && cue.line?.trim(), 'Кто говорит, заголовок и текст записи ' + cue.id);
    if (cue.doc) assert.ok(view.docs[cue.doc], 'Запись открывает чужой материал ' + cue.doc);
  }
  const cues = view.voices.map(cue => cue.id);
  assert.equal(new Set(cues).size, cues.length, 'В досье повторился номер записи');
  for (const [number, doc] of Object.entries(recordings)) {
    assert.equal(cues.includes(number), Boolean(view.docs[doc]), number + ' ↔ ' + doc + ' у ' + player.role);
  }
  return cues;
}

function beforeEnding(room) {
  for (const player of humans(room)) {
    assert.deepEqual(ids(room, player).filter(id => id >= '15'), []);
  }
}

function assertArchive(room) {
  for (const player of humans(room)) {
    const view = summary(room, player);
    for (const doc of [...originals, 'veraTape', 'levTape']) {
      assert.ok(view.board.includes(doc) && view.docs[doc], 'В общем архиве отсутствует ' + doc);
    }
    for (const number of ['12', '13', '14']) assert.ok(ids(room, player).includes(number));
  }
}

test('75, 80 и 87 минут: тот же запрос не дублирует событие; незаконченный вердикт закрыт без обвинения', () => {
  const room = started('company');
  const host = room.players[0];
  const initial = room.startedAt;
  const clock = summary(room, host).schedule;
  assert.deepEqual([clock.archiveAt, clock.verdictAt, clock.closeAt], [75, 80, 87].map(n => initial + n * minute));
  for (const [at, expected] of [[75 * minute - 1, false], [75 * minute, true], [75 * minute, false], [80 * minute - 1, false]]) {
    assert.equal(advanceClock(room, initial + at), expected);
    assert.equal(room.phase, 'round');
    assert.ok(!room.board.includes('wide'));
  }
  assert.equal(summary(room, host).schedule.level, 1);
  assert.equal(advanceClock(room, initial + 80 * minute), true);
  assert.equal(room.phase, 'verdict');
  assert.equal(room.round, 3);
  assert.equal(summary(room, host).schedule.level, 2);
  assert.ok(!room.board.includes('wide'));
  send(room,host,{type:'requestOriginals'});
  assertArchive(room);
  send(room, host, {type: 'propose', who: 'Мы обвиняем Егора Синицына', refs: ['collage']});
  assert.ok(room.proposal);
  assert.equal(advanceClock(room, initial + 80 * minute), false);
  assert.equal(advanceClock(room, initial + 87 * minute - 1), false);
  beforeEnding(room);
  assert.equal(advanceClock(room, initial + 87 * minute), true);
  assert.equal(room.phase, 'done');
  assert.equal(room.proposal, null);
  assert.equal(room.result.outcome, 'open');
  assert.equal(room.result.points, null);
  assert.equal(summary(room, host).schedule.level, 3);
  assert.deepEqual(ids(room, host).filter(id => id >= '15'), []);
  assert.equal(summary(room,host).debrief,null);
  send(room,host,{type:'readDebrief'});
  assert.deepEqual(ids(room, host).filter(id => id >= '15'), ['22']);
  const finished = structuredClone(room);
  assert.equal(advanceClock(room, initial + 100 * minute), false);
  assert.deepEqual(room, finished);
});

test('после долгого перерыва редакция сразу получает архив, опоздавший запрос к расписанию его не меняет', () => {
  const room = started('company');
  assert.equal(advanceClock(room, room.startedAt + 95 * minute), true);
  assert.ok(!room.board.includes('wide'));
  assert.equal(room.phase, 'done');
  assert.equal(room.result.points, null);
  const finished = structuredClone(room);
  assert.equal(advanceClock(room, room.startedAt + 75 * minute), false);
  assert.deepEqual(room, finished);
});

test('организатор может открыть финальные источники после 75 минут; раньше и с другого места это недоступно', () => {
  const room = started('company');
  const [host, member] = humans(room);
  assert.throws(() => send(room, host, {type: 'fastTrack'}));
  advanceClock(room, room.startedAt + 75 * minute);
  assert.throws(() => send(room, member, {type: 'fastTrack'}));
  send(room, host, {type: 'fastTrack'});
  assert.equal(room.phase, 'verdict');
  assertArchive(room);
  assert.equal(advanceClock(room, room.startedAt + 80 * minute), false);
});

test('вдвоём, в незапущенной комнате и в старом сохранении без startedAt отсчёт не запускается', () => {
  const duo = started('duo');
  const legacy = started('company');
  delete legacy.startedAt;
  legacy.created -= 30 * 24 * 60 * minute;
  for (const room of [duo, legacy, lobby('company')]) {
    const current = structuredClone(room);
    assert.equal(summary(room, room.players[0]).schedule, null);
    assert.equal(advanceClock(room, Date.now() + 30 * 24 * 60 * minute), false);
    assert.deepEqual(room, current);
  }
});

test('в комнате ожидания досье пустое; на вводной слышны рассказчик и Егор; запись с закрытой карточки не видна', () => {
  const room = lobby();
  for (const player of humans(room)) assert.deepEqual(summary(room, player).voices, []);
  send(room, room.players[0], {type: 'start'});
  for (const player of humans(room)) {
    assert.equal(summary(room, player).me.intro, false);
    assert.deepEqual(ids(room, player).filter(id => id <= '02'), ['01', '02']);
    assert.ok(ids(room, player).every(id => id < '08'));
  }
  const timur = participant(room, 'timur'), misha = participant(room, 'misha');
  assert.ok(ids(room, timur).includes('03'));
  assert.ok(!ids(room, misha).includes('03'));
  share(room, timur, misha, 'audioClip');
  assert.ok(ids(room, misha).includes('04'));
});

for (const [branch, publicCue, other] of [['family', '08', 'sound'], ['sound', '09', 'family'], ['image', null, 'family']]) {
  test('первый выбор «' + branch + '»: запись совета не выдаётся за адресную находку', () => {
    const room = started('company');
    council(room, branch);
    const player = participant(room, 'nadya');
    const branchCues = () => ids(room, player).filter(id => id === '08' || id === '09');
    assert.deepEqual(branchCues(), publicCue ? [publicCue] : []);
    assert.deepEqual(ids(room, player).filter(id => ['12', '13', '14'].includes(id)), []);
    ask(room, player, other);
    if (other !== 'family') ask(room, player, 'family');
    else ask(room, player, 'sound');
    assert.ok(summary(room, player).docs.receipt && summary(room, player).docs.track);
    assert.deepEqual(branchCues(), publicCue ? [publicCue] : []);
    assert.deepEqual(ids(room, player).filter(id => ['12', '13', '14'].includes(id)), ['12', '13']);
    council(room, 'wide');
    assert.ok(ids(room, player).includes('14'));
    assert.deepEqual(branchCues(), publicCue ? [publicCue] : []);
    finishRound(room);
    beforeEnding(room);
    assert.deepEqual(branchCues(), publicCue ? [publicCue] : []);
    send(room,player,{type:'requestOriginals'});
    assertArchive(room);
  });
}

test('реплика Егора о расписке появляется у Лады и Миши после двух прочтений; одна фотографическая ветка её не выдаёт', () => {
  const room = started('company');
  council(room, 'image');
  const lada = participant(room, 'lada'), misha = participant(room, 'misha'), other = participant(room, 'nadya');
  for (const player of humans(room)) assert.ok(!ids(room, player).includes('10'));
  ask(room, lada, 'family');
  assert.ok(summary(room, lada).docs.receipt && !summary(room, misha).docs.receipt);
  for (const player of humans(room)) assert.ok(!ids(room, player).includes('10'));
  share(room, lada, misha, 'receipt');
  share(room, lada, other, 'receipt');
  for (const player of humans(room)) {
    assert.equal(ids(room, player).includes('10'), [lada.id, misha.id].includes(player.id), player.role);
  }
  council(room, 'wide');
  finishRound(room);
  assert.ok(ids(room, lada).includes('10') && ids(room, misha).includes('10'));
});

test('два сменщика могут сопоставить расписку; запись сохраняется у них после возвращения владельцев', () => {
  const room = started('company');
  council(room, 'image');
  const owners = ['lada', 'misha'].map(role => participant(room, role));
  for (const owner of owners) send(room, owner, {type: 'away'});
  const covers = owners.map(owner => humans(room).find(p => p.takeover.some(job => job.ownerId === owner.id && job.round === room.round)));
  assert.ok(covers[0] && covers[1] && covers[0].id !== covers[1].id);
  ask(room, covers[0], 'family');
  for (const cover of covers) assert.ok(!ids(room, cover).includes('10'));
  share(room, covers[0], covers[1], 'receipt');
  for (const cover of covers) assert.ok(ids(room, cover).includes('10'), 'Сменщик ' + cover.name + ' должен услышать ответ на переданную расписку');
  for (const owner of owners) send(room, owner, {type: 'back'});
  for (const cover of covers) assert.ok(ids(room, cover).includes('10'), 'Личная запись пропала после возврата роли');
});

test('сверка края кадра и листа съёмки открывается лично после встречи двух карточек во втором раунде', () => {
  const room = started('company');
  council(room, 'family');
  const first = participant(room, 'misha'), second = participant(room, 'timur'), other = participant(room, 'raya');
  for (const player of [first, second, other]) assert.ok(!ids(room, player).includes('11'));
  share(room, first, second, 'wideEdge');
  assert.ok(ids(room, second).includes('11'));
  assert.ok(!ids(room, first).includes('11'));
  share(room, second, first, 'sheetFront');
  assert.ok(ids(room, first).includes('11'));
  assert.ok(!ids(room, other).includes('11'));
  council(room, 'wide');
  finishRound(room);
  for (const player of [first, second]) assert.ok(ids(room, player).includes('11'));
});

const solved = {
  who: 'Мы обвиняем Ингу Ракитину',
  lie: 'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов.',
  why: 'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список.',
  proof: 'Лист съёмки У1 указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев.',
  refs: ['sheet', 'wide', 'portraits', 'fund', 'statement']
};
const verdicts = [
  [solved, 'solved', ['15','16']],
  [{who: 'Егор Синицын столкнул Веру'}, 'wrong', ['17','18']],
  [{who: 'Не Егор, а Лев Громов'}, 'wrong', ['17','19']],
  [{who: 'Мы обвиняем Ингу Ракитину'}, 'guess', ['20']],
  [{who: 'Пока не установили'}, 'open', ['21']],
  [{who: 'Или Егор Синицын, или Инга Ракитина. Мы ещё спорим.'}, 'review', []],
  [{who: 'Мы обвиняем Ингу Ракитину', proof: 'Кобальтовый квадрат значит галактическую сингулярность.'}, 'review', []],
  [{who: 'Вера упала сама'}, 'wrong', []]
];

for (const [report, outcome, expected] of verdicts) {
  test('финальный протокол «' + report.who + '» получает свои реплики', () => {
    const room = started('company');
    advanceClock(room, room.startedAt + 80 * minute);
    const host = room.players[0];
    send(room,host,{type:'requestOriginals'});
    beforeEnding(room);
    const proposal = {type: 'propose', refs: ['collage'], ...report};
    if (outcome === 'review') {
      assert.ok(send(room, host, proposal).clarify);
      assert.equal(room.proposal, null);
    }
    send(room, host, {...proposal, keep: true});
    beforeEnding(room);
    vote(room);
    assert.equal(room.phase, 'done');
    assert.equal(room.result.outcome, outcome);
    assert.equal(room.result.form.who, report.who);
    if (outcome === 'review') assert.equal(room.result.points, null);
    for (const player of humans(room)) assert.deepEqual(ids(room, player).filter(id => id >= '15'), expected);
    const completed = structuredClone(room);
    assert.equal(advanceClock(room, room.startedAt + 100 * minute), false);
    assert.deepEqual(room, completed);
  });
}

test('две отклонённые редакции оставляют дело без согласованного обвинения, даже если его предлагали', () => {
  const room = started('company');
  advanceClock(room, room.startedAt + 80 * minute);
  send(room,room.players[0],{type:'requestOriginals'});
  for (let i = 0; i < 2; i++) {
    send(room, room.players[0], {type: 'propose', ...solved});
    vote(room, false);
    if (i === 0) { assert.equal(room.phase, 'verdict'); beforeEnding(room); }
  }
  assert.equal(room.result.outcome, 'open');
  assert.equal(room.result.points, null);
  assert.ok(!room.result.form);
  for (const player of humans(room)) assert.deepEqual(ids(room, player).filter(id => id >= '15'), ['22']);
});
