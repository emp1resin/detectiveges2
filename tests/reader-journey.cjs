// Play from the labels and documents on the screens. Neither browser reads room state.
const assert = require('node:assert/strict');
const {randomInt} = require('node:crypto');
const playwright = require(process.env.QA_PLAYWRIGHT || 'playwright');
const button = (page, name) => page.getByRole('button', {name, exact:true});
const source = (scope, title) => scope.getByRole('button', {name:new RegExp('^'+title+'(?:\\s|$)')}).first();
const click = (p,name) => button(p,name).click();

async function writeTurn(p, text) {
  await click(p,'Мой ход');
  const field=p.locator('form[data-form="print"], form[data-form="inspection"]');
  const choice=field.locator('select');
  if(await choice.count())await choice.selectOption(await choice.locator('option[value="unknown"]').count()?'unknown':'both');
  await field.locator('textarea').fill(text);
  await field.getByRole('button',{name:/Передать на общую доску|Запросить и показать команде/}).click();
}
async function voteTogether(players){
  for(const p of players)await click(p,'Подтвердить текст');
}
async function council(players, question){
  const [writer]=players;
  await writer.getByRole('heading',{name:'Общий совет',exact:true}).waitFor();
  await writer.getByLabel('Что проверим в первую очередь?').fill(question);
  await writer.getByRole('checkbox',{name:'Пересылка перед выпуском',exact:true}).check();
  await click(writer,'Показать команде');
  await voteTogether(players);
}
async function openFold(scope,text){
  const title=scope.getByText(text,{exact:true});
  const fold=title.locator('..');
  if(!(await fold.evaluate(el=>el.open)))await title.click();
  return fold;
}
async function openDossierWhileSaving(page){
  const endpoint='**/api/rooms/*/action';
  let release;
  const delay=new Promise(resolve=>{release=resolve;});
  const holdIntro=async route=>{
    if(route.request().method()==='POST'&&route.request().postDataJSON()?.type==='intro')await delay;
    await route.fallback();
  };
  await page.route(endpoint,holdIntro);
  try{
    await click(page,'Открыть первое поручение');
    await page.getByText('Ждём ответа комнаты…',{exact:true}).waitFor();
    await click(page,'Досье');
    await page.getByText('Открываем «Досье» после сохранения…',{exact:true}).waitFor();
  }finally{
    release();
    await page.unroute(endpoint,holdIntro);
  }
  await page.getByRole('heading',{name:'Досье',exact:true}).waitFor();
}
async function run(){
  const browsers=[],pages=[];
  try{
    const first=process.env.QA_CASE==='webkit-host'?'webkit':'chromium';
    const second=process.env.QA_GUEST_ENGINE||(first==='webkit'?'chromium':'webkit');
    for(const engine of [first,second]){
      const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.QA_CHROMIUM:process.env.QA_WEBKIT});
      browsers.push(browser);
      const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU'});
      const p=await context.newPage();p.setDefaultTimeout(22000);pages.push(p);
    }
    const [a,b]=pages;
    const url=new URL(process.env.QUEST_URL), alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    url.searchParams.set('duo',Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join(''));
    for(const [i,p] of pages.entries()){
      await p.goto(url.href);
      await p.getByRole('heading',{name:'Детективная игра',exact:true}).waitFor();
      assert.doesNotMatch(await p.locator('body').innerText(),/Перекат|Войти в редакцию/u);
      if(i===0){
        for(const viewport of [{width:320,height:700},{width:1180,height:800},{width:390,height:844}]){
          await p.setViewportSize(viewport);
          const intact=await p.evaluate(()=>{
            const title=document.querySelector('h1'),range=document.createRange();
            range.selectNodeContents(title);
            return [...range.getClientRects()].every(r=>r.left>=0&&r.right<=innerWidth)&&document.documentElement.scrollWidth<=innerWidth;
          });
          assert.ok(intact,'Заголовок и форма входят в экран шириной '+viewport.width);
        }
      }
      await p.getByLabel('Ваше имя').fill(['Ия','Саша'][i]);
      await click(p,'Войти в комнату');await p.getByRole('heading',{name:'Кто уже здесь'}).waitFor();
    }
    await click(a,'Раздать роли');
    for(const p of pages){
      await openFold(p,'Только вам · воспоминание и личное задание');
      await p.getByRole('heading',{name:'Ваша задача',exact:true}).waitFor();
      if(p===a)await openDossierWhileSaving(p);
      else await click(p,'Открыть первое поручение');
    }
    await source(a,'Пересылка перед выпуском').click();
    assert.equal(await a.getByText('Слова отправителя:',{exact:false}).first().isVisible(),false);
    const senderCopy=await openFold(a,'Что написал отправитель');
    await senderCopy.getByText(/Рядом с Верой/).waitFor();
    await click(a,'Показать снимки без подписи');
    await click(a,'Нижний снимок');
    assert.equal(await button(a,'Нижний снимок').getAttribute('aria-pressed'),'true');
    assert.doesNotMatch(await a.locator('main').innerText(),/Рядом с Верой|Синицын/u);
    await a.getByRole('img',{name:/рукава/}).waitFor();
    await click(a,'К материалу');
    await openFold(a,'Записать наблюдение по этой улике');
    const observation='На нижнем снимке различим рукав. По нему я бы никого не называла.';
    await a.getByLabel('Что вы заметили или хотите проверить?').fill(observation);await click(a,'Сохранить у себя');
    await click(a,'Досье');
    const savedNote=a.locator('details').filter({has:a.locator('summary').filter({hasText:/Мои записи|Личные записи/i})});
    if(!await savedNote.evaluate(el=>el.open))await savedNote.locator('summary').click();
    await savedNote.getByRole('button',{name:'Поделиться записью',exact:true}).first().click();
    const recipient=a.getByLabel('Получатель');
    await recipient.selectOption({label:await recipient.locator('option').filter({hasText:/^Саша ·/}).innerText()});
    await click(a,'Отправить копию');
    await click(b,'Досье');
    const incoming=b.locator('summary').filter({hasText:/^Входящие \([1-9]/});
    await incoming.waitFor();await incoming.click();
    const msg=b.locator('article').filter({hasText:observation}).last();
    await source(msg,'Пересылка перед выпуском').waitFor();
    await click(msg,'Ответить отправителю');
    assert.match(await b.getByLabel('Получатель').locator('option:checked').innerText(),/^Ия ·/);
    await b.getByLabel('Сообщение или вопрос (по желанию)').fill('Попрошу у архива, откуда взялась подпись.');
    await click(b,'Отправить копию');
    await writeTurn(a,'Письмо и две пробы относятся к одному заказу. Пока сохраню обе.');
    await writeTurn(b,'Лицо закрыто. Имя есть только в подписи.');
    await click(a,'Закончить ход');
    await a.getByRole('heading',{name:'Вы закончили ход'}).waitFor();
    await a.getByText(/Свой ход заканчивает Саша/).waitFor();
    await click(b,'Закончить ход');
    await council(pages,'За что заплатили Егору? Можно увидеть целую расписку?');
    for(const p of pages){
      const answer=await openFold(p,'Что ответил архив на совете');
      await source(answer,'Расписка Егора целиком').click();
      await p.getByText(/За право однократной публикации/, {exact:false}).first().waitFor();
      await writeTurn(p,'В расписке речь об одном тираже портрета. Назначение платежа можно процитировать.');
    }
    for(const p of pages)await click(p,'Закончить ход');
    await council(pages,'Хотим непрерывный общий план, в том числе время до падения.');
    for(const p of pages){
      const answer=await openFold(p,'Что ответил архив на совете');
      await source(answer,'Непрерывный общий план').click();
      await p.getByText(/Двое гостей сидят за столом/).first().waitFor();
    }
    await click(a,'Мой ход');await openFold(a,'Другие материалы вашей роли');await click(a,'Запросить архив');
    await a.getByLabel('Что хотите проверить?').fill('Можно увидеть обе портретные полосы? Кто сидел за столом во втором дубле?');
    await click(a,'Отправить запрос');
    await a.getByRole('heading',{name:'Ответ архива',exact:true}).waitFor();
    await source(a,'Две полосы портретной камеры').click();
    const seating=a.getByRole('table',{name:'Опись портретной камеры'});
    await seating.waitFor();
    await click(a,'Дубль 1');assert.equal(await seating.getByText('Инга Ракитина').isVisible(),true);assert.equal(await seating.getByText('Егор Синицын').count(),0);
    await click(a,'Дубль 2');assert.equal(await seating.getByText('Егор Синицын').isVisible(),true);assert.equal(await seating.getByText('Инга Ракитина').count(),0);
    await click(a,'Оба дубля');assert.equal(await seating.locator('tbody tr').count(),2);
    for(const p of pages)await writeTurn(p,'По одной камере видим событие, по другой проверим лица за столом.');
    for(const p of pages)await click(p,'Закончить ход');
    await a.getByRole('heading',{name:'Кто виновен?'}).waitFor();
    await click(a,'Запросить оригиналы для команды');
    await a.getByRole('checkbox',{name:'Две полосы портретной камеры',exact:true}).waitFor();
    const who='Это сделала Инга Ракитина.';
    await a.getByLabel('Кто, по-вашему, виновен?').fill(who);
    await click(a,'Открыть материал Лист съёмки · обе стороны');
    await a.getByRole('heading',{name:'Лист съёмки · обе стороны',exact:true}).waitFor();
    await click(a,'Назад');
    assert.equal(await a.getByLabel('Кто, по-вашему, виновен?').inputValue(),who);
    await a.getByLabel('Какое показание вы проверили?').fill('Инга написала, будто при падении сидела за столом. Там Егор со Львом, она солгала о своём месте.');
    await a.getByLabel('Что известно о мотиве?').fill('Инга отдала семейную выплату на лечение выживших. Вера признала, что утвердила титры без Али.');
    await a.getByLabel('Как улики связаны между собой?').fill('На карточке АЛЯ. По листу съёмки её перевернули ко второму дублю. На общем плане в 00:42 двое остаются сидеть, третий гость у монитора толкает Веру. На портретном плане второго дубля за столом Егор и Лев. Значит, у Веры оставалась Инга.');
    for(const label of ['Лист съёмки · обе стороны','Непрерывный общий план','Две полосы портретной камеры','Ведомость фонда целиком','Протокол бесед с приложением']){
      await a.getByRole('checkbox',{name:label,exact:true}).check();
    }
    await click(a,'Показать команде');await voteTogether(pages);
    for(const p of pages){
      await p.getByRole('heading',{name:'Дело раскрыто',exact:true}).waitFor();
      await p.getByRole('heading',{name:'10 из 10',exact:true}).waitFor();
      await openFold(p,'Как восстановить события');
      await p.getByRole('heading',{name:'Кто стоял у монитора'}).waitFor();
    }
    console.log('Два мобильных профиля прошли публичные экраны по надписям. Просмотр без подписи, обмен и ответ коллеге, вложение совета, личный запрос, сохранение черновика и подписанная победа 10/10.');
  }catch(error){
    console.error('Открытые экраны:',await Promise.all(pages.map(p=>p.locator('main h1').allTextContents())));
    throw error;
  }finally{await Promise.all(browsers.map(b=>b.close()));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
