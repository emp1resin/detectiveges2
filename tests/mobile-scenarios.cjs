// One fresh room, two mobile players and clean replacement profiles for both ways to recover a role.
// Run with QUEST_URL and Playwright installed. No previously created room is accepted.
const assert = require('node:assert/strict');
const {createHash, randomInt} = require('node:crypto');
const playwright = require(process.env.QA_PLAYWRIGHT || 'playwright');
const timeout = 22000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const button = (p, key, value) => p.locator('[data-act="' + key + '"]' +
  (value ? '[data-val="' + value + '"]' : ''));
const form = (p, key) => p.locator('form[data-form="' + key + '"]');
const submit = node => node.locator('button[type="submit"]').click();
const tab = (p, name) => button(p, 'tab', name).click();

async function mobile(browser) {
  const context = await browser.newContext({viewport: {width: 390, height: 844},
    deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'ru-RU'});
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  return page;
}
async function send(p, endpoint, gesture) {
  const [response] = await Promise.all([p.waitForResponse(r =>
    r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(endpoint),
  {timeout}), gesture()]);
  const result = await response.json();
  assert.ok(response.ok(), endpoint + ' ' + response.status() + ' ' + (result.error || ''));
  return result;
}
async function privateNotebook(p) {
  const notebook=form(p,'note');
  if(await notebook.isVisible())return notebook;
  await tab(p,'board');
  await p.getByRole('button',{name:/^Пересылка перед выпуском/}).first().click();
  const fold=p.locator('details[data-fold="note-source"]');
  if(!await fold.evaluate(el=>el.open))await fold.locator('summary').click();
  return form(p,'source-note');
}
async function note(p, text) {
  const f = await privateNotebook(p);
  await f.locator('[name="text"]').fill(text);
  const result = await send(p, '/action', () => submit(f));
  assert.ok(result.room.me.notes.some(n => n.text === text));
  return result.room;
}
async function ready(p) {
  if(!await button(p,'ready').isVisible()){
    const field=p.locator('form[data-form="print"], form[data-form="inspection"]').first();
    const pick=field.locator('select[name="choice"]');
    if(await pick.count())await pick.selectOption(await pick.locator('option[value="unknown"]').count()?'unknown':'both');
    await field.locator('[name="text"]').fill('По моему материалу назвать человека пока нельзя. Передаю источник команде.');
    await send(p,'/action',()=>submit(field));
  }
  return (await send(p, '/action', () => button(p, 'ready').click())).room;
}
async function draft(p, fields) {
  const f = form(p, 'propose');
  for (const [k, v] of Object.entries(fields)) await f.locator('[name="' + k + '"]').fill(v);
  await f.locator('[name="refs"][value="collage"]').check();
  const result = await send(p, '/action', () => submit(f));
  assert.ok(result.room.proposal, 'Формулировка должна появиться у второго игрока');
  return result.room.proposal.id;
}
async function agree(p, id) {
  return (await send(p, '/action', () => button(p, 'yes', id).click())).room;
}
async function ownRecovery(p, expected) {
  await tab(p, 'role');
  const details = p.locator('details').filter({has: p.locator('summary').filter({hasText: /код.+(?:восстановлен|смены устройства)/i})});
  await details.locator('summary').click();
  const code = (await details.innerText()).match(/\b[A-F0-9]{12}\b/)?.[0];
  assert.ok(code && code === expected, 'Игрок может прочитать свой код в профиле');
  return code;
}

async function durablePhoto(form) {
  const status = form.locator('[data-photo-draft]');
  try {
    await status.filter({hasText: /Черновик сохранён|До (?:ответа|отправки) оставьте/}).waitFor();
  } catch (error) {
    const message = (await status.allTextContents())[0] || 'форма с фотографией отсутствует';
    throw new Error('Состояние черновика — ' + message, {cause: error});
  }
  const message = await status.innerText();
  assert.match(message, /Черновик сохранён/, 'На экране после выбора файла: ' + message);
}

async function savedJpeg(page) {
  const data = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('perekat-photo-drafts');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('photos', 'readonly');
      const rows = tx.objectStore('photos').getAll();
      tx.oncomplete = () => {
        db.close();
        const jpeg = rows.result.length === 1 && rows.result[0].jpeg;
        if (!(jpeg instanceof ArrayBuffer)) return reject(Error('В свежем профиле нет одного черновика JPEG в виде байтов.'));
        resolve(Array.from(new Uint8Array(jpeg)));
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  assert.ok(data.length > 2 && data[0] === 255 && data[1] === 216, 'Локальная копия содержит JPEG');
  return Buffer.from(data);
}

async function run() {
  const home = new URL(process.argv[2] || process.env.QUEST_URL);
  assert.ok(home.protocol === 'https:' || (home.protocol === 'http:' && home.hostname === '127.0.0.1'));
  assert.ok(!home.search && !home.hash, 'Укажите главную страницу без кода существующей комнаты');
  const code = Array.from({length: 6}, () => alphabet[randomInt(alphabet.length)]).join('');
  const quick = new URL(home), invite = new URL(home);
  quick.searchParams.set('duo', code); invite.searchParams.set('room', code);
  const matrix = process.env.QA_CASE || 'chromium-host';
  assert.ok(['chromium-host', 'webkit-host'].includes(matrix), 'QA_CASE принимает chromium-host или webkit-host');
  const hostEngine = matrix === 'webkit-host' ? 'webkit' : 'chromium';
  const guestEngine = process.env.QA_GUEST_ENGINE || (hostEngine === 'chromium' ? 'webkit' : 'chromium');
  const hostBrowser = await playwright[hostEngine].launch({
    executablePath: hostEngine === 'chromium' ? process.env.QA_CHROMIUM : undefined
  });
  let guestBrowser, step = 'вход';
  try {
    guestBrowser = await playwright[guestEngine].launch({
      executablePath: process.env.QA_GUEST_EXECUTABLE || (guestEngine === 'chromium' ? process.env.QA_CHROMIUM : undefined)
    });
    const h = await mobile(hostBrowser), originalGuest = await mobile(guestBrowser);
    if (process.env.GITHUB_RUN_ID) {
      // Check a separate handoff link in both browsers without claiming either seat.
      const digest = createHash('sha256').update('two-phones/' + process.env.GITHUB_RUN_ID + '/' + (process.env.GITHUB_RUN_ATTEMPT || '1')).digest();
      const handoff = new URL(home);
      const handoffCode = Array.from(digest.subarray(0, 6), n => alphabet[n % alphabet.length]).join('');
      handoff.searchParams.set('duo', handoffCode);
      if (process.env.QUEST_SERVICE) {
        const unclaimed = await h.request.get(new URL('/api/rooms/' + handoffCode, process.env.QUEST_SERVICE).href);
        assert.equal(unclaimed.status(), 404, 'Ссылка должна вести в новую комнату');
      }
      for (const device of [h, originalGuest]) {
        const response = await device.goto(handoff.href);
        assert.ok(response && response.ok());
        await form(device, 'quick').locator('[name="name"]').waitFor();
        const skipTarget=new URL(await device.locator('a.skip').evaluate(link=>link.href));
        assert.equal(skipTarget.searchParams.get('duo'),handoffCode);
        assert.equal(skipTarget.pathname,handoff.pathname);
      }
      console.log('Ссылка для двух телефонов открывает форму имени. Оба места оставлены свободными.');
    }
    for (const [p, name] of [[h, 'Ада'], [originalGuest, 'Илья']]) {
      await p.goto(quick.href);
      const admission = form(p, 'quick');
      await admission.locator('[name="name"]').fill(name);
      await send(p, '/api/rehearsals/' + code, () => submit(admission));
    }
    await h.getByText('В комнате 2 из 2', {exact: true}).waitFor();
    let failNarrator=true;
    await h.route('**/media/voice-01', async route=>{
      if(failNarrator)await route.fulfill({status:503,body:'Повторите загрузку'});
      else await route.fallback();
    });
    await send(h, '/action', () => button(h, 'start').click());
    step = 'воспроизведение вступления на телефоне ведущего';
    const retryNarrator=h.getByRole('button',{name:'Попробовать ещё раз',exact:true});
    await retryNarrator.waitFor();
    assert.equal(await h.locator('audio[data-media="voice-01"]').isVisible(),false);
    failNarrator=false;
    await retryNarrator.click();
    await h.locator('audio[data-media="voice-01"]').waitFor({state:'visible'});
    const recordings = h.locator('audio[controls]');
    await recordings.nth(1).waitFor();
    assert.equal(await recordings.count(), 2, 'Во вводной доступны рассказчик и Егор');
    assert.notEqual(await recordings.nth(0).getAttribute('aria-label'), await recordings.nth(1).getAttribute('aria-label'));
    // Both mobile layouts expose the native play button at the left of the audio controls.
    for (const track of [0, 1]) {
      const box = await recordings.nth(track).boundingBox();
      assert.ok(box && box.width > 90 && box.height > 15);
      await recordings.nth(track).click({position:{x:22, y:Math.floor(box.height / 2)}});
      await h.waitForFunction(i => {
        const players = document.querySelectorAll('audio[controls]');
        return players[i].currentTime > 0.1 && !players[i].paused && players[1-i].paused;
      }, track, {timeout:8000});
    }
    await recordings.nth(1).evaluate(player => player.pause());
    console.log('Штатные кнопки запускают обе вступительные записи. Когда говорит Егор, рассказчик замолкает.');
    step = 'раздача ролей';
    const roles = [];
    for (const p of [h, originalGuest]) {
      const {room} = await send(p, '/action', () => button(p, 'intro').click());
      roles.push(room.me.role.name);
    }
    assert.notEqual(roles[0], roles[1]);
    for (const [page, partner] of [[h, 'Илья'], [originalGuest, 'Ада']]) {
      await page.locator('.partner').filter({hasText: partner}).waitFor();
    }
    console.log('У игроков разные роли. На телефоне каждого видно имя коллеги для первой сверки.');

    step = 'восстановление на чистом телефоне';
    const privateText = 'Две фотографии могли прийти из разных дублей.';
    const original = await note(originalGuest, privateText);
    const recovery = await ownRecovery(originalGuest, original.me.recovery);
    let replacement = await mobile(guestBrowser);
    await replacement.goto(invite.href);
    await button(replacement, 'restore').click();
    const recoveryForm = form(replacement, 'restore');
    await recoveryForm.locator('[name="recovery"]').fill(recovery);
    const {room: restored} = await send(replacement, '/restore', () => submit(recoveryForm));
    assert.equal(restored.me.id, original.me.id);
    assert.equal(restored.me.role.name, original.me.role.name);
    assert.ok(restored.me.notes.some(n => n.text === privateText));
    assert.notEqual(restored.me.recovery, recovery);
    await form(originalGuest,'join').getByLabel(/имя/i).waitFor();
    await originalGuest.context().close();
    await tab(replacement, 'board');
    const notes = replacement.locator('details').filter({has: replacement.locator('summary').filter({hasText: /Мои записи|Личные записи/i})});
    if (!(await notes.evaluate(el => el.open))) await notes.locator('summary').click();
    await notes.getByText(privateText, {exact: true}).waitFor();
    await tab(replacement, 'main');
    console.log('На новом телефоне отображается прежнее досье. Старый телефон вернулся к экрану входа.');

    step = 'возврат с помощью организатора';
    const paired = await mobile(guestBrowser);
    await paired.goto(invite.href);
    await button(paired, 'restore').click();
    await button(paired, 'return').click();
    const request = form(paired, 'return');
    await request.locator('[name="name"]').fill('Илья');
    const ticket = await send(paired, '/return', () => submit(request));
    assert.ok(!ticket.room && /^[A-F0-9]{8}$/.test(ticket.pairing));
    const codeOnGuestScreen = (await request.locator('.roomcode').innerText()).trim();
    assert.ok(codeOnGuestScreen === ticket.pairing, 'Код приглашения к возврату показан владельцу');
    await tab(h, 'role');
    const help = h.locator('details[data-fold="return"]');
    await help.locator('summary').click();
    const approval = form(h, 'approve-return');
    await approval.locator('[name="player"]').selectOption(original.me.id);
    await approval.locator('[name="pairing"]').fill(codeOnGuestScreen);
    const {room: hostView} = await send(h, '/action', () => submit(approval));
    assert.ok(!JSON.stringify(hostView).includes(privateText));
    const {room: reunited} = await send(paired, '/return', () => submit(request));
    assert.equal(reunited.me.id, original.me.id);
    assert.ok(reunited.me.notes.some(n => n.text === privateText));
    await form(replacement,'join').getByLabel(/имя/i).waitFor();
    await replacement.context().close();
    replacement = paired;
    await tab(h, 'main');
    console.log('Организатор вернул роль по коду с нового телефона. Личная запись осталась у игрока.');

    step = 'заметка при обрыве связи';
    const interrupted = 'После восстановления связи сверю вторую полосу.';
    const writePath = '**/api/rooms/' + code + '/action';
    let queuedId;
    const disconnect = route => {
      const body = route.request().postDataJSON();
      if (body?.type === 'note' && body.text === interrupted) {
        queuedId = body.requestId;
        return route.abort('internetdisconnected');
      }
      return route.fallback();
    };
    await replacement.route(writePath, disconnect);
    const offlineForm = await privateNotebook(replacement);
    await offlineForm.locator('[name="text"]').fill(interrupted);
    await submit(offlineForm);
    await replacement.getByText(/Запись пока на этом устройстве/).first().waitFor();
    assert.ok(queuedId);
    const acknowledged = replacement.waitForResponse(r => r.request().method() === 'POST' &&
      new URL(r.url()).pathname.endsWith('/action') && r.request().postDataJSON()?.requestId === queuedId);
    await replacement.unroute(writePath, disconnect);
    const receipt = await acknowledged;
    assert.equal(receipt.status(), 200);
    assert.equal((await receipt.json()).room.me.notes.filter(n => n.text === interrupted).length, 1);
    console.log('При потере связи игрок увидел локальный статус. После подключения отправилась одна запись.');

    step = 'сохранение JPEG на устройстве сразу после выбора файла';
    await tab(replacement, 'board');
    await button(replacement, 'upload').click();
    const upload = form(replacement, 'upload');
    const photo = await replacement.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 3; c.height = 3;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#527446'; ctx.fillRect(0, 0, 3, 3);
      return c.toDataURL('image/png').split(',')[1];
    });
    const file = {name: 'frame.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64')};
    await upload.locator('input[type="file"]').setInputFiles(file);
    await durablePhoto(upload);
    const firstBytes = await savedJpeg(replacement);
    await upload.locator('[name="caption"]').fill('Метка возле стола');
    await replacement.locator('h1').click();
    step = 'снимок и подпись после хода другого игрока';
    const otherUpdated = replacement.waitForResponse(r => r.request().method() === 'GET' &&
      new URL(r.url()).searchParams.has('since') && r.status() === 200, {timeout});
    await note(h, 'Два одинаковых показания счётчика стоит сверить.');
    await otherUpdated;
    await replacement.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await upload.locator('[data-photo-draft]').filter({hasText: /frame\.png/}).waitFor();
    assert.equal(await upload.locator('[name="caption"]').inputValue(), 'Метка возле стола');
    const photoPath = url => url.pathname.endsWith('/api/rooms/' + code + '/photo');
    step = 'обрыв передачи JPEG';
    let firstUploadId;
    const interruptPhoto = route => {
      firstUploadId = route.request().headers()['x-action-id'];
      return route.abort('internetdisconnected');
    };
    await replacement.route(photoPath, interruptPhoto);
    await submit(upload);
    await upload.getByText(/Снимок остался на устройстве/).waitFor();
    assert.ok(firstUploadId);
    await replacement.unroute(photoPath, interruptPhoto);
    step = 'загрузка сохранённого черновика после перезапуска';
    await replacement.reload({waitUntil:'domcontentloaded'});
    await durablePhoto(upload);
    assert.equal(await upload.locator('[name="caption"]').inputValue(), 'Метка возле стола');
    assert.ok(await upload.locator('[name="caption"]').evaluate(input => input.readOnly));
    step = 'повторная отправка того же JPEG';
    const [sentPhoto, photoFromRoom, uploaded] = await Promise.all([
      replacement.waitForRequest(r => r.method() === 'POST' && photoPath(new URL(r.url()))),
      replacement.waitForResponse(r => r.request().method() === 'GET' && /\/photo\/p[a-f0-9]{24}$/.test(new URL(r.url()).pathname)),
      send(replacement, '/photo', () => submit(upload))
    ]);
    assert.equal(sentPhoto.headers()['x-action-id'], firstUploadId);
    assert.ok(photoFromRoom.ok() && new URL(photoFromRoom.url()).pathname.endsWith('/' + uploaded.photoId));
    await replacement.waitForFunction(() => {
      const img = document.querySelector('#uploaded-image');
      return img?.complete && img.naturalWidth === 3 && img.naturalHeight === 3;
    });
    const displayed = await replacement.locator('#uploaded-image').evaluate(async img =>
      Array.from(new Uint8Array(await (await fetch(img.currentSrc)).arrayBuffer())));
    assert.ok(firstBytes.equals(Buffer.from(displayed)), 'Досье показывает те же байты JPEG, которые пережили перезапуск');
    assert.equal(uploaded.room.docs[uploaded.photoId].title, 'Метка возле стола');
    console.log('После чужого хода, ошибки отправки и перезапуска фото дошло с прежней подписью и тем же номером отправки.');
    step = 'сопоставление двух улик и пересылка записи с обоими источниками';
    await tab(replacement, 'board');
    await button(replacement.locator('.archive-catalog > .sources'), 'doc', 'collage').click();
    const fold = replacement.locator('details[data-fold="compare"]');
    await fold.locator('summary').click();
    const compare = form(replacement, 'compare');
    await compare.locator('[name="other"]').selectOption(uploaded.photoId);
    await replacement.waitForFunction(() => document.querySelector('[data-compare-photo]')?.naturalWidth === 3);
    await replacement.setViewportSize({width:320,height:740});
    assert.ok(await replacement.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Сверка умещается на узком экране');
    await replacement.setViewportSize({width:390,height:844});
    const observation = 'Отметка на моей фотографии может относиться к другому дублю.';
    await compare.locator('[name="relation"]').selectOption('Нужно проверить');
    await compare.locator('[name="text"]').fill(observation);
    await replacement.reload({waitUntil:'domcontentloaded'});
    if (!(await fold.evaluate(el => el.open))) await fold.locator('summary').click();
    assert.equal(await compare.locator('[name="text"]').inputValue(), observation);
    assert.equal(await compare.locator('[name="other"]').inputValue(), uploaded.photoId);
    const compared = (await send(replacement, '/action', () => submit(compare))).room;
    const linked = compared.me.notes.find(n => n.text.includes(observation));
    assert.equal(linked.text, 'Нужно проверить. ' + observation);
    assert.deepEqual(linked.refs, ['collage', uploaded.photoId]);
    await tab(replacement, 'board');
    const savedNotes = replacement.locator('details[data-fold="my-notes"]');
    if (!(await savedNotes.evaluate(el => el.open))) await savedNotes.locator('summary').click();
    await button(savedNotes, 'note-share', linked.id).click();
    const share = form(replacement, 'share');
    await share.locator('[name="to"]').selectOption(hostView.me.id);
    await send(replacement, '/action', () => submit(share));
    await tab(h, 'board');
    const search = form(h, 'search');
    await search.locator('[name="q"]').fill(observation);
    await submit(search);
    const received = h.locator('article.record').filter({hasText:observation}).first();
    await button(received, 'doc', uploaded.photoId).click();
    await h.waitForFunction(() => document.querySelector('#uploaded-image')?.naturalWidth === 3);
    await button(h, 'close').click();
    await button(received, 'doc', 'collage').click();
    await h.getByRole('heading', {name: uploaded.room.docs.collage.title, exact: true}).waitFor();
    console.log('Сопоставление пережило перезагрузку. Коллега нашёл запись в своём досье и открыл оба источника.');
    await tab(h, 'main');
    await tab(replacement, 'main');
    await ready(h); await ready(replacement);

    step = 'совет и исправление после первого подтверждения';
    const first = await draft(h, {text: 'Хотим узнать, кому принадлежит голос в записи.'});
    await agree(replacement, first);
    await button(h, 'edit').click();
    const newText = 'За что именно Егор получил деньги по расписке?';
    const edited = await draft(h, {text: newText});
    assert.notEqual(first, edited);
    await replacement.getByText(newText, {exact: true}).waitFor();
    await agree(replacement, edited);
    let updated = await agree(h, edited);
    assert.equal(updated.round, 2);
    assert.equal(updated.history[0].question, newText);
    console.log('После правки текста второму игроку показана новая версия. Раунд сменился после повторного согласия.');

    step = 'второй и третий раунды';
    for (const round of [2, 3]) {
      for (const p of [h, replacement]) {
        await note(p, round === 2 ? 'Сначала нужны полные исходники.' : 'Можем ответить только за то, что видно на плане.');
        await ready(p);
      }
      if (round === 2) {
        const id = await draft(h, {text: 'Нужен непрерывный общий план второго дубля без обрезки.'});
        await agree(h, id); updated = await agree(replacement, id);
        assert.equal(updated.round, 3);
      }
    }
    step = 'открытый финал без обвинения';
    const verdict = await draft(replacement, {who: 'Мы никого не обвиняем.', lie: '',
      why: '', proof: 'Подпись под кадром не устанавливает личность человека.'});
    await agree(h, verdict); const end = await agree(replacement, verdict);
    assert.equal(end.phase, 'done');
    assert.equal(end.result.outcome, 'open');
    const humanGoals = end.personal.filter(person => ['Ада', 'Илья'].includes(person.name));
    assert.equal(humanGoals.length, 2);
    for (const p of [h, replacement]) {
      await p.getByRole('heading', {name: end.result.title, exact: true}).waitFor();
      await p.getByRole('heading', {name: 'Личные задачи', exact: true}).waitFor();
      for (const person of humanGoals) {
        const heading = p.getByRole('heading', {name: person.name + ' · ' + person.role, exact: true});
        await p.locator('article').filter({has: heading}).getByText(person.status, {exact: true}).waitFor();
      }
    }
    console.log('Оба дошли до конца без обвинения. На обоих телефонах совпадают исход и список личных задач.');
  } catch (error) {
    throw new Error('Проверка «' + step + '»: ' + error.message, {cause: error});
  } finally {
    await hostBrowser.close();
    if (guestBrowser) await guestBrowser.close();
  }
}
run().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
