// Run against a staging URL with two isolated mobile browser profiles.
const assert=require('node:assert/strict');
const {randomInt}=require('node:crypto');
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
      const context=await browser.newContext({viewport:{width:index?390:320,height:820},isMobile:true,hasTouch:true,locale:'ru-RU'});
      const page=await context.newPage();pages.push(page);page.setDefaultTimeout(16000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url.href);
      await page.getByLabel('Ваше имя').fill(index?'Аня':'Илья');
      await page.locator('form[data-form="quick"] button[type="submit"]').click();
      await page.getByRole('heading',{name:'Кто уже здесь'}).waitFor();
    }
    await click(pages[0],'Раздать роли');
    for(const page of pages)await click(page,'Открыть первое поручение');
    for(const page of pages)await page.locator('form[data-form="print"]').waitFor();
    const scout=await pages[0].getByLabel('Какой вид совпал?').count()?pages[0]:pages[1];
    const reader=pages.find(page=>page!==scout);
    assert.equal(await reader.locator('.print-proof').count(),0);
    assert.equal(await scout.getByText('Ответ Егора в той же переписке.',{exact:false}).count(),0);
    await scout.locator('.print-proof img').first().evaluate(el=>el.decode());
    assert.equal(await scout.locator('.print-proof img').first().evaluate(el=>el.naturalWidth),1600);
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
    await reader.locator('.print-proof img').first().evaluate(el=>el.decode());
    assert.deepEqual(errors,[]);
    console.log('Два мобильных профиля: закрытая выдача, фото, неверный вывод, уточнение, повторный вход, совет и архив — пройдены.');
  }finally{for(const browser of browsers)await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
