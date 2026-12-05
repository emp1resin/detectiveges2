import assert from 'node:assert/strict';
import {DEBRIEF, EVIDENCE, ROLES} from '../case.mjs';
import {act, createRoom, joinRoom, summary} from '../game.mjs';

// Each query is something a player can actually type. The two columns of
// the matrix are independent: a choice about the payment cannot lock either
// camera record out of the following round.
const firstQuestions = [
  {branch: 'family', text: 'За что Егор получил деньги?', release: 'receipt'},
  {branch: 'sound', text: 'Кто звучит на этой фонограмме?', release: 'track'},
  {branch: 'image', text: 'В какой момент были сняты фотографии в коллаже?'},
  {branch: 'neutral', text: 'Были ли у редакции сведения о погоде?'}
];
const secondQuestions = [
  {branch: 'wide', text: 'Пришлите непрерывный общий план.', release: 'wide'},
  {branch: 'portraits', text: 'Кто сидел за столом на полосах портретной камеры?', release: 'portraits'},
  {branch: 'neutral', text: 'Были ли у редакции сведения о погоде?'}
];
const originals = ['sheet', 'fund', 'receipt', 'track', 'wide', 'portraits', 'statement'];

// First use a normal deal. Then move the two real identities to a specified
// pair of dealt roles. All of the role-specific grants and all later unlocks
// come from the game. This makes coverage independent of the random shuffle.
function deal(size) {
  const room = createRoom('STUDYA', {size, mode: 'duo', name: 'Читатель', claim: 'a'.repeat(32)});
  joinRoom(room, {name: 'Репортёр', claim: 'b'.repeat(32)});
  act(room, room.players[0], {type: 'start'});
  return room;
}

function choosePair(template, roles) {
  const room = structuredClone(template);
  const [a, b] = roles.map(id => room.players.find(p => p.role === id));
  const seats = room.players.map(({name, token, restore, bot}) => ({name, token, restore, bot}));
  const people = [a, b, ...room.players.filter(p => p !== a && p !== b)];
  people.forEach((p, index) => {
    const seat = seats[index];
    Object.assign(p, seat, {ready: seat.bot, intro: seat.bot});
  });
  room.host = a.id;
  for (const p of [a, b]) act(room, p, {type: 'intro'});
  return {room, pair: [a, b]};
}

function finishRound(room, pair, round) {
  for (const [index, player] of pair.entries()) {
    const partner = pair[1 - index];
    const view = summary(room, player);
    assert.equal(view.phase, 'round');
    assert.equal(view.round, round);
    assert.equal(view.result, null);
    assert.ok(!view.debrief);
    assert.ok(view.players.every(p => !p.role || !('secret' in p.role)));
    const {prompt, grant} = view.me.task;
    assert.ok(prompt && grant.length, player.role + ', раунд ' + round + ': нет материала');
    for (const id of grant) assert.ok(view.docs[id], player.role + ': ' + id);
    const material = grant[0];
    if (round === 1) {
      for (const id of originals) assert.equal(view.docs[id], undefined, player.role + ': ранний оригинал ' + id);
    }
    if (round === 2) {
      for (const id of ['wide', 'portraits', 'statement']) assert.equal(view.docs[id], undefined);
    }
    act(room, player, {type: 'share', to: partner.id, refs: [material], text: 'Как ты прочитал этот фрагмент?'});
    act(room, player, {type: 'note', round, refs: [material], text: 'Сохраняю источник, который мы обсудили.'});
    act(room, player, {type: 'ready', round});
  }
}

function council(room, pair, question) {
  assert.equal(room.phase, 'council');
  act(room, pair[0], {type: 'propose', refs: ['collage'], text: question.text, keep: true});
  const draft = room.proposal.id;
  for (const p of pair) act(room, p, {type: 'vote', draft, yes: true});
  assert.equal(room.history.at(-1).branch, question.branch);
  if (question.release) assert.ok(room.board.includes(question.release));
}

// Exercise the optional personal request on a copy. The main path reaches
// the verdict even when neither player requests the second original.
function checkOtherSource(current, pair, options) {
  const room = structuredClone(current);
  const otherSource = options.find(question => question.release && !room.board.includes(question.release));
  const [owner, reader] = pair.map(p => room.players.find(v => v.id === p.id));
  const id = otherSource.release;
  assert.equal(summary(room, reader).docs[id], undefined);
  act(room, owner, {type: 'ask', round: room.round, text: otherSource.text, refs: ['collage']});
  assert.ok(summary(room, owner).docs[id]);
  assert.equal(summary(room, reader).docs[id], undefined);
  act(room, owner, {type: 'share', to: reader.id, refs: [id]});
  assert.ok(summary(room, reader).docs[id]);
  assert.ok(!room.board.includes(id));
}

for (const role of ROLES) {
  assert.equal(role.rounds.length, 3);
  for (const job of role.rounds) {
    assert.ok(job.zone && job.onSite && job.alternative && job.grant.length, role.id);
    assert.notEqual(job.onSite, job.alternative);
    for (const id of job.grant) assert.ok(Object.hasOwn(EVIDENCE, id), role.id + ': ' + id);
  }
}
for (const {title, text, refs} of DEBRIEF) {
  assert.ok(title && text && refs.length);
  for (const id of refs) assert.ok(Object.hasOwn(EVIDENCE, id), id);
}

let combinations = 0, paths = 0;
for (const size of [7, 8, 9, 10]) {
  const template = deal(size);
  const deck = ROLES.slice(0, size);
  for (const [index, firstRole] of deck.entries()) {
    for (const secondRole of deck.slice(index + 1)) {
      combinations++;
      for (const first of firstQuestions) {
        for (const second of secondQuestions) {
          const {room, pair} = choosePair(template, [firstRole.id, secondRole.id]);
          finishRound(room, pair, 1);
          council(room, pair, first);
          checkOtherSource(room, pair, firstQuestions);
          finishRound(room, pair, 2);
          council(room, pair, second);
          checkOtherSource(room, pair, secondQuestions);
          finishRound(room, pair, 3);
          for (const p of pair) {
            const view = summary(room, p);
            assert.equal(view.phase, 'verdict');
            assert.equal(view.result, null);
            assert.ok(!view.debrief);
            for (const id of [...originals, 'veraTape', 'levTape']) {
              assert.ok(view.board.includes(id) && view.docs[id], p.role + ': ' + id);
            }
          }
          paths++;
        }
      }
    }
  }
}
assert.equal(combinations, 130);
assert.equal(paths, 1560);
console.log('Проверены 30 поручений и 1 560 путей к вердикту: 130 вариантов пары и 12 сочетаний запросов.');
