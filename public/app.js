'use strict';
const app=document.querySelector('#app'),topbar=document.querySelector('#top'),toast=document.querySelector('#toast');
const args=new URLSearchParams(location.search);
const requestedDuo=(args.get('duo')||'').trim().toUpperCase();
const quickCode=/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(requestedDuo)?requestedDuo:'';
const apiFetch=(path,options)=>globalThis.questFetch?globalThis.questFetch(path,options):fetch(path,options);
const storagePrefix=globalThis.questStoragePrefix||'perek2:';
const store=(k,v)=>{try{if(v===undefined)return localStorage.getItem(storagePrefix+k);if(v===null)localStorage.removeItem(storagePrefix+k);else localStorage.setItem(storagePrefix+k,v);}catch{}return null;};
const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paragraphs=s=>String(s??'').split(/\n+/).filter(Boolean).map(x=>'<p>'+escape(x)+'</p>').join('');
const button=(txt,key,cl='secondary',val='',extra='')=>'<button type="button" class="'+cl+'" data-act="'+key+'" data-val="'+escape(val)+'" '+extra+'>'+escape(txt)+'</button>';
const submit=(t,cl='primary')=>'<button class="'+cl+'" type="submit">'+escape(t)+'</button>';
const heading=(eyebrow,title,desc='')=>'<header class="stack"><p class="kicker">'+escape(eyebrow)+'</p><h1>'+escape(title)+'</h1>'+(desc?'<p class="lede">'+escape(desc)+'</p>':'')+'</header>';
const panel=(s,cl='')=>'<section class="panel stack '+cl+'">'+s+'</section>';
const input=(label,name,opts='')=>'<label class="field">'+escape(label)+'<input name="'+name+'" '+opts+'></label>';
const area=(label,name,required=true)=>'<label class="field">'+escape(label)+'<textarea name="'+name+'" rows="3" '+(required?'required ':'')+'maxlength="'+(name==='proof'?1700:900)+'"></textarea></label>';
const list=vals=>'<ul class="list">'+vals.map(x=>'<li>'+x+'</li>').join('')+'</ul>';
let room=null,code=(args.get('room')||quickCode).trim().toUpperCase(),token=code?store('access:'+code):'',homeScreen=quickCode?'quick':code?'join':'home',tab='main',view=null,pending=false,query='',inviteOrigin=location.origin,homeError='',noteMsg='',editDraft=false,clarify='',lastPoll=0,offline=false,syncBusy=false,needPaint=false;
const cachePhoto=new Map();let noticeTimer,pollController;
function notify(s){toast.textContent=s;toast.className='notice';clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{toast.textContent='';toast.className='';},4400);}
const person=id=>room?.players.find(p=>p.id===id);
const who=id=>id==='archive'?'Архив редакции':person(id)?.name||'Редакция';
const stage=()=>room.phase==='lobby'?'Сбор редакции':room.phase==='verdict'?'Общий вердикт':room.phase==='done'?'Разбор дела':(room.phase==='council'?'Совет ':'Раунд ')+room.round;
function keyForm(f){return (code||'start')+':'+(room?.round||0)+':'+f.dataset.form+':'+(view?.id||'');}
function saveForm(f){if(!f?.hasAttribute('data-persist'))return;const obj={};for(const e of f.elements){if(!e.name||e.type==='file')continue;if(e.type==='checkbox'){if(!obj[e.name])obj[e.name]=[];if(e.checked)obj[e.name].push(e.value);}else obj[e.name]=e.value;}store('draft:'+keyForm(f),JSON.stringify(obj));}
function restoreForms(){for(const f of app.querySelectorAll('form[data-persist]')){try{const obj=JSON.parse(store('draft:'+keyForm(f))||'null');if(!obj)continue;for(const e of f.elements){if(!e.name||!(e.name in obj)||e.type==='file')continue;if(e.type==='checkbox')e.checked=obj[e.name].includes(e.value);else if(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===obj[e.name]))e.value=obj[e.name];}}catch{}}}
app.addEventListener('input',e=>saveForm(e.target.form));app.addEventListener('change',e=>saveForm(e.target.form));
function roomsUrl(s=''){return '/api/rooms/'+code+s;}
function invite(){const u=new URL(location.pathname,inviteOrigin);u.searchParams.set('room',code);return u.href;}
async function req(path,options={}){
  const headers=new Headers(options.headers||{});if(token)headers.set('Authorization','Bearer '+token);
  let response;try{response=await apiFetch(path,{...options,headers,cache:'no-store'});}catch(cause){if(options.signal?.aborted)throw cause;const e=new Error(cause.roomMessage||'Нет связи с комнатой. Черновик сохранён на этом устройстве.');e.net=true;throw e;}
  if(response.status===204)return null;
  let v;try{v=await response.json();}catch{throw new Error('Вместо комнаты получена страница входа или ответ сети. Откройте ссылку заново.');}
  if(!response.ok){const e=new Error(v.error||'Комната не приняла запрос.');e.status=response.status;throw e;}return v;
}
const post=(path,b)=>req(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
function setRoom(next){
  if(room?.code===next.code&&room.me.id===next.me.id&&room.rev>next.rev)return;
  const old=room;room=next;code=room.code;offline=false;
  if(old&&(old.phase!==room.phase||old.round!==room.round)){view=null;tab='main';clarify='';editDraft=false;noteMsg='';scrollTo(0,0);}
}
function queues(){try{return JSON.parse(store('queue:'+code+':'+token)||'[]');}catch{return [];}}
function putQueue(q){store('queue:'+code+':'+token,JSON.stringify(q));}
async function action(b,{queue=false}={}){
  const body={...b,requestId:b.requestId||hex()};let v;
  try{v=await post(roomsUrl('/action'),body);}catch(e){if(queue&&e.net){const q=queues();q.push(body);putQueue(q);offline=true;notify('Сохранено на этом устройстве. Ожидает отправки.');return {queued:true};}throw e;}
  setRoom(v.room);return v;
}
async function sync(force=false){
  if(!token||!code||pending||syncBusy)return;syncBusy=true;
  const controller=new AbortController();pollController=controller;
  try{
    const q=queues();while(q.length){try{const a=await post(roomsUrl('/action'),q[0]);setRoom(a.room);q.shift();putQueue(q);needPaint=true;}catch(e){if(e.net)throw e;if(e.status===403)throw e;if(e.status===409||e.status===400){q.shift();putQueue(q);notify(e.message);continue;}throw e;}}
    if(controller.signal.aborted)return;
    const v=await req(roomsUrl()+(room&&!force?'?since='+room.rev:''),{signal:controller.signal});
    if(controller.signal.aborted)return;
    const wasOffline=offline;offline=false;lastPoll=Date.now();
    if(v){const old=room;setRoom(v.room);const changedStage=old&&(old.phase!==room.phase||old.round!==room.round);needPaint=true;if(changedStage)force=true;}
    if(wasOffline)needPaint=true;
    const editing=document.activeElement?.matches('input:not([readonly]):not(:disabled), textarea:not([readonly]):not(:disabled), select:not(:disabled)');
    const writing=editing||[...document.querySelectorAll('audio')].some(a=>!a.paused);
    if((needPaint||force)&&(!writing||force)){draw();needPaint=false;}
  }catch(e){if(controller.signal.aborted)return;if(e.status===403||e.status===404){token='';room=null;homeScreen='join';homeError=e.message;draw();}else if(!offline){offline=true;if(!room)homeError=e.message;draw();}}finally{pollController=null;syncBusy=false;}
}
addEventListener('online',()=>sync(true));addEventListener('offline',()=>{offline=true;draw();});
addEventListener('pagehide',()=>pollController?.abort());
addEventListener('pageshow',e=>{if(e.persisted)sync(true);});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pollController?.abort();else sync();});
setInterval(()=>{if(!document.hidden)sync();},1500);
function home(){
  topbar.textContent='Дом культуры «ГЭС‑2»';
  if(homeScreen==='quick'){
    return heading('Десятая фамилия · репетиция вдвоём','Войти в редакцию','Перед вечерним выпуском погибла режиссёр фильма. Чтобы понять, что произошло, вам придётся сверить две разные версии событий.')+
      panel('<form class="form" data-form="quick">'+input('Как тебя зовут?','name','required maxlength="32" autocomplete="given-name"')+submit('Войти в репетицию')+'</form><p class="hint">Откройте эту же ссылку на втором телефоне. Когда оба имени появятся в комнате, первый игрок сможет раздать роли.</p>'+(homeError?'<p role="alert" class="error">'+escape(homeError)+'</p>':'')+button('Вернуть свою роль','restore','quiet'));
  }
  if(homeScreen==='home'){
    const last=store('last');return '<section class="hero"><div class="hero-copy"><p class="kicker">Открытое дело · 7–10 участников</p><h1>Десятая<br>фамилия</h1><p class="lede">В титрах фильма — девять фамилий. Погибли десять человек. Накануне исправления погибла режиссёр. Что вы поставите в вечерний выпуск?</p><div class="row">'+button('Создать комнату','create','primary')+button('Войти по коду','join')+'</div><p class="meta">Есть режим для проверки с компьютера и телефона.</p>'+(last&&store('access:'+last)?button('Вернуться в комнату '+last,'resume','quiet',last):'')+'</div><figure class="hero-art"><img src="assets/dossier.webp" alt="Два снимка из редакционной пересылки"><figcaption>Пересылка, поступившая в редакцию утром после репетиции.</figcaption></figure></section>';
  }
  const create=homeScreen==='create',recover=homeScreen==='restore';
  return heading('Десятая фамилия',create?'Создать комнату':recover?'Вернуть свою роль':'Войти в комнату')+panel('<form class="form" data-form="'+homeScreen+'">'+(create?'':input('Код комнаты','code','required maxlength="6" autocapitalize="characters" value="'+escape(code)+'"'))+
    (recover?input('Личный код восстановления','recovery','required autocomplete="off" maxlength="16"'):input('Как тебя зовут?','name','required maxlength="32" autocomplete="given-name"'))+
    (create?'<label class="field">Как играете?<select name="mode"><option value="duo">Репетиция вдвоём — ПК и телефон</option><option value="company">Вся компания — у каждого своё устройство</option></select></label><label class="field">Состав редакции<select name="size">'+[7,8,9,10].map(n=>'<option>'+n+'</option>').join('')+'</select></label><p class="hint">В репетиции два места занимаете вы, остальные роли играют учебные коллеги. Общие решения принимаете вдвоём.</p>':'')+
    submit(create?'Открыть комнату':recover?'Восстановить':'Войти')+'</form>'+(homeError?'<p role="alert" class="error">'+escape(homeError)+'</p>':'')+'<div class="row">'+button('Назад','home','quiet')+(!create&&!recover?button('Уже играл с другого устройства','restore','quiet'):'')+'</div>');
}
function lobby(){
  const target=room.mode==='duo'?2:room.size;
  return heading('Комната '+code,'Собирается редакция',room.mode==='duo'?'Откройте ссылку на втором устройстве и войдите под другим именем.':'Друзья могут открыть приглашение или ввести код комнаты.')+
    '<div class="two">'+panel('<p class="kicker">Приглашение</p><h2 class="roomcode">'+code+'</h2><label class="field">Ссылка для второго устройства<input type="text" inputmode="url" readonly value="'+escape(invite())+'" data-link></label>'+button('Скопировать ссылку','copy','secondary')+'<p class="hint">'+(room.mode==='duo'?'Два живых участника, '+(room.size-2)+' учебных.':'У каждого участника свой телефон или браузер.')+'</p>')+
    panel('<p class="kicker">В комнате '+room.players.length+' из '+target+'</p><h2>Кто уже здесь</h2>'+list(room.players.map(p=>escape(p.name)+(p.id===room.me.id?' · вы':'')))+(room.host===room.me.id?button(room.players.length===target?'Раздать роли':'Ждём участников','start','primary','',room.players.length===target?'':'disabled'):'<p class="hint">После раздачи здесь появится ваша роль.</p>')+(globalThis.questFetch?'<p class="hint">Комната сохранена на сервере. Можно закрыть вкладку и вернуться по приглашению.</p>':''))+'</div>';
}
const tabnav=()=>'<nav class="tabs" aria-label="Разделы">'+[['main',room.phase==='done'?'Итог':'Сейчас'],['board','Досье'],['role','Профиль']].map(([n,t])=>button(t,'tab','tab '+(tab===n?'selected':''),n,'aria-pressed="'+(tab===n)+'"')).join('')+'</nav>';
const titleOf=id=>room.docs[id]?.title||'Материал';
function sourceButtons(ids){return '<div class="list">'+ids.filter(id=>room.docs[id]).map(id=>button(titleOf(id),'doc','source',id)).join('')+'</div>';}
function refSelect(ids,def){return '<label class="field">Материал<select name="ref">'+ids.filter(id=>room.docs[id]).map(id=>'<option value="'+escape(id)+'" '+(id===def?'selected':'')+'>'+escape(titleOf(id))+'</option>').join('')+'</select></label>';}
function refChecks(ids,selected=[],label='Приложения с общей доски'){return '<fieldset class="refchecks"><legend>'+escape(label)+'</legend>'+ids.map(id=>'<label><input type="checkbox" name="refs" value="'+escape(id)+'" '+(selected.includes(id)?'checked':'')+'> '+escape(titleOf(id))+'</label>').join('')+'</fieldset>';}
function introduction(){const r=room.me.role;return heading('Вводная для редакции','Перед вечерним выпуском')+'<div class="two">'+panel('<p class="kicker">Рассказчик · текст вводной</p>'+paragraphs(room.intro.narrator)+'<hr><h3>Сообщение Егора</h3>'+paragraphs(room.intro.egor))+
  panel('<p class="kicker">Для знакомства</p><h2>'+escape(r.name)+'</h2><p>'+escape(r.age)+' · '+escape(r.job)+'</p><blockquote class="quote">'+escape(r.intro)+'</blockquote><p class="hint">Представьтесь своим именем. Остальное можно сказать своими словами.</p><details><summary>Как играть</summary><p>Поговорите с коллегами, осмотрите материал и запишите свою версию. Можно ошибаться и менять мнение. Подлинные слова и документы передавайте без изменений. Личным прошлым распоряжаетесь вы. В конце раунда вернитесь на общий совет.</p></details>'+button('К поручению','intro','primary'))+'</div>';}
function messages(arr){return arr.length?'<div class="thread">'+arr.map(n=>'<article class="record stack"><p class="meta">'+escape(who(n.from))+' · Раунд '+n.round+'</p>'+(n.text?paragraphs(n.text):'')+sourceButtons(n.refs||[])+'</article>').join('')+'</div>':'<p class="meta">Пока сообщений нет.</p>';}
function task(){
  const m=room.me,job=m.task,docs=Object.keys(room.docs),refs=(job?.grant||[]).filter(id=>room.docs[id]);
  const current=m.notes.filter(n=>n.round===room.round);
  if(!m.active)return heading(stage(),'Вы на паузе')+panel('<p>Досье сохранено. Вы можете вернуться к текущему этапу.</p>'+button('Вернуться в партию','back','primary'));
  return heading(stage()+' · '+job.zone,room.round===1?'До вечернего выпуска':room.round===2?'Проверка источников':'Реконструкция',job.prompt)+
    (room.answer?'<div class="status">'+escape(room.answer)+'</div>':'')+
    '<div class="spread">'+panel('<p class="kicker">'+escape(m.name)+' / '+escape(m.role.name)+'</p><h2>Моё поручение</h2>'+sourceButtons(refs.length?refs:['collage'])+
    (m.takeover.length?'<div class="hint"><strong>Подхваченное поручение</strong>'+m.takeover.map(t=>'<p>'+escape(t.zone)+' · '+escape(t.prompt)+'</p>').join('')+'</div>':'')+
    (current.length?'<div class="record"><p class="meta">Ваша последняя запись</p><p>'+escape(current[0].text)+'</p></div>':'')+
    (m.ready?'<p class="status">Готовность отмечена · '+room.players.filter(p=>p.active&&p.ready).length+' из '+room.players.filter(p=>p.active).length+'</p>':current.length?button('Готов к совету','ready','primary'):'')+
    (m.ready?'<p class="hint">Пока остальные работают, можно отвечать на вопросы и возвращаться к материалам.</p>':'<form class="form" data-form="note" data-persist>'+refSelect(docs,refs[0]||'collage')+area('Что запишем в дело?','text')+submit('Записать в дело',current.length?'secondary':'primary')+'</form>'))+
    panel('<p class="kicker">Редакция</p><h2>Обмен с коллегами</h2><p>Выберите собеседника сами. Улику можно показать при встрече или переслать вместе с вопросом.</p>'+button('Передать материал','share','secondary',refs[0]||'collage')+
    (room.round>1?button('Запросить архив','ask','secondary',refs[0]||'collage'):'')+(m.inbox.length?'<h3>Входящие</h3>'+messages(m.inbox.slice(0,2)):'')+'<details><summary>Кто в комнате</summary>'+list(room.players.map(p=>escape(p.name)+' · '+escape(p.role.job)+(p.bot?' · учебный':'')))+'</details>')+'</div>';
}
function dossier(){
  const docIds=Object.keys(room.docs);const q=query.trim().toLocaleLowerCase();const found=docIds.filter(id=>!q||[titleOf(id),room.docs[id].body].join(' ').toLowerCase().includes(q));
  return heading('Архив редакции','Досье','Открытые источники остаются доступны после каждого совета.')+
    '<div class="two">'+panel('<div class="between"><h2>Материалы</h2>'+button('Добавить фото','upload','quiet')+'</div><form class="row form" data-form="search">'+input('Поиск по тексту и именам','q','value="'+escape(query)+'"')+submit('Найти','secondary')+'</form>'+sourceButtons(found)+(found.length?'':'<p>Совпадений нет.</p>'))+
    panel('<h2>Общая доска</h2>'+sourceButtons(room.board)+messages(room.boardNotes.slice(0,8))+'<details><summary>Входящие ('+room.me.inbox.length+')</summary>'+messages(room.me.inbox)+'</details><details><summary>Мои записи ('+room.me.notes.length+')</summary>'+room.me.notes.map(n=>'<article class="record"><p class="meta">Раунд '+n.round+'</p>'+paragraphs(n.text)+sourceButtons(n.refs)+button('Поделиться записью','note-share','quiet',n.id)+'</article>').join('')+'</details>')+'</div>';
}
function profile(){
  const m=room.me,r=m.role;return heading(m.name+' / Мой профиль',r.name, r.age+' · '+r.job)+
  '<div class="two">'+panel('<p class="kicker">Открытая часть</p>'+paragraphs(r.intro)+'<hr><h3>Личное воспоминание</h3>'+paragraphs(r.secret))+
  panel('<h2>Моя задача</h2>'+paragraphs(r.goal)+(room.phase!=='done'?button(m.goalClaim?'Снять свою отметку':'Отметить выполнение','goal','secondary'):'')+
  '<details><summary>Код восстановления роли</summary><p class="roomcode">'+escape(m.recovery)+'</p><p>На другом устройстве откройте приглашение и выберите восстановление. Личный код возвращает только вашу роль.</p></details>'+
  (room.phase!=='done'?button(m.active?'Отойти на время':'Вернуться в партию',m.active?'away':'back','quiet'):''))+'</div>';
}
function documentView(id){
  const d=room.docs[id];if(!d)return panel('Материал ещё не открыт.');
  return button('Назад','close','quiet')+heading(d.stamp||d.kind,d.title,d.kind)+panel((d.image?'<figure><img class="evidence-image" src="'+escape(d.image)+'" alt="Инга и Лев за столом, Вера у монитора. Лица стоящего рядом человека не видно."></figure>':'')+
    (d.photo?'<img class="photo" id="uploaded-image" alt="Фотография участника">':'')+(d.audio?'<audio class="audio" preload="metadata" controls src="'+escape(d.audio)+'"></audio>':'')+paragraphs(d.body)+
    (room.phase!=='done'?button('Передать материал','share','primary',id):''));
}
function sharing(){
  const refs=Object.keys(room.docs);const n=room.me.notes.find(n=>n.id===view.note);
  return button('Назад','close','quiet')+heading('Передача','С кем поделиться?')+panel('<form class="form" data-form="share" data-persist>'+refSelect(refs,view.id||'collage')+'<label class="field">Получатель<select name="to"><option value="board">Общая доска редакции</option>'+room.players.filter(p=>p.active&&p.id!==room.me.id).map(p=>'<option value="'+p.id+'">'+escape(p.name)+' · '+escape(p.role.job)+(p.bot?' · учебный':'')+'</option>').join('')+'</select></label>'+
  (n?'<p class="quote">'+escape(n.text)+'</p>':area('Сообщение или вопрос · по желанию','text',false))+'<p class="hint">Пустое сообщение передаёт только исходник. Личные догадки остаются в вашем досье.</p>'+submit('Передать')+'</form>');
}
function archiveAsk(){return button('Назад','close','quiet')+heading('Встречная сверка','Вопрос архиву')+panel('<form class="form" data-form="ask" data-persist>'+refSelect(Object.keys(room.docs),view.id)+area('Что хотите проверить?','text')+(clarify?'<p class="hint">'+escape(clarify)+'</p>':'')+submit('Отправить запрос')+'</form>');}
function uploadView(){return button('Назад','close','quiet')+heading('Досье','Добавить фото')+panel('<form class="form" data-form="upload"><label class="field">Фотография<input required type="file" name="file" accept="image/*"></label>'+input('Подпись','caption','maxlength="65"')+'<p class="hint">Фотография сначала появится только у вас. Её можно передать коллеге или выложить на общую доску.</p>'+submit('Сохранить фотографию')+'</form>');}
function council(){
  const final=room.phase==='verdict',d=room.proposal,canDraft=room.me.active&&(!d||d.author===room.me.id&&editDraft);
  const title=final?'Вердикт редакции':'Общий совет';
  let content=heading(stage(),title,final?'Сформулируйте коллективную версию. Приложите исходники и объясните, что из них следует.':'Сравните находки вслух. Один из вас запишет вопрос, который редакция хочет проверить первым.');
  if(!room.me.active)return content+panel(button('Вернуться в партию','back','primary'));
  if(canDraft){
    const values=d?.form||{};
    const form=final?area('К какому выводу пришла редакция?','who')+area('Какое утверждение вы проверили?','lie',false)+area('Почему это произошло?','why',false)+area('Как это доказывают исходники?','proof',false):area('Что редакция хочет проверить первым?','text');
    content+=panel('<p class="kicker">'+(final?'Итоговый протокол':'Вопрос докладчика')+'</p><form class="form" data-form="propose" data-persist>'+form+refChecks(room.board,d?.refs||[])+(clarify?'<p class="hint">'+escape(clarify)+'</p><label><input type="checkbox" name="keep" value="yes"> Оставить вопрос в этой формулировке</label>':'')+submit('Показать команде')+'</form><p class="meta">Улика пока на чужом телефоне? Владелец может передать исходник на общую доску.</p>');
  }else if(d){
    content+=panel('<p class="kicker">'+escape(who(d.author))+' / Предложено к отправке</p><h2>'+escape(d.text)+'</h2>'+(d.form?['lie','why','proof'].filter(k=>d.form[k]).map(k=>paragraphs(d.form[k])).join(''):'')+sourceButtons(d.refs)+'<p class="meta">Подтвердили '+d.yes+' из '+room.voters+(room.mode==='duo'?' живых участников':' участников')+'.</p>'+
    (d.mine===null?'<div class="row">'+button('Подтвердить текст','yes','primary',d.id)+button('Вернуть на обсуждение','no','secondary',d.id)+'</div>':'<p class="status">'+(d.mine?'Вы подтвердили текст':'Вы вернули текст на обсуждение')+'</p>')+(d.author===room.me.id?button('Изменить формулировку','edit','quiet'):''));
  }
  return content;
}
function result(){
  const r=room.result||{};
  return heading('Протокол закрыт',r.title||'Итог партии')+
  '<div class="two">'+panel('<p class="kicker">Общий результат</p><h2>'+(r.points==null?'Без итогового балла':r.points+' из 10')+'</h2>'+list((r.reasons||[]).map(escape))+(r.checks||[]).map(c=>'<div class="between record"><span>'+escape(c.label)+'</span><strong>'+escape(c.points)+' / '+escape(c.max)+'</strong></div>').join('')+
  (r.form?'<details><summary>Что подала команда</summary>'+['who','lie','why','proof'].filter(k=>r.form[k]).map(k=>paragraphs(r.form[k])).join('')+sourceButtons(r.form.refs||[])+'</details>':'')+
  '<details><summary>Разобрать открытое дело</summary><p>В первом дубле за столом сидят Инга и Лев. В решающий момент на карточке «АЛЯ», а во втором дубле в портретной камере сидят Егор и Лев. Общий непрерывный план оставляет рядом с Верой третьего гостя — Ингу. Её голос в чтении воспроизводился с первой записи.</p></details>')+
  panel('<h2>Личные задачи</h2>'+(room.personal||[]).map(x=>'<article class="record"><h3>'+escape(x.name)+' · '+escape(x.role)+'</h3>'+paragraphs(x.goal)+'<p class="meta">'+escape(x.status)+'</p></article>').join('')+button('На стартовую страницу','home','secondary'))+'</div>';
}
function draw(){
  if(!room){app.innerHTML=home();return;}
  topbar.innerHTML='<span>'+escape(code)+'</span><span class="tag">'+escape(room.me.name)+'</span>';
  let body=room.phase==='lobby'?lobby():view?.kind==='doc'?documentView(view.id):view?.kind==='share'?sharing():view?.kind==='ask'?archiveAsk():view?.kind==='upload'?uploadView():
    tab==='board'?dossier():tab==='role'?profile():room.phase==='done'?result():!room.me.intro?introduction():room.phase==='round'?task():council();
  app.innerHTML=(room.phase==='lobby'?'':tabnav())+(offline?'<p class="error" role="status">Связь прервалась. Черновики хранятся на этом устройстве.</p>':'')+(queues().length?'<p class="status">Ожидает отправки: '+queues().length+'</p>':'')+(noteMsg?'<p class="status" role="status">'+escape(noteMsg)+'</p>':'')+body;
  restoreForms();
  if(editDraft&&room.proposal&&app.querySelector('[data-form="propose"]')){const f=app.querySelector('[data-form="propose"]');for(const [k,v] of Object.entries(room.proposal.form??{text:room.proposal.text})){const el=f.elements.namedItem(k);if(el?.tagName==='TEXTAREA'&&!el.value)el.value=v;}}
  if(view?.kind==='doc'&&room.docs[view.id]?.photo)showPhoto(view.id);
}
async function showPhoto(id){try{const k=code+':'+id;if(!cachePhoto.has(k)){const response=await apiFetch(roomsUrl('/photo/'+id),{headers:{Authorization:'Bearer '+token}});if(!response.ok)throw Error();cachePhoto.set(k,URL.createObjectURL(await response.blob()));}const el=document.querySelector('#uploaded-image');if(el&&view?.id===id)el.src=cachePhoto.get(k);}catch{notify('Не удалось загрузить фото. Откройте его ещё раз.');}}
async function makeJPEG(file){
  if(!file?.size)throw Error('Выберите изображение.');if(file.size>35e6)throw Error('Выберите фотографию меньше 35 МБ.');
  const url=URL.createObjectURL(file);let img;
  try{img=new Image();img.src=url;await img.decode();let ratio=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight));
    for(let i=0;i<4;i++){const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*ratio));c.height=Math.max(1,Math.round(img.naturalHeight*ratio));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);const blob=await new Promise(ok=>c.toBlob(ok,'image/jpeg',.78));if(blob&&blob.size<=700000)return blob;ratio*=.65;}throw Error();
  }catch{throw Error('Не удалось прочитать фотографию. Подойдёт JPEG или PNG.');}finally{URL.revokeObjectURL(url);}
}
function changeView(kind,id,more={}){view=kind?{kind,id,...more}:null;clarify='';noteMsg='';draw();scrollTo(0,0);}
async function admit(mode,data){
  const dest=mode==='create'?'':mode==='quick'?quickCode:String(data.code??'').trim().toUpperCase();if(mode!=='create'&&!/^[A-Z2-9]{6}$/.test(dest))throw Error('Код комнаты состоит из шести латинских букв и цифр.');
  const k='claim:'+mode+':'+dest+':'+String(data.name||data.recovery||'').trim();let claim=store(k)||hex();store(k,claim);
  const v=await post(mode==='create'?'/api/rooms':mode==='quick'?'/api/rehearsals/'+dest:'/api/rooms/'+dest+'/'+(mode==='restore'?'restore':'join'),{...data,claim});
  setRoom(v.room);token=claim;store('access:'+code,token);store('last',code);store(k,null);
  const u=new URL(location.href);u.searchParams.delete('duo');u.searchParams.set('room',code);history.replaceState(null,'',u);homeError='';view=null;tab='main';scrollTo(0,0);
}
const clearDraft=k=>store('draft:'+k,null);
app.addEventListener('submit',async e=>{
  const f=e.target.closest('form[data-form]');if(!f)return;e.preventDefault();if(pending)return;
  const values=Object.fromEntries(new FormData(f)),mode=f.dataset.form,key=keyForm(f);pending=true;const sender=e.submitter;if(sender)sender.disabled=true;
  try{
    if(['quick','create','join','restore'].includes(mode))await admit(mode,values);
    if(mode==='search'){query=String(values.q||'');}
    if(mode==='note'){const v=await action({type:'note',text:values.text,refs:[values.ref],round:room.round},{queue:true});clearDraft(key);noteMsg=v.queued?'Запись пока на этом устройстве.':'Версия записана. Она доступна в вашем досье.';}
    if(mode==='share'){const v=await action({type:'share',to:values.to,text:values.text||'',note:view.note,refs:[values.ref]},{queue:true});clearDraft(key);noteMsg=v.queued?'Передача ожидает связи.':values.to==='board'?'Опубликовано на общей доске.':'Доставлено · '+who(values.to);view=null;tab='main';}
    if(mode==='ask'){const v=await action({type:'ask',text:values.text,refs:[values.ref],round:room.round});if(v.clarify)clarify=v.clarify;else{clearDraft(key);view=null;noteMsg='Ответ архива сохранён во входящих.';}}
    if(mode==='propose'){const refs=new FormData(f).getAll('refs');const v=await action({type:'propose',...values,refs,keep:values.keep==='yes'});if(v.clarify)clarify=v.clarify;else{clearDraft(key);editDraft=false;clarify='';noteMsg='Текст передан участникам для подтверждения.';}}
    if(mode==='upload'){const blob=await makeJPEG(values.file);const v=await req(roomsUrl('/photo?caption='+encodeURIComponent(values.caption||'')),{method:'POST',headers:{'Content-Type':'image/jpeg','X-Action-Id':hex()},body:blob});setRoom(v.room);view={kind:'doc',id:v.photoId};noteMsg='Фото сохранено в вашем досье.';}
    draw();
  }catch(err){if(!room){homeError=err.message;const l=f.querySelector('.error');if(l)l.remove();const p=document.createElement('p');p.className='error';p.textContent=homeError;f.append(p);}notify(err.message);if(room)await sync();}finally{pending=false;if(sender)sender.disabled=false;}
});
app.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]');if(!el||pending)return;const k=el.dataset.act,v=el.dataset.val||'';
  if(k==='home'){room=null;token='';code='';homeScreen='home';homeError='';history.replaceState(null,'',location.pathname);draw();scrollTo(0,0);return;}
  if(['create','join','restore'].includes(k)){homeScreen=k;homeError='';draw();scrollTo(0,0);return;}
  if(k==='resume'){location.href=location.pathname+'?room='+encodeURIComponent(v);return;}
  if(k==='tab'){tab=v;changeView(null);return;}
  if(k==='doc'||k==='share'||k==='ask'||k==='upload'){changeView(k,v);return;}
  if(k==='note-share'){const n=room.me.notes.find(x=>x.id===v);changeView('share',n.refs[0],{note:v});return;}
  if(k==='close'){changeView(null);return;}
  if(k==='edit'){editDraft=true;noteMsg='';draw();return;}
  if(k==='copy'){try{await navigator.clipboard.writeText(invite());notify('Ссылка скопирована.');}catch{const l=app.querySelector('[data-link]');l.focus();l.select();notify('Ссылка выделена. Её можно скопировать.');}return;}
  pending=true;el.disabled=true;const before=room.phase;try{
    if(['start','intro','ready','away','back','goal'].includes(k))await action({type:k,round:room.round,done:k==='goal'?!room.me.goalClaim:undefined});
    if(k==='yes'||k==='no')await action({type:'vote',draft:v,yes:k==='yes'});
    noteMsg='';view=null;if(k==='intro'||before!==room.phase||k==='start'){tab='main';scrollTo(0,0);}draw();
  }catch(err){notify(err.message);}finally{pending=false;el.disabled=false;}
});
apiFetch('/api/connect',{cache:'no-store'}).then(r=>r.json()).then(v=>{if(v.origin)inviteOrigin=v.origin;if(room?.phase==='lobby')draw();}).catch(()=>{});
if(code&&token)sync(true);else draw();

