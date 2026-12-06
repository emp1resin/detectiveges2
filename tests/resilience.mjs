import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import test from 'node:test';
import {handle} from '../api.mjs';
import {createStore} from '../local-store.mjs';

const claim = () => randomUUID().replaceAll('-', '');
const jsonHeaders = {'Content-Type': 'application/json'};
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCIASi3/9k=', 'base64');

async function fixture(t) {
  const tmp = await realpath(tmpdir());
  const dir = await mkdtemp(join(tmp, 'quest-resilience-'));
  const store = createStore(dir);
  t.after(async () => {
    store.close();
    const target = await realpath(dir);
    assert.equal(dirname(target), tmp);
    assert.ok(basename(target).startsWith('quest-resilience-'));
    await rm(target, {recursive: true, force: true});
  });
  const call = (path, method, data, token, headers = jsonHeaders) => {
    const request = new Request('https://quest.example' + path, {method,
      headers: {...headers, ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data)});
    return handle(request, store, () => new Response(null, {status: 404}));
  };
  return call;
}

async function asRoom(response) {
  const result = await response;
  const body = await result.json();
  assert.ok(result.ok, result.status + ' ' + (body.error ?? ''));
  return body.room;
}

async function duo(t) {
  const call = await fixture(t);
  const host = {name: 'Оля', claim: claim()}, guest = {name: 'Женя', claim: claim()};
  const fresh = await asRoom(call('/api/rooms', 'POST', {...host, mode: 'duo', size: 7}));
  const path = '/api/rooms/' + fresh.code;
  const join = await asRoom(call(path + '/join', 'POST', guest));
  host.id = fresh.me.id;
  guest.id = join.me.id;
  const post = (who, action, id = claim()) =>
    call(path + '/action', 'POST', {...action, requestId: id}, who.claim);
  const act = (who, action, id) => asRoom(post(who, action, id));
  const state = who => asRoom(call(path, 'GET', undefined, who.claim));
  await act(host, {type: 'start'});
  await Promise.all([host, guest].map(who => act(who, {type: 'intro'})));
  return {call, path, host, guest, post, act, state};
}

async function council(f, round) {
  await Promise.all([f.host, f.guest].map(async who => {
    await f.act(who, {type: 'note', text: 'Часы в кадре требуют сверки.', refs: ['collage'], round});
    return f.act(who, {type: 'ready', round});
  }));
  const room = await f.state(f.host);
  assert.equal(room.phase, 'council');
  return room;
}

test('запись сохраняет источник у получателя, отложенная доставка сохраняет номер раунда', async t => {
  const f=await duo(t);
  const saved=await f.act(f.host,{type:'note',round:1,text:'Не видно лица у монитора.',refs:['collage']});
  const note=saved.me.notes[0];
  await council(f,1);
  const draft=(await f.act(f.guest,{type:'propose',text:'За что Егор получил деньги?',refs:['collage']})).proposal.id;
  for(const p of [f.guest,f.host])await f.act(p,{type:'vote',draft,yes:true});
  await f.act(f.host,{type:'share',note:note.id,refs:['receipt'],round:1,to:f.guest.id});
  const guest=await f.state(f.guest);
  assert.deepEqual(guest.me.inbox[0].refs,['collage']);
  assert.equal(guest.me.inbox[0].text,note.text);
  assert.equal(guest.me.inbox[0].round,1);
  assert.ok(guest.history[0].refs.every(id=>guest.docs[id]));
  assert.deepEqual(guest.history[0].refs,['receipt']);
});

test('одновременный вход по одной ссылке и повтор отправки не занимают третьего места', async t => {
  const call = await fixture(t), code = 'K8W49P', quickly = '/api/rehearsals/' + code;
  const first = {name: 'Аня', claim: claim()}, second = {name: 'Илья', claim: claim()};
  const replies = await Promise.all([first, second].map(who => call(quickly, 'POST', who)));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 201]);
  const snapshots = await Promise.all([first, second].map(who =>
    asRoom(call('/api/rooms/' + code, 'GET', undefined, who.claim))));
  for (const room of snapshots) {
    assert.deepEqual(room.players.map(p => p.name).sort(), ['Аня', 'Илья']);
    assert.equal(room.phase, 'lobby');
    assert.equal(room.me.role, null);
    assert.equal(room.result, null);
    assert.equal(room.personal, null);
  }
  assert.notEqual(snapshots[0].me.id, snapshots[1].me.id);
  for (const [i, who] of [first, second].entries()) {
    const retry = await asRoom(call(quickly, 'POST', who));
    assert.equal(retry.me.id, snapshots[i].me.id);
    assert.equal(retry.rev, snapshots[i].rev);
  }
  assert.equal((await call(quickly, 'POST', {name: 'Лена', claim: claim()})).status, 409);
});

test('при новом телефоне роль, история и личные материалы возвращаются ровно один раз', async t => {
  const f = await duo(t);
  const old = await f.state(f.guest), peer = await f.state(f.host);
  const actions = [f.host, f.guest].map(who => ({type: 'note', refs: ['collage'],
    round: 1, text: who.name + ' проверяет рукав отдельно'}));
  const sharedId = claim();
  await Promise.all([f.act(f.host, actions[0], sharedId), f.act(f.guest, actions[1], sharedId),
    f.act(f.guest, actions[1], sharedId)]);
  const before = await f.state(f.guest);
  assert.equal(before.me.notes.filter(n => n.text === actions[1].text).length, 1);
  assert.equal(before.me.notes.some(n => n.text === actions[0].text), false);
  const newPhone = {claim: claim(), recovery: old.me.recovery};
  const [restored, duplicate] = await Promise.all([1, 2].map(() =>
    asRoom(f.call(f.path + '/restore', 'POST', newPhone))));
  assert.equal(restored.me.id, f.guest.id);
  assert.equal(restored.me.role.name, old.me.role.name);
  assert.deepEqual(restored.me.notes, before.me.notes);
  assert.equal(restored.me.recovery, duplicate.me.recovery);
  assert.notEqual(restored.me.recovery, old.me.recovery);
  assert.equal(duplicate.rev, restored.rev);
  assert.equal((await f.call(f.path, 'GET', undefined, f.guest.claim)).status, 403);
  assert.equal((await f.call(f.path + '/restore', 'POST', {...newPhone, claim: claim()})).status, 403);
  f.guest.claim = newPhone.claim;
  assert.deepEqual((await f.state(f.host)).me.role, peer.me.role);
  const confirmedRev = (await f.state(f.guest)).rev;
  const retryJoin = await asRoom(f.call(f.path + '/join', 'POST', {name: f.guest.name, claim: f.guest.claim}));
  assert.equal(retryJoin.rev, confirmedRev);
  assert.equal(retryJoin.me.id, f.guest.id);
});

test('запрос на помощь можно обновить, а опечатка и просроченный код сохраняют старую роль', async t => {
  const f = await duo(t);
  const lost = {name: f.guest.name, claim: claim()};
  const request = () => f.call(f.path + '/return', 'POST', lost);
  const guest = await f.state(f.guest);
  t.mock.timers.enable({apis: ['Date'], now: Date.now()});
  const initial = await Promise.all([request(), request()]);
  assert.ok(initial.every(r => r.ok));
  const [ticket, retry] = await Promise.all(initial.map(r => r.json()));
  assert.deepEqual(ticket, retry);
  assert.match(ticket.pairing, /^[A-F0-9]{8}$/);
  assert.deepEqual(Object.keys(ticket).sort(), ['expiresAt', 'pairing']);
  const approve = pairing => f.post(f.host, {type: 'approveReturn', player: guest.me.id, pairing});
  const mistyped = (ticket.pairing[0] === 'A' ? 'B' : 'A') + ticket.pairing.slice(1);
  assert.equal((await approve(mistyped)).status, 409);
  assert.equal((await f.state(f.guest)).me.recovery, guest.me.recovery);
  t.mock.timers.setTime(ticket.expiresAt + 1);
  assert.equal((await approve(ticket.pairing)).status, 409);
  assert.equal((await f.state(f.guest)).me.id, guest.me.id);
  const fresh = await (await request()).json();
  assert.ok(fresh.expiresAt > ticket.expiresAt);
  assert.equal((await approve(fresh.pairing)).status, 200);
  const restored = await asRoom(request());
  assert.equal(restored.me.id, guest.me.id);
  assert.equal(restored.me.role.name, guest.me.role.name);
  assert.notEqual(restored.me.recovery, guest.me.recovery);
  assert.deepEqual(await asRoom(request()), restored);
});

test('ошибка файла, повторная загрузка и личная пересылка сохраняют одно фото с верной подписью', async t => {
  const f = await duo(t), key = claim();
  const photo = (bytes, type, id = key) => f.call(f.path + '/photo?caption=' +
    encodeURIComponent('Подпись у окна'), 'POST', bytes, f.guest.claim,
    {'Content-Type': type, 'X-Action-Id': id});
  const before = await f.state(f.guest);
  assert.equal((await photo(Buffer.from('Это записка'), 'text/plain')).status, 415);
  assert.equal((await photo(Buffer.from('Это записка'), 'image/jpeg')).status, 400);
  assert.equal((await photo(Buffer.alloc(700001), 'image/jpeg', claim())).status, 413);
  assert.equal((await f.state(f.guest)).rev, before.rev);
  const uploads = await Promise.all([photo(jpeg, 'image/jpeg'), photo(jpeg, 'image/jpeg')]);
  assert.deepEqual(uploads.map(x => x.status), [200, 200]);
  const [first, second] = await Promise.all(uploads.map(x => x.json()));
  assert.equal(first.photoId, second.photoId);
  const id = first.photoId, imagePath = f.path + '/photo/' + id;
  assert.equal(first.room.docs[id].title, 'Подпись у окна');
  assert.equal(first.room.me.have.filter(v => v === id).length, 1);
  assert.equal((await f.call(imagePath, 'GET', undefined, f.host.claim)).status, 404);
  const send = {type: 'share', to: f.host.id, refs: [id], text: 'Сверишь ракурс?'};
  const sendId = claim();
  await Promise.all([f.act(f.guest, send, sendId), f.act(f.guest, send, sendId)]);
  const seen = await f.state(f.host);
  assert.equal(seen.me.inbox.filter(n => n.refs.includes(id)).length, 1);
  assert.equal(seen.board.includes(id), false);
  const image = await f.call(imagePath, 'GET', undefined, f.host.claim);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), jpeg);
});

test('возврат коллеги снимает подхваченное поручение и даёт ему продолжить этот раунд', async t => {
  const f = await duo(t), before = await f.state(f.guest);
  await f.act(f.guest, {type: 'away'});
  assert.equal((await f.state(f.host)).me.takeover.length, 1);
  assert.equal((await f.post(f.guest, {type: 'ready', round: 1})).status, 409);
  await f.act(f.guest, {type: 'back'});
  assert.equal((await f.state(f.host)).me.takeover.length, 0);
  assert.deepEqual((await f.state(f.guest)).me.role, before.me.role);
  await f.act(f.guest, {type: 'away'});
  assert.equal((await f.state(f.host)).me.takeover.length, 1);
  await f.act(f.guest, {type: 'back'});
  const done = await council(f, 1);
  assert.equal(done.voters, 2);
});

test('организатор подхватывает поручение отсутствующего; личные записи и роль остаются у владельца', async t => {
  const f = await duo(t);
  await f.act(f.guest, {type: 'note', text: 'Проверю это только для себя.', round: 1, refs: ['collage']});
  const privateState = await f.state(f.guest);
  assert.equal((await f.post(f.guest, {type: 'cover', player: f.host.id})).status, 403);
  const handed = await f.act(f.host, {type: 'cover', player: f.guest.id});
  assert.equal(handed.me.takeover.length, 1);
  assert.equal(handed.players.find(p => p.id === f.guest.id).active, false);
  assert.equal(handed.me.notes.some(n => n.text === privateState.me.notes[0].text), false);
  assert.equal(JSON.stringify(handed).includes(privateState.me.recovery), false);
  assert.equal(JSON.stringify(handed).includes(privateState.me.role.secret), false);
  await f.act(f.guest, {type: 'back'});
  const returned = await f.state(f.guest);
  assert.deepEqual(returned.me.notes, privateState.me.notes);
  assert.equal(returned.me.role.name, privateState.me.role.name);
  assert.equal((await f.state(f.host)).me.takeover.length, 0);
});

test('два докладчика, правка и запоздалый голос сохраняют подтверждённый текст и один переход', async t => {
  const f = await duo(t);
  await council(f, 1);
  const request = text => ({type: 'propose', text, refs: ['collage'], round: 1, phase: 'council', baseDraft: null});
  const [one, two] = await Promise.all([
    f.post(f.host, request('Проверьте назначение денег по расписке Егора.')),
    f.post(f.guest, request('Нужен оригинал звуковой дорожки.'))
  ]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  const author = one.ok ? f.host : f.guest, other = author === f.host ? f.guest : f.host;
  const initial = (await f.state(author)).proposal;
  await f.act(other, {type: 'vote', yes: true, draft: initial.id});
  const changedText = 'За что именно Егор получил деньги по расписке?';
  const edit = {...request(changedText), baseDraft: initial.id};
  const edited = (await f.act(author, edit)).proposal;
  assert.notEqual(initial.id, edited.id);
  assert.equal(edited.yes, 0);
  assert.equal((await f.post(other, {type: 'vote', yes: true, draft: initial.id})).status, 409);
  assert.equal((await f.post(author, edit)).status, 409);
  const ids = [claim(), claim()];
  const votes = [author, other].map((p, i) => f.act(p, {type: 'vote', yes: true, draft: edited.id}, ids[i]));
  await Promise.all(votes);
  const roundTwo = await f.state(author);
  assert.equal(roundTwo.round, 2);
  assert.equal(roundTwo.phase, 'round');
  assert.deepEqual(roundTwo.history.map(entry => entry.question), [changedText]);
  const again = await f.act(author, {type: 'vote', yes: true, draft: edited.id}, ids[0]);
  assert.equal(again.history.length, 1);
  const lateNote = await f.act(other, {type: 'note', text: 'Черновик первого раунда.', refs: ['collage'], round: 1});
  assert.equal(lateNote.me.notes[0].round, 1);
  assert.equal((await f.post(other, {type: 'ready', round: 2})).status, 400);
  await council(f, 2);
  assert.equal((await f.post(author, request(changedText))).status, 409);
  assert.equal((await f.state(author)).proposal, null);
});
