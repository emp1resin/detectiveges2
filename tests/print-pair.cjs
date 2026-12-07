// Run against a staging URL with two isolated mobile browser profiles.
const assert=require('node:assert/strict');
const {randomInt}=require('node:crypto');
const path=require('node:path');
const playwright=require(process.env.QA_PLAYWRIGHT||'playwright');
const click=(page,text)=>page.getByRole('button',{name:text,exact:true}).click();
async function run(){
  const url=new URL(process.env.QUEST_URL);
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  url.searchParams.set('duo',Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join(''));
  const browsers=[],pages=[],errors=[];
  try{
    for(const [index,engine] of [process.env.QA_HOST_ENGINE||'chromium',process.env.QA_GUEST_ENGINE||'webkit'].entries()){
      const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.QA_CHROMIUM:process.env.QA_WEBKIT});
      browsers.push(browser);
      const viewport={width:index?390:320,height:820};
      const recording=process.env.QA_VIDEO_DIR?{recordVideo:{dir:path.join(process.env.QA_VIDEO_DIR,index?'guest':'host'),size:viewport}}:{};
      const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,locale:'ru-RU',...recording});
      const page=await context.newPage();pages.push(page);page.setDefaultTimeout(16000);
      page.on('pageerror',e=>errors.push(e.message));
      const byInvitation=index===1&&process.env.QA_HOST_ENGINE==='webkit';
      const address=byInvitation?await pages[0].locator('input[data-link]').inputValue():url.href;
      await page.goto(address);
      await page.getByLabel('Ваше имя').fill(index?'Аня':'Илья');
      await page.locator('form[data-form="'+(byInvitation?'join':'quick')+'"] button[type="submit"]').click();
      await page.getByRole('heading',{name:'Кто уже здесь'}).waitFor();
    }
    await click(pages[0],'Раздать роли');
    for(const page of pages)await click(page,'Открыть первое поручение');
    for(const page of pages)await page.locator('form[data-form="print"]').waitFor();
    const scout=await pages[0].getByLabel('Какой вид совпал?').count()?pages[0]:pages[1];
    const reader=pages.find(page=>page!==scout);
    for(const [player,phrase] of [[reader,'Из архива фильма'],[scout,'Ответ Егора в той же переписке']]){
      await click(player,'Досье');
      await player.getByLabel('Поиск по тексту и именам').fill(phrase);
      await click(player,'Найти');
      await player.getByText('Совпадений нет.',{exact:true}).waitFor();
      await click(player,'Мой ход');
    }
    assert.equal(await reader.locator('.print-proof').count(),0);
    assert.equal(await scout.getByText('Ответ Егора в той же переписке.',{exact:false}).count(),0);
    await scout.locator('.print-proof img[src]').first().evaluate(el=>el.decode());
    assert.equal(await scout.locator('.print-proof img[src]').first().evaluate(el=>el.naturalWidth),1600);
    for(const page of pages)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'экран вместился по ширине');
    await scout.getByLabel('Какой вид совпал?').selectOption('proofA');
    await scout.getByLabel('По каким деталям это видно?').fill('Сначала я сравнил кран, стоя спиной к окну. Выбираю А.');
    await click(scout,'Передать на общую доску');
    await reader.getByText(/Сначала я сравнил кран/).waitFor();
    await reader.getByLabel('Как письмо связано с оттисками и что из него следует?').fill('Заказ 14, второй лист. Егор согласовал прямой вид зала. Проверим, как на той пробе подписан портрет.');
    await click(reader,'Передать на общую доску');
    await scout.getByText(/Письмо Егора. Заказ 14/).waitFor();
    await scout.getByText('Уточнить наблюдение',{exact:true}).click();
    await scout.getByLabel('Какой вид совпал?').selectOption('proofB');
    await scout.getByLabel('По каким деталям это видно?').fill('Если смотреть к остеклению, кран слева, марш справа. На оттиске Б есть имя Али.');
    await click(scout,'Передать уточнение');
    await reader.getByText(/На оттиске Б есть имя Али/).waitFor();
    await scout.reload();
    await scout.getByText(/На оттиске Б есть имя Али/).first().waitFor();
    for(const page of [reader,scout])await click(page,'Закончить ход');
    for(const page of pages)await page.getByRole('heading',{name:'Общий совет',exact:true}).waitFor();
    await reader.getByLabel('Что проверим в первую очередь?').fill('Какой из двух оттисков типография отправила в тираж?');
    await reader.getByRole('checkbox',{name:'Письмо Егора перед печатью',exact:true}).check();
    await click(reader,'Показать команде');
    for(const page of [reader,scout])await click(page,'Подтвердить текст');
    await click(reader,'Досье');
    await reader.getByRole('button',{name:/^Наряд типографии/}).first().waitFor();
    await reader.getByRole('button',{name:/^Буклет вечера памяти · оттиск Б/}).first().click();
    await reader.locator('.print-proof img[src]').first().evaluate(el=>el.decode());
    for(const page of pages)await click(page,'Мой ход');
    await reader.getByRole('heading',{name:'К какому зданию относятся трубы?'}).waitFor();
    const leaf=reader,archive=scout;
    await leaf.locator('img[data-media=roof][src]').evaluate(el=>el.decode());
    assert.equal(await leaf.getByText('Из городской хроники', {exact:false}).count(),0);
    await leaf.getByText('Репетиция дома или макет недоступен',{exact:true}).click();
    await leaf.getByLabel('Какие детали вы сопоставили?').fill('Дома сверила описание. Высокие окна выходят к воде, трубы за той же крышей. На листе Ф-14/6.');
    await click(leaf,'Передать на общую доску');
    await archive.getByText(/Дома сверила описание/).waitFor();
    await archive.getByLabel('Что можно установить о дате листа?').fill('Вид появился после реконструкции. 2013 год на обложке не датирует лист 6 и подпись под портретом.');
    await click(archive,'Передать на общую доску');
    await leaf.getByText(/2013 год на обложке/).waitFor();
    for(const page of pages)await click(page,'Закончить ход');
    await archive.getByLabel('Что проверим в первую очередь?').fill('Покажите непрерывный общий план перед падением Веры.');
    await archive.getByRole('checkbox',{name:'Пересылка перед выпуском',exact:true}).check();
    await click(archive,'Показать команде');
    for(const page of pages)await click(page,'Подтвердить текст');
    await scout.getByLabel('Какой признак связывает две записи?').fill('У края стола видно имя. По одному времени выбрать дубль нельзя.');
    await click(scout,'Передать на общую доску');
    await reader.getByText(/По одному времени выбрать дубль нельзя/).waitFor();
    await reader.getByLabel('Какую полосу запросить?').selectOption('first');
    await reader.getByLabel('Почему вы запрашиваете эту полосу?').fill('Пока предполагаю первый дубль. Хочу проверить лица.');
    await click(reader,'Запросить и показать команде');
    await scout.getByRole('button',{name:/^Портретная камера · дубль 1/}).first().click();
    await scout.getByText(/слева Инга Ракитина, справа Лев Громов/).first().waitFor();
    await click(scout,'Мой ход');
    await reader.getByText('Уточнить наблюдение',{exact:true}).click();
    await reader.getByLabel('Какую полосу запросить?').selectOption('second');
    await reader.getByLabel('Почему вы запрашиваете эту полосу?').fill('На краю АЛЯ. Карточку перевернули ко второму хлопку, нужен второй дубль.');
    await click(reader,'Передать уточнение');
    await scout.getByRole('button',{name:/^Портретная камера · дубль 2/}).first().click();
    await scout.getByText(/слева Егор Синицын, справа Лев Громов/).first().waitFor();
    await click(scout,'Мой ход');
    for(const page of pages)await click(page,'Закончить ход');
    await click(reader,'Запросить оригиналы для команды');
    await reader.getByLabel('Кто, по-вашему, виновен?').fill('Это сделала Инга Ракитина.');
    await reader.getByLabel('Какое показание вы проверили?').fill('Инга утверждала, что сидела за столом в момент падения. За столом тогда были Егор и Лев.');
    await reader.getByLabel('Что известно о мотиве?').fill('Инга направила семейную выплату на лечение выживших. Вера утвердила титры без Али.');
    await reader.getByLabel('Как улики связаны между собой?').fill('На общем плане в 00:42 двое остаются сидеть, третий гость у монитора толкает Веру. На карточке АЛЯ. По листу съёмки это второй дубль. На портретном плане второго дубля за столом Егор и Лев. У Веры оставалась Инга.');
    for(const title of ['Лист съёмки · обе стороны','Непрерывный общий план','Две полосы портретной камеры','Ведомость фонда целиком','Протокол бесед с приложением']){
      await reader.getByRole('checkbox',{name:title,exact:true}).check();
    }
    await click(reader,'Показать команде');
    for(const page of pages)await click(page,'Подтвердить текст');
    for(const page of pages){
      await page.getByRole('heading',{name:'Дело раскрыто',exact:true}).waitFor();
      await page.getByText('Как восстановить события',{exact:true}).click();
      await page.getByRole('heading',{name:'Почему дата на папке ввела в заблуждение'}).waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log('Два мобильных профиля прошли три раунда, два совета, ошибочный запрос полосы, его исправление, общий вердикт и разбор.');
  }finally{
    for(const page of pages)await page.context().close();
    for(const browser of browsers)await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
