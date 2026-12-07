// Node 22+, Playwright, both Playwright browsers installed. Only opens fresh test rooms.
// node two-devices.cjs https://YOUR-DEPLOYMENT/    QA_CASE=chromium-host|webkit-host|all
const assert = require('node:assert/strict');
const {createHash, randomInt} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const waitMs = Number(process.env.QA_TIMEOUT_MS || 25000);
const codes = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const action = (scope, key, value) => scope.locator('[data-act="' + key + '"]' +
  (value === undefined ? '' : '[data-val="' + value + '"]'));
const form = (p, key) => p.locator('form[data-form="' + key + '"]');
const submit = node => node.locator('button[type="submit"]').click();
const tab = (p, name) => action(p, 'tab', name).click();
const roomPath = a => '/api/rooms/' + a.code;
const allowedSite = url => url.protocol === 'https:' ||
  (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));

function disableRtc() {
  for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
    Object.defineProperty(globalThis, key, {configurable: false, value: undefined});
  }
}

async function openBrowser(actor, playwright) {
  const ios = actor.engine === 'webkit';
  const settings = ios ? playwright.devices['iPhone 13'] : {viewport: {width: 1280, height: 800}};
  actor.context = await playwright[actor.engine].launchPersistentContext(actor.profile, {
    ...settings, locale: 'ru-RU', serviceWorkers: 'block', timeout: waitMs,
    executablePath: actor.executable || (ios ? process.env.QA_WEBKIT : process.env.QA_CHROMIUM),
    args: actor.engine === 'chromium' ? ['--disable-breakpad', '--disable-crash-reporter', '--disable-gpu'] : undefined,
  });
  await actor.context.addInitScript(disableRtc);
  actor.page = await actor.context.newPage();
  actor.page.setDefaultTimeout(waitMs);
  actor.page.on('pageerror', err => actor.errors.push(err.name + ': ' + err.message));
}

// Each wait is registered before the gesture. No request interception or fake API.
function waitResponse(p, method, endpoint, predicate = () => true) {
  return p.waitForResponse(response => {
    const url = new URL(response.url());
    const matches = typeof endpoint === 'string' ? url.pathname.endsWith(endpoint) : endpoint.test(url.pathname);
    return allowedSite(url) && matches && response.request().method() === method &&
      predicate(response);
  });
}
async function exchange(p, method, endpoint, gesture, filter) {
  const [response] = await Promise.all([waitResponse(p, method, endpoint, filter), gesture()])
    .catch(cause => { throw new Error(method + ' ' + endpoint + ': ' + cause.message, {cause}); });
  assert.ok(response.ok() && !response.fromServiceWorker(), method + ' ' + new URL(response.url()).pathname +
    ' returned ' + response.status());
  return response;
}
async function command(a, gesture) {
  const response = await exchange(a.page, 'POST', roomPath(a) + '/action', gesture);
  const data = await response.json();
  assert.equal(data.room?.me?.name, a.name);
  return data.room;
}
async function refresh(a, link) {
  const page = a.page;
  const response = await exchange(page, 'GET', roomPath(a), () => link ?
    page.goto(link, {waitUntil: 'domcontentloaded'}) : page.reload({waitUntil: 'domcontentloaded'}),
    r => !new URL(r.url()).searchParams.has('since'));
  const room = (await response.json()).room;
  assert.equal(room.code, a.code);
  assert.equal(room.me.name, a.name);
  await action(page, 'tab', 'main').waitFor();
  return room;
}
async function copiedInvitation(p) {
  // Capture the value only after the actual clipboard write succeeds. Some mobile
  // engines use the application's selected-link copy fallback instead.
  await p.evaluate(() => {
    const clipboard = navigator.clipboard;
    if (!clipboard?.writeText) return;
    const nativeWrite = clipboard.writeText.bind(clipboard);
    Object.defineProperty(clipboard, 'writeText', {configurable: true, value: async text => {
      await nativeWrite(text);
      window.__copiedRoom = text;
    }});
  });
  await action(p, 'copy').click();
  await p.locator('#toast').filter({hasText: /Ссылка скопирована|Ссылка выделена/}).waitFor();
  const [value, selected] = await p.evaluate(() => {
    if (window.__copiedRoom) return [window.__copiedRoom, false];
    const input = document.activeElement;
    if (!input?.matches('input[data-link]')) return ['', false];
    return [input.value.slice(input.selectionStart, input.selectionEnd), true];
  });
  assert.equal(value, await p.locator('input[data-link]').inputValue());
  if (selected) await p.keyboard.press('ControlOrMeta+c');
  const link = new URL(value);
  assert.ok(allowedSite(link), 'Ссылка должна вести на общедоступный HTTPS или тестовый localhost');
  assert.ok(link.searchParams.has('room') && !link.searchParams.has('duo'));
  return link;
}

async function sameInvitation(h, g, startUrl, playwright) {
  const url = new URL(startUrl);
  const code = Array.from({length: 6}, () => codes[randomInt(codes.length)]).join('');
  url.searchParams.set('duo', code);
  const endpoint = '/api/rehearsals/' + code;
  for (const actor of [h, g]) {
    await actor.page.goto(url.href, {waitUntil: 'domcontentloaded'});
    const entry = form(actor.page, 'quick');
    await entry.locator('[name="name"]').fill(actor.name);
    const result = await exchange(actor.page, 'POST', endpoint, () => submit(entry));
    const {room} = await result.json();
    assert.equal(room.code, code);
    if (actor === h) {
      await actor.page.getByRole('heading', {name: 'Участники игры'}).waitFor();
      await h.context.close();
      h.context = null;
    } else {
      assert.deepEqual(room.players.map(p => p.name).sort(), [h.name, g.name].sort());
    }
  }
  await openBrowser(h, playwright);
  await h.page.goto(url.href, {waitUntil: 'domcontentloaded'});
  await h.page.getByText('В комнате 2 из 2', {exact: true}).waitFor();
  assert.ok(await action(h.page, 'start').isEnabled());
  console.log('Два браузера открыли одну ссылку; второй вошёл при закрытом браузере первого.');
}

async function admission(h, g, startUrl, quick) {
  const p = h.page, url = new URL(startUrl);
  if (quick) url.searchParams.set('duo', Array.from({length: 6}, () => codes[randomInt(codes.length)]).join(''));
  await p.goto(url.href, {waitUntil: 'domcontentloaded'});
  const type = quick ? 'quick' : 'create';
  if (!quick) await action(p, 'create').click();
  const entry = form(p, type);
  await entry.locator('[name="name"]').fill(h.name);
  if (!quick) {
    await entry.locator('[name="mode"]').selectOption('duo');
    await entry.locator('[name="size"]').selectOption('7');
  }
  const address = quick ? '/api/rehearsals/' + url.searchParams.get('duo') : '/api/rooms';
  const created = (await (await exchange(p, 'POST', address, () => submit(entry))).json()).room;
  assert.equal(created.me.name, h.name);
  assert.match(created.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  h.code = g.code = created.code;
  await p.getByRole('heading', {name: 'Участники игры', exact: true}).waitFor();
  assert.ok(await action(p, 'start').isDisabled());
  const invite = await copiedInvitation(p);
  assert.equal(invite.searchParams.get('room'), h.code);
  await g.page.goto(invite.href, {waitUntil: 'domcontentloaded'});
  const join = form(g.page, 'join');
  assert.equal(await join.locator('[name="code"]').inputValue(), h.code);
  await join.locator('[name="name"]').fill(g.name);
  const joined = (await (await exchange(g.page, 'POST', roomPath(g) + '/join', () => submit(join))).json()).room;
  assert.deepEqual(joined.players.map(player => player.name).sort(), [h.name, g.name].sort());
  await Promise.all([h, g].map(async actor => {
    const poll = await waitResponse(actor.page, 'GET', roomPath(actor),
      response => new URL(response.url()).searchParams.has('since') && response.status() === 204);
    assert.ok(!poll.fromServiceWorker());
    await actor.page.getByText('В комнате 2 из 2', {exact: true}).waitFor();
  }));
  for (const a of [h, g]) {
    const blocked = await a.page.evaluate(() => !window.RTCPeerConnection && !window.webkitRTCPeerConnection);
    assert.ok(blocked, 'WebRTC must be unavailable during this test');
  }
  await command(h, () => action(p, 'start').click());
  // Do not race two updates in the same room while the stage is changing.
  for (const a of [h, g]) {
    await action(a.page, 'intro').waitFor();
    const room = await command(a, () => action(a.page, 'intro').click());
    a.id = room.me.id; a.role = room.me.role.name;
    a.goal = room.me.role.goal; a.secret = room.me.role.secret; a.recovery = room.me.recovery;
    a.ref = room.me.task.grant[0] || 'collage';
    assert.equal(room.cooperative, true);
    const partner = a === h ? g : h;
    assert.equal(room.me.task.partner.name, partner.name);
    await a.page.locator('.partner').filter({hasText: partner.name}).waitFor();
  }
  assert.notEqual(h.role, g.role);
  assert.notEqual(h.id, g.id);
  return invite.href;
}
async function recordNote(a, text, ref=a.ref) {
  const p=a.page;
  await tab(p,'board');
  await action(p,'doc',ref).filter({visible:true}).first().click();
  const fold=p.locator('details[data-fold="note-source"]');
  if(!(await fold.evaluate(el=>el.open)))await fold.locator('summary').click();
  const note = form(p, 'source-note');
  await note.locator('[name="text"]').fill(text);
  const room = await command(a, () => submit(note));
  assert.ok(room.me.notes.some(n => n.round === room.round && n.text === text));
  return room;
}
async function uploadPhoto(a, seed) {
  const p = a.page;
  const source = await p.evaluate(seed => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 120;
    const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(160, 120);
    for (let i = 0; i < pixels.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, seed);
  await tab(p, 'board');
  await action(p, 'upload').click();
  const upload = form(p, 'upload'), label = 'Сверка ' + a.name + ' ' + a.code;
  await upload.locator('input[type="file"]').setInputFiles({
    name: seed + '.png', mimeType: 'image/png', buffer: Buffer.from(source, 'base64')});
  await upload.locator('[name="caption"]').fill(label);
  const [bytesResponse, saved] = await Promise.all([
    waitResponse(p, 'GET', /\/api\/rooms\/[A-Z2-9]{6}\/photo\/p[a-f0-9]{24}$/),
    exchange(p, 'POST', roomPath(a) + '/photo', () => submit(upload))]);
  const {photoId, room} = await saved.json();
  assert.equal(room.docs[photoId].title, label);
  assert.ok(new URL(bytesResponse.url()).pathname.endsWith('/' + photoId));
  return {id: photoId, hash: await checkImage(p, bytesResponse)};
}
async function checkImage(p, response) {
  assert.ok(response.ok() && !response.fromServiceWorker());
  assert.match(response.headers()['content-type'], /^image\/jpeg/i);
  await p.waitForFunction(() => {
    const img = document.querySelector('#uploaded-image');
    return img?.complete && img.naturalWidth === 160 && img.naturalHeight === 120;
  });
  const image = await p.locator('#uploaded-image').evaluate(async img => {
    const file = await (await fetch(img.currentSrc)).arrayBuffer();
    const bytes = new Uint8Array(file);
    const checksum = new Uint8Array(await crypto.subtle.digest('SHA-256', file));
    return {length: bytes.length, magic: Array.from(bytes.slice(0, 3)),
      hash: Array.from(checksum, n => n.toString(16).padStart(2, '0')).join('')};
  });
  assert.ok(image.length > 3, 'Пустая фотография');
  assert.deepEqual(image.magic, [255, 216, 255]);
  return image.hash;
}
async function openPhoto(a, photo) {
  await tab(a.page, 'board');
  const response = await exchange(a.page, 'GET', roomPath(a) + '/photo/' + photo.id,
    () => action(a.page.locator('.archive-catalog > .sources'), 'doc', photo.id).click());
  assert.equal(await checkImage(a.page, response), photo.hash);
}
async function share(a, peer, photo) {
  const p = a.page;
  await tab(p, 'board');
  if (photo) {
    await action(p.locator('.archive-catalog > .sources'), 'doc', a.photo.id).click();
    await action(p, 'share').click();
  } else {
    const ownNotes = p.locator('details').filter({has: p.locator('summary').filter({hasText: 'Мои записи'})});
    await ownNotes.locator('summary').click();
    await action(ownNotes.locator('.record').filter({hasText: a.shareText}), 'note-share').click();
  }
  const send = form(p, 'share');
  await send.locator('[name="to"]').selectOption(peer.id);
  if (!photo) {
    await send.getByText(a.refTitle, {exact: true}).waitFor();
    assert.equal(await send.locator('[name="ref"]').count(), 0, 'У сохранённой записи остаётся исходная улика');
    assert.equal((await send.locator('.quote').innerText()).trim(), a.shareText);
  }
  const state = await command(a, () => submit(send));
  assert.ok(!state.board.includes(a.photo.id));
  await p.getByText('Доставлено · ' + peer.name, {exact: true}).waitFor();
}
function privacy(room, self, other, shared) {
  assert.equal(room.me.id, self.id);
  assert.equal(room.me.role.name, self.role);
  const snapshot = JSON.stringify(room);
  for (const hidden of [other.secret, other.goal, other.recovery, other.privateText]) {
    assert.ok(hidden && !snapshot.includes(hidden), 'В ответе сервера оказались чужие личные данные');
  }
  assert.ok(room.me.notes.some(n => n.text === self.privateText));
  const peer = room.players.find(player => player.id === other.id);
  for (const key of ['token', 'restore', 'recovery', 'notes', 'have', 'inbox']) assert.ok(!(key in peer));
  assert.ok(!('secret' in peer.role) && !('goal' in peer.role));
  assert.equal(Boolean(room.docs[other.photo.id]), shared);
  assert.equal(room.me.inbox.some(n => n.from === other.id && n.text === other.shareText &&
    n.refs.includes(other.ref)), shared);
  assert.equal(room.me.inbox.some(n => n.from === other.id && n.refs.includes(other.photo.id)), shared);
  assert.ok(!room.board.includes(other.photo.id));
}
async function ready(a) {
  const field=a.page.locator('form[data-form="print"], form[data-form="inspection"]');
  const choice=field.locator('select');
  if(await choice.count())await choice.selectOption(await choice.locator('option[value="unknown"]').count()?'unknown':'both');
  await field.locator('textarea').fill('Нужен ещё один источник для сверки. Отправляю свой материал на совет.');
  await command(a,()=>submit(field));
  assert.ok(await a.page.locator('[data-partner]').inputValue(), 'Зафиксирован реальный партнёр по текущей сверке');
  return command(a, () => action(a.page, 'ready').click());
}
async function finishRound(actors, texts) {
  for (const [i, a] of actors.entries()) {
    await tab(a.page, 'main');
    await recordNote(a, texts[i]);
    await ready(a);
  }
  await Promise.all(actors.map(a => form(a.page, 'propose').waitFor()));
}
async function approve(actors, fields, refs) {
  const first = actors[0], proposal = form(first.page, 'propose');
  for (const [name, value] of Object.entries(fields)) await proposal.locator('[name="' + name + '"]').fill(value);
  for (const ref of refs) await proposal.locator('[name="refs"][value="' + ref + '"]').check();
  await command(first, () => submit(proposal));
  for (const a of actors) await command(a, () => action(a.page, 'yes').click());
}
async function listen(a, doc, file, seconds, phrase) {
  const p = a.page;
  await tab(p, 'board');
  const voices = p.locator('details[data-fold="voices"]');
  if (!(await voices.evaluate(el => el.open))) await voices.locator('summary').click();
  await action(voices, 'doc', doc).click();
  const key=doc==='veraTape'?'voice-12':'voice-14';
  const audio = p.locator('#app audio[data-media="'+key+'"][src^="blob:"]');
  const media = await audio.evaluate(async el => {
    const response = await fetch(el.src, {cache: 'no-store'});
    const bytes = await response.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return {status: response.status, url: response.url,
      hash: Array.from(hash, n => n.toString(16).padStart(2, '0')).join('')};
  });
  assert.equal(media.status, 200);
  assert.ok(media.url.startsWith('blob:'));
  const master = await fs.readFile(path.join(__dirname, '..', 'public', 'assets', file));
  assert.equal(media.hash, createHash('sha256').update(master).digest('hex'));
  assert.ok((await p.locator('#app').textContent()).includes(phrase));
  const needsTap = await audio.evaluate(async el => {
    el.muted = true;
    try { await el.play(); return false; } catch (error) {
      if (error.name !== 'NotAllowedError') throw error;
      el.addEventListener('click', event => {
        event.preventDefault();
        el.play().catch(cause => { el.dataset.playError = cause.name; });
      }, {once: true, capture: true});
      return true;
    }
  });
  if (needsTap) await audio.click({position: {x: 4, y: 3}});
  await p.waitForFunction(key => {
    const sound = document.querySelector('#app audio[data-media="' + key + '"]');
    if (sound?.dataset.playError) throw Error(sound.dataset.playError);
    return sound && !sound.paused && sound.currentTime > 0.12;
  }, key);
  assert.ok(Math.abs((await audio.evaluate(el => el.duration)) - seconds) < 0.15);
  await tab(p, 'main');
}
const verdicts = [{
  who: 'Мы обвиняем Ингу Ракитину.',
  lie: 'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов.',
  why: 'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список.',
  proof: 'Лист съёмки указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев.'
}, {
  who: 'Мы обвиняем Егора.', lie: 'В пересылке его имя стояло под снимком.',
  why: 'Он был зол из-за пропуска имени матери.', proof: 'Мы доверились подписи под двумя кадрами.'
}];

async function runCase(engine, root, site, playwright) {
  const solve = engine === 'chromium', guestEngine = process.env.QA_GUEST_ENGINE || (solve ? 'webkit' : 'chromium');
  const actors = [engine, guestEngine].map((e, i) => ({engine: e, errors: [],
    executable: i === 1 ? process.env.QA_GUEST_EXECUTABLE : undefined,
    name: i === 0 ? 'Руслан QA' : 'Лена QA', profile: path.join(root, engine + '-' + i)}));
  const [h, g] = actors;
  let step = 'вход';
  try {
    const launches = await Promise.allSettled(actors.map(a => openBrowser(a, playwright)));
    const failed = launches.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    if (solve) await sameInvitation(h, g, site, playwright);
    const invite = await admission(h, g, site, !solve);
    step = 'личные и отправленные материалы';
    for (const [i, a] of actors.entries()) {
      a.privateText = 'Личная версия ' + a.name + ' ' + a.code;
      a.shareText = 'Проверь этот источник, ' + a.name + ' ' + a.code;
      await recordNote(a, a.privateText);
      const saved = await recordNote(a, a.shareText);
      assert.deepEqual(saved.me.notes.find(n => n.text === a.shareText).refs, [a.ref]);
      a.refTitle = saved.docs[a.ref].title;
      a.photo = await uploadPhoto(a, i + 71);
    }
    assert.notEqual(h.photo.hash, g.photo.hash);
    for (const [a, peer] of [[h, g], [g, h]]) privacy(await refresh(a), a, peer, false);
    for (const [a, peer] of [[h, g], [g, h]]) {
      await refresh(a);
      await share(a, peer, false);
      await share(a, peer, true);
    }
    for (const [a, peer] of [[h, g], [g, h]]) {
      privacy(await refresh(a), a, peer, true);
      await tab(a.page, 'board');
      const dossier = await a.page.locator('#app').textContent();
      assert.ok(dossier.includes(peer.shareText) && !dossier.includes(peer.privateText));
      const search = form(a.page, 'search');
      await search.locator('[name="q"]').fill(peer.shareText);
      await submit(search);
      await a.page.locator('.archive-catalog .record').getByText(peer.shareText, {exact: true}).first().waitFor();
      await action(a.page, 'search-clear').click();
      await tab(a.page, 'main');
    }

    step = 'комната без первого браузера';
    assert.equal((await ready(h)).phase, 'round');
    await h.context.close(); h.context = null;
    await openPhoto(g, h.photo);
    await tab(g.page, 'main');
    await recordNote(g, 'Организатор вышел. Продолжаю сверку по полученному снимку.');
    const council = await ready(g);
    assert.equal(council.phase, 'council');
    assert.ok(council.players.filter(p => !p.bot).every(p => p.ready));
    await openBrowser(h, playwright);
    const resumed = await refresh(h, invite);
    assert.equal(resumed.phase, 'council');
    assert.ok(resumed.me.ready);
    privacy(resumed, h, g, true);
    await openPhoto(h, g.photo);
    await openPhoto(h, h.photo);
    await tab(h.page, 'main');
    await Promise.all(actors.map(a => form(a.page, 'propose').waitFor()));
    console.log(engine + '-host: оба игрока готовы; при закрытом организаторе гость сохранил ход. Обе фотографии доставлены.');

    step = 'советы и архив';
    await approve(actors, {text: solve ? 'Кто звучит на этой фонограмме?' : 'За что Егор получил деньги?'}, ['collage']);
    await Promise.all(actors.map(a => form(a.page,'inspection').waitFor()));
    await g.page.locator('details[data-fold="inspection-role"] summary').click();
    await action(g.page, 'ask').click();
    const request = form(g.page, 'ask');
    await request.locator('[name="text"]').fill('За что Егор получил деньги по расписке?');
    await command(g, () => submit(request));
    await g.page.getByRole('heading', {name: 'Ответ архива', exact: true}).waitFor();
    await g.page.getByText('Копия этого ответа есть во входящих вашего досье.', {exact: true}).waitFor();
    await listen(g, 'veraTape', 'vera.wav', 5.0, 'Список тогда утвердила я');
    await finishRound(actors, ['Проверим, кто был виден у стола.', 'Есть разница между голосом и присутствием в кадре.']);
    await approve(actors, {text: solve ? 'Пришлите непрерывный общий план.' : 'Кто был за столом на полосах портретной камеры?'}, ['collage']);
    await Promise.all(actors.map(a => form(a.page,'inspection').waitFor()));
    await listen(h, 'levTape', 'lev.wav', 5.9, 'Я смонтировал титры');
    await finishRound(actors, ['Сравним две полосы с полным листом съёмки.', 'Отметка времени встречается в обоих дублях.']);

    step = 'вердикт';
    await command(h,()=>action(h.page,'requestOriginals').click());
    const fields = verdicts[solve ? 0 : 1];
    await approve(actors, fields, solve ? ['sheet', 'wide', 'portraits', 'fund', 'statement'] : ['collage']);
    for (const a of actors) {
      await a.page.getByRole('heading', {name: solve ? 'Дело раскрыто' : 'Ошибочное обвинение', exact: true}).waitFor();
      await a.page.getByRole('heading', {name: solve ? '10 из 10' : '0 из 10', exact: true}).waitFor();
      await a.page.getByText('Что подала команда', {exact: true}).click();
      assert.ok((await a.page.locator('#app').innerText()).includes(fields.proof));
      const personal = a.page.locator('.panel').filter({has: a.page.getByRole('heading', {name: 'Личные задачи'})});
      for (const player of actors) {
        const row = personal.locator('article').filter({has: a.page.getByRole('heading', {
          name: player.name + ' · ' + player.role, exact: true})});
        assert.ok((await row.innerText()).includes(player.goal));
      }
      const other = actors.find(player => player !== a);
      assert.ok(!(await a.page.locator('#app').textContent()).includes(other.privateText));
      assert.deepEqual(a.errors, []);
    }
    console.log(engine + '-host / ' + guestEngine + '-guest: записи воспроизведены в обоих браузерах, итог у каждого ' + (solve ? '10/10.' : '0/10.'));
  } catch (error) {
    const screens = await Promise.all(actors.map(a => a.page && !a.page.isClosed() ?
      a.page.locator('h1, [role=alert], #toast').allTextContents().catch(() => []) : []));
    console.error(engine + '-host:', step, error.message, 'Экраны:', JSON.stringify(screens));
    throw error;
  } finally { await Promise.all(actors.filter(a => a.context).map(a => a.context.close())); }
}

(async () => {
  const raw = process.argv[2] || process.env.QUEST_URL;
  assert.ok(raw, 'Supply a deployment URL or set QUEST_URL');
  const site = new URL(raw);
  assert.ok(allowedSite(site), 'Use a real HTTPS URL or a loopback test server');
  site.searchParams.delete('duo'); site.searchParams.delete('room'); site.hash = '';
  const mode = process.env.QA_CASE || 'all';
  assert.ok(['all', 'chromium-host', 'webkit-host'].includes(mode));
  const playwright = require(process.env.QA_PLAYWRIGHT || 'playwright');
  const temp = await fs.realpath(os.tmpdir()), root = await fs.mkdtemp(path.join(temp, 'quest-https-qa-'));
  try {
    for (const engine of ['chromium', 'webkit']) {
      if (mode === 'all' || mode === engine + '-host') await runCase(engine, root, site.href, playwright);
    }
  } finally {
    const resolved = await fs.realpath(root);
    assert.ok(path.dirname(resolved) === temp && path.basename(resolved).startsWith('quest-https-qa-'));
    await fs.rm(resolved, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}).catch(error => {
      if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error;
      console.warn('Остались временные файлы закрытого тестового профиля.');
    });
  }
})().catch(err => { console.error(err.stack || err.message); process.exitCode = 1; });
