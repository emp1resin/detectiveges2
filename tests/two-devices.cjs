// Start with Node 22+, Playwright and its Chromium installed:
// node two-devices.cjs https://YOUR-DEPLOYMENT/
// The URL may include a fresh ?duo= code. Both independent browser contexts use it.
const assert = require('node:assert/strict');
const {createHash, randomInt} = require('node:crypto');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const action = (page, act, value) => page.locator(
  '[data-act="' + act + '"]' + (value === undefined ? '' : '[data-val="' + value + '"]'));
const form = (page, id) => page.locator('form[data-form="' + id + '"]');
const submit = node => node.locator('button[type="submit"]').click();
const tab = (page, id) => action(page, 'tab', id).click();

// Listen on the native connections. Signalling, data channels and requests run normally.
function observeRtc() {
  const observed = new Set(), connections = new WeakSet();
  let bytes = 0;
  const watch = channel => {
    if (observed.has(channel)) return;
    observed.add(channel);
    channel.addEventListener('message', ({data}) => {
      bytes += typeof data === 'string' ? new TextEncoder().encode(data).length :
        data.byteLength ?? data.size ?? 0;
    });
  };
  if (!window.RTCPeerConnection) return;
  const prototype = RTCPeerConnection.prototype;
  for (const method of ['createDataChannel', 'setRemoteDescription']) {
    const native = prototype[method];
    prototype[method] = function (...args) {
      if (!connections.has(this)) {
        connections.add(this);
        this.addEventListener('datachannel', event => watch(event.channel));
      }
      const result = native.apply(this, args);
      if (method === 'createDataChannel') watch(result);
      return result;
    };
  }
  window.__testRtc = () => ({open: [...observed].some(c => c.readyState === 'open'), bytes});
}

async function enter(page, url, name) {
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  const entry = form(page, 'quick');
  await entry.locator('[name="name"]').fill(name);
  await submit(entry);
  await page.getByRole('heading', {name: 'Собирается редакция', exact: true}).waitFor();
}

async function readRole(page, name) {
  assert.equal(await page.locator('#top .tag').innerText(), name);
  await tab(page, 'role');
  const role = (await page.locator('#app h1').innerText()).trim();
  assert.ok(role);
  await tab(page, 'main');
  return role;
}

async function note(page, text) {
  const f = form(page, 'note');
  await f.locator('[name="text"]').fill(text);
  await submit(f);
  await action(page, 'ready').waitFor();
  assert.ok((await page.locator('#app').textContent()).includes(text));
}

async function send(page, recipient, ref, message = '') {
  const f = form(page, 'share');
  await f.locator('[name="ref"]').selectOption(ref);
  const option = f.locator('select[name="to"] option').filter({hasText: recipient});
  assert.equal(await option.count(), 1);
  await f.locator('[name="to"]').selectOption(await option.getAttribute('value'));
  await f.locator('[name="text"]').fill(message);
  await submit(f);
  await page.getByText('Доставлено · ' + recipient, {exact: true}).waitFor();
}

// The fixture is made locally. Compare the decoded uploaded JPEG in both clients.
async function fixture(page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 120;
    const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(160, 120);
    let value = 73;
    for (let i = 0; i < pixels.data.length; i++) {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      pixels.data[i] = i % 4 === 3 ? 255 : value >>> 24;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(encoded, 'base64');
}

async function photoHash(page) {
  await page.waitForFunction(() => {
    const img = document.querySelector('#uploaded-image');
    return img?.complete && img.naturalWidth === 160 && img.naturalHeight === 120;
  });
  const png = await page.locator('#uploaded-image').evaluate(img => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex');
}

async function approve(pages, fields, refs) {
  const proposal = form(pages[0], 'propose');
  for (const [name, value] of Object.entries(fields)) {
    await proposal.locator('[name="' + name + '"]').fill(value);
  }
  for (const ref of refs) await proposal.locator('[name="refs"][value="' + ref + '"]').check();
  await submit(proposal);
  for (const page of pages) await action(page, 'yes').click();
}

async function finishRound(pages, observations) {
  for (const [i, page] of pages.entries()) {
    await note(page, observations[i]);
    await action(page, 'ready').click();
  }
  await Promise.all(pages.map(page => form(page, 'propose').waitFor()));
}

async function listen(page, doc, expectedSeconds, transcript) {
  await tab(page, 'board');
  await action(page, 'doc', doc).first().click();
  const audio = page.locator('#app audio');
  await page.waitForFunction(() => document.querySelector('#app audio')?.readyState >= 1);
  const duration = await audio.evaluate(element => element.duration);
  assert.ok(Math.abs(duration - expectedSeconds) < 0.15, doc + ' duration: ' + duration);
  assert.ok((await page.locator('#app').textContent()).includes(transcript));
  await audio.evaluate(async element => { element.muted = true; await element.play(); });
  await page.waitForFunction(() => document.querySelector('#app audio')?.currentTime > 0.1);
  await tab(page, 'main');
}

async function main(solve) {
  const target = process.argv[2] || process.env.QUEST_URL;
  assert.ok(target, 'Supply the deployment URL as the first argument or QUEST_URL');
  const url = new URL(target);
  const code = (solve ? url.searchParams.get('duo') : null) ??
    Array.from({length: 6}, () => alphabet[randomInt(alphabet.length)]).join('');
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  url.searchParams.set('duo', code);
  const {chromium} = require(process.env.QA_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({executablePath: process.env.QA_CHROMIUM || undefined});
  const timeout = Number(process.env.QA_TIMEOUT_MS || 45000);
  const hostName = 'Руслан QA', guestName = 'Лена QA', errors = [], pages = [];
  let step = 'вход';
  try {
    const desktop = await browser.newContext({locale: 'ru-RU', viewport: {width: 1280, height: 800}});
    const mobile = await browser.newContext({locale: 'ru-RU', viewport: {width: 390, height: 844},
      isMobile: true, hasTouch: true, deviceScaleFactor: 2});
    for (const context of [desktop, mobile]) {
      await context.addInitScript(observeRtc);
      const page = await context.newPage();
      page.setDefaultTimeout(timeout);
      page.on('pageerror', err => errors.push(err.message));
      pages.push(page);
    }
    const [host, guest] = pages;
    await enter(host, url, hostName);
    await enter(guest, url, guestName);
    await action(host, 'start').click();
    await Promise.all(pages.map(page => action(page, 'intro').waitFor()));
    const [hostRole, guestRole] = await Promise.all([readRole(host, hostName), readRole(guest, guestName)]);
    assert.notEqual(hostRole, guestRole);
    await Promise.all(pages.map(page => action(page, 'intro').click()));
    await Promise.all(pages.map(page => page.waitForFunction(() => window.__testRtc?.().open)));
    console.log('Два участника, две разные роли, WebRTC открыт.');

    step = 'личная запись и фотография';
    const privateText = 'Моя личная гипотеза о времени съёмки, ' + code;
    await note(host, privateText);
    const refs = p => form(p, 'note').locator('select[name="ref"] option')
      .evaluateAll(options => options.map(o => o.value));
    const [hostRefs, guestRefs] = await Promise.all([refs(host), refs(guest)]);
    const source = hostRefs.find(id => !guestRefs.includes(id)) || 'collage';
    await tab(host, 'board');
    await action(host, 'upload').click();
    const upload = form(host, 'upload');
    await upload.locator('input[type="file"]').setInputFiles({
      name: 'sverka.png', mimeType: 'image/png', buffer: await fixture(host)});
    await upload.locator('[name="caption"]').fill('Снимок для сверки ' + code);
    await submit(upload);
    const digest = await photoHash(host);
    const photoId = await action(host, 'share').getAttribute('data-val');
    assert.ok(photoId && !hostRefs.includes(photoId));

    step = 'передача исходника';
    await tab(host, 'main');
    await action(host, 'share').click();
    const message = 'Сверим этот исходник вместе, ' + code;
    await send(host, guestName, source, message);
    const incoming = guest.locator('.record').filter({hasText: message});
    await action(incoming, 'doc', source).click();
    await action(guest, 'close').click();
    await tab(guest, 'board');
    assert.ok(!(await guest.locator('#app').textContent()).includes(privateText));
    assert.equal(await action(guest, 'doc', photoId).count(), 0, 'Личное фото уже видно коллеге');
    console.log('Исходник доставлен, чужая гипотеза и личное фото скрыты.');

    step = 'передача и сверка фотографии';
    const before = await guest.evaluate(() => window.__testRtc().bytes);
    await tab(host, 'board');
    await action(host, 'doc', photoId).first().click();
    await action(host, 'share').click();
    await send(host, guestName, photoId);
    await action(guest, 'doc', photoId).first().click();
    assert.equal(await photoHash(guest), digest, 'У получателя другая фотография');
    const after = await guest.evaluate(() => window.__testRtc().bytes);
    assert.ok(after - before > 5000, 'Получатель не получил объём фотографии по WebRTC');

    step = 'возврат после перезагрузки';
    await guest.reload({waitUntil: 'domcontentloaded'});
    await action(guest, 'tab', 'role').waitFor();
    assert.equal(await readRole(guest, guestName), guestRole);
    await guest.waitForFunction(() => window.__testRtc?.().open);
    await tab(guest, 'board');
    assert.ok(!(await guest.locator('#app').textContent()).includes(privateText));
    await action(guest, 'doc', photoId).first().click();
    assert.equal(await photoHash(guest), digest);
    console.log('Копия фото совпадает до и после возврата в свою роль.');

    step = 'общий совет';
    await tab(guest, 'main');
    await note(guest, 'Сверим источник подписи перед общей публикацией.');
    await action(host, 'ready').click();
    await action(guest, 'ready').click();
    await Promise.all(pages.map(page => form(page, 'propose').waitFor()));
    console.log('Оба участника видят первый совет.');

    step = 'первый запрос и второй раунд';
    await approve(pages, {text: solve ? 'Кто звучит на этой фонограмме?' : 'За что Егор получил деньги?'}, ['collage']);
    await Promise.all(pages.map(p => p.getByRole('heading', {name:'Проверка источников', exact:true}).waitFor()));
    await action(guest, 'ask').click();
    const request = form(guest, 'ask');
    await request.locator('[name="text"]').fill('За что Егор получил деньги по расписке?');
    await submit(request);
    await guest.getByText('Ответ архива сохранён во входящих.', {exact:true}).waitFor();
    await listen(guest, 'veraTape', 5.0, 'Список тогда утвердила я');
    await finishRound(pages, ['Проверим, кто был виден у стола.', 'Есть разница между голосом и присутствием в кадре.']);

    step = 'второй запрос и третий раунд';
    await approve(pages, {text: solve ? 'Пришлите непрерывный общий план.' : 'Кто был за столом на полосах портретной камеры?'}, ['collage']);
    await Promise.all(pages.map(p => p.getByRole('heading', {name:'Реконструкция', exact:true}).waitFor()));
    await listen(host, 'levTape', 5.9, 'Я смонтировал титры');
    await finishRound(pages, ['Сравним две полосы с полным листом съёмки.', 'Отметка времени встречается в обоих дублях.']);

    step = 'общий вердикт';
    const fields = solve ? {
      who:'Мы обвиняем Ингу Ракитину.',
      lie:'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов.',
      why:'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список.',
      proof:'Лист съёмки указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев.'
    } : {
      who:'Мы обвиняем Егора.',
      lie:'В пересылке его имя стояло под снимком.',
      why:'Он был зол из-за пропуска имени матери.',
      proof:'Мы доверились подписи под двумя кадрами.'
    };
    const refsForVerdict = solve ? ['sheet','wide','portraits','fund','statement'] : ['collage'];
    await approve(pages, fields, refsForVerdict);
    for (const page of pages) {
      await page.getByRole('heading', {name:solve ? 'Дело раскрыто' : 'Ошибочное обвинение',exact:true}).waitFor();
      await page.getByRole('heading', {name:solve ? '10 из 10' : '0 из 10',exact:true}).waitFor();
      await page.getByText('Что подала команда', {exact:true}).click();
      assert.ok((await page.locator('#app').innerText()).includes(fields.proof));
    }
    console.log(solve ? 'Доказанное раскрытие, 10/10 на обоих устройствах.' : 'Ошибочное обвинение, 0/10 на обоих устройствах.');
    assert.deepEqual(errors, [], 'В браузерах возникли необработанные исключения');
  } catch (error) {
    const state = await Promise.all(pages.map(p => p.locator('h1, [role=alert], #toast')
      .allTextContents().catch(() => [])));
    console.error('Этап:', step, 'Экраны:', JSON.stringify(state), 'Ошибки JS:', errors);
    throw error;
  } finally { await browser.close(); }
}
main(true).then(() => main(false)).catch(error => { console.error(error.message); process.exitCode = 1; });
