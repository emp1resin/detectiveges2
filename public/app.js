'use strict';
const app=document.querySelector('#app'),topbar=document.querySelector('#top'),toast=document.querySelector('#toast');
const args=new URLSearchParams(location.search);
const requestedDuo=(args.get('duo')||'').trim().toUpperCase();
const quickCode=/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(requestedDuo)?requestedDuo:'';
const apiFetch=(path,options)=>globalThis.questFetch?globalThis.questFetch(path,options):fetch(path,options);
const storagePrefix=globalThis.questStoragePrefix||'perek2:';
const store=(k,v)=>{try{if(v===undefined)return localStorage.getItem(storagePrefix+k);if(v===null)localStorage.removeItem(storagePrefix+k);else localStorage.setItem(storagePrefix+k,v);return true;}catch{return v===undefined?null:false;}};
const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paragraphs=s=>String(s??'').split(/\n+/).filter(Boolean).map(x=>'<p>'+escape(x)+'</p>').join('');
const button=(txt,key,cl='secondary',val='',extra='')=>'<button type="button" class="'+cl+'" data-act="'+key+'" data-val="'+escape(val)+'" '+extra+'>'+escape(txt)+'</button>';
const submit=(t,cl='primary')=>'<button class="'+cl+'" type="submit">'+escape(t)+'</button>';
const heading=(eyebrow,title,desc='')=>'<header class="stack"><p class="kicker">'+escape(eyebrow)+'</p><h1>'+escape(title)+'</h1>'+(desc?'<p class="lede">'+escape(desc)+'</p>':'')+'</header>';
const panel=(s,cl='')=>'<section class="panel stack '+cl+'">'+s+'</section>';
const input=(label,name,opts='')=>'<label class="field">'+escape(label)+'<input name="'+name+'" '+opts+'></label>';
const area=(label,name,required=true,limit=name==='proof'?1700:900)=>'<label class="field">'+escape(label)+'<textarea name="'+name+'" rows="3" '+(required?'required ':'')+'maxlength="'+limit+'"></textarea></label>';
const list=vals=>'<ul class="list">'+vals.map(x=>'<li>'+x+'</li>').join('')+'</ul>';
let room=null,code=(args.get('room')||quickCode).trim().toUpperCase(),token=code?store('access:'+code):'',homeScreen=quickCode?'quick':code?'join':'home',tab='main',view=null,pending=false,query='',inviteOrigin=location.origin,homeError='',noteMsg='',editDraft=false,clarify='',lastPoll=0,offline=false,syncBusy=false,needPaint=false;
const cachePhoto=new Map();let noticeTimer,pollController,paintedScreen='',photoDraft=null,photoOwner='',photoDB,photoPreparation;
let viewTrail=[],returnRequest=null;
const requestProgress=document.querySelector('#request-progress');
let pendingTab='',progressTimer,lockedButtons=[];
function beginRequest(){
  pending=true;
  app.setAttribute('aria-busy','true');
  lockedButtons=Array.from(app.querySelectorAll('button:enabled:not([data-act="tab"])'));
  for(const control of lockedButtons)control.disabled=true;
  requestProgress.textContent='Ждём ответа комнаты…';
  progressTimer=setTimeout(()=>{requestProgress.hidden=false;},400);
}
function endRequest(){
  pending=false;
  clearTimeout(progressTimer);requestProgress.hidden=true;
  app.removeAttribute('aria-busy');
  for(const control of lockedButtons)if(control.isConnected)control.disabled=false;
  lockedButtons=[];
  const next=pendingTab;pendingTab='';
  if(next&&room&&room.phase!=='lobby'){tab=next;changeView(null);}
}
function notify(s){toast.textContent=s;toast.className='notice';clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{toast.textContent='';toast.className='';},4400);}
const person=id=>room?.players.find(p=>p.id===id);
const who=id=>id==='archive'?'Архив дела':person(id)?.name||'Команда';
const stage=()=>room.phase==='lobby'?'Сбор игроков':room.phase==='verdict'?'Общий вердикт':room.phase==='done'?'Разбор дела':(room.phase==='council'?'Совет ':'Раунд ')+room.round;
function legacyKey(f){return (code||'start')+':'+(room?.round||0)+':'+f.dataset.form+':'+(view?.id||'');}
function keyForm(f){return legacyKey(f)+':'+(room?.me.id||'')+':'+(view?.note||view?.replyId||'');}
function saveForm(f){if(!f?.hasAttribute('data-persist'))return;const obj={};for(const e of f.elements){if(!e.name||e.type==='file')continue;if(e.type==='checkbox'){if(!obj[e.name])obj[e.name]=[];if(e.checked)obj[e.name].push(e.value);}else obj[e.name]=e.value;}store('draft:'+keyForm(f),JSON.stringify(obj));}
function restoreForms(){for(const f of app.querySelectorAll('form[data-persist]')){try{const key='draft:'+keyForm(f);let saved=store(key);const obj=JSON.parse(saved||'null');if(!obj)continue;for(const e of f.elements){if(!e.name||!(e.name in obj)||e.type==='file')continue;if(e.type==='checkbox')e.checked=obj[e.name].includes(e.value);else if(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===obj[e.name]))e.value=obj[e.name];}}catch{}}}
app.addEventListener('input',e=>saveForm(e.target.form));app.addEventListener('change',e=>saveForm(e.target.form));
function roomsUrl(s=''){return '/api/rooms/'+code+s;}
function invite(){const u=new URL(location.pathname,inviteOrigin);u.searchParams.set('room',code);return u.href;}
async function req(path,options={}){
  const headers=new Headers(options.headers||{});if(token)headers.set('Authorization','Bearer '+token);
  let response;try{response=await apiFetch(path,{...options,headers,cache:'no-store'});}catch(cause){if(options.signal?.aborted)throw cause;const e=new Error(cause.roomMessage||'Нет связи с комнатой. Проверьте подключение и повторите.');e.net=true;throw e;}
  if(response.status===204)return null;
  let v;try{v=await response.json();}catch{throw new Error('Вместо комнаты получена страница входа или ответ сети. Откройте ссылку заново.');}
  if(!response.ok){const e=new Error(v.error||'Комната не приняла запрос.');e.status=response.status;throw e;}return v;
}
const post=(path,b)=>req(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
function setRoom(next){
  if(room?.code===next.code&&room.me.id===next.me.id&&room.rev>next.rev)return;
  const old=room;room=next;code=room.code;offline=false;
  if(old&&(old.phase!==room.phase||old.round!==room.round)){
    const reading=tab==='board'&&(!view||['doc','compare'].includes(view.kind));
    if(reading&&room.phase!=='done')notify(stage()+'. Материалы остаются открыты.');
    else {view=null;viewTrail=[];tab='main';scrollTo(0,0);}
    clarify='';editDraft=false;noteMsg='';
  }
  if(!old)restoreNavigation();
}
function queues(){try{return JSON.parse(store('queue:'+code+':'+token)||'[]');}catch{return [];}}
function putQueue(q){return store('queue:'+code+':'+token,JSON.stringify(q));}
async function action(b,{queue=false}={}){
  const body={...b,requestId:b.requestId||hex()};let v;
  try{v=await post(roomsUrl('/action'),body);}catch(e){if(queue&&e.net){const q=queues();q.push(body);if(!putQueue(q))throw Error('На устройстве не удалось сохранить запись. Оставьте форму открытой и отправьте ещё раз при подключении.');offline=true;notify('Сохранено на этом устройстве. Ожидает отправки.');return {queued:true};}throw e;}
  setRoom(v.room);return v;
}
async function sync(force=false){
  if(!token||!code||pending||syncBusy)return;syncBusy=true;
  const controller=new AbortController();pollController=controller;
  try{
    for(const entry of queues()){
      try{const a=await post(roomsUrl('/action'),entry);setRoom(a.room);}
      catch(e){
        if(e.status!==409&&e.status!==400)throw e;
        const key='unsent:'+code+':'+token;
        const failed=JSON.parse(store(key)||'[]');
        if(!failed.some(x=>x.requestId===entry.requestId))store(key,JSON.stringify([...failed,{...entry,error:e.message}]));
        notify('Эта запись не отправлена. Она сохранена в вашем досье.');
      }
      putQueue(queues().filter(item=>item.requestId!==entry.requestId));needPaint=true;
    }
    if(controller.signal.aborted)return;
    const v=await req(roomsUrl()+(room&&!force?'?since='+room.rev:''),{signal:controller.signal});
    if(controller.signal.aborted)return;
    const wasOffline=offline;offline=false;lastPoll=Date.now();
    if(v){const old=room;setRoom(v.room);const changedStage=old&&(old.phase!==room.phase||old.round!==room.round);const newProposal=old&&old.proposal?.id!==room.proposal?.id;needPaint=true;if(changedStage||newProposal)force=true;}
    if(wasOffline)needPaint=true;
    const editing=document.activeElement?.matches('input:not([readonly]):not(:disabled), textarea:not([readonly]):not(:disabled), select:not(:disabled)');
    const writing=editing||app.querySelector('input[type="file"]')?.files.length||[...document.querySelectorAll('audio')].some(a=>!a.paused);
    if((needPaint||force)&&(!writing||force)){draw();needPaint=false;}
  }catch(e){if(controller.signal.aborted)return;if(e.status===403||e.status===404){if(store('access:'+code)===token)store('access:'+code,null);token='';room=null;homeScreen='join';homeError=e.message;draw();}else if(!offline){offline=true;if(!room)homeError=e.message;draw();}}finally{pollController=null;syncBusy=false;}
}
addEventListener('online',()=>sync(true));addEventListener('offline',()=>{offline=true;draw();});
addEventListener('pagehide',()=>pollController?.abort());
addEventListener('pageshow',e=>{if(e.persisted)sync(true);});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pollController?.abort();else sync();});
setInterval(()=>{if(!document.hidden)sync();},1500);
function briefRules() {
  return '<ol class="rules"><li>Назовите имя и профессию своего персонажа. Что рассказать о прошлом, решаете вы.</li><li>В каждом из трёх раундов у вас разные задания. Рассмотрите улику, поговорите с напарником и сохраните своё наблюдение. Любую находку можно снова открыть в досье.</li><li>После первых двух раундов решите вместе, что спросить у архива. Один игрок записывает вопрос, остальные читают его и подтверждают.</li><li>В конце назовите виновного и покажите, как улики это доказывают. Если доказательств мало, дело можно оставить открытым.</li></ol>';
}
function cover(form){
  return '<section class="entry game-entry"><h1>Детективная игра</h1>'+form+'</section>';
}
function home(){
  topbar.textContent='';
  const name=input('Ваше имя','name','required maxlength="32" autocomplete="given-name"');
  const error=homeError?'<p role="alert" class="error">'+escape(homeError)+'</p>':'';
  if(homeScreen==='return'){
    const saved=returnRequest;
    return '<div class="entry">'+heading('Возврат в комнату','Помощь организатора',saved?'Покажите организатору код ниже. После его подтверждения на этом устройстве снова откроется ваша роль.':'Введите имя, с которым вы уже играли. Организатор сможет подтвердить возвращение, пока вы рядом.')+
      panel('<form class="form" data-form="return">'+input('Код комнаты','code','required maxlength="6" autocapitalize="characters" spellcheck="false" value="'+escape(saved?.code||code)+'" '+(saved?'readonly':''))+input('Имя в этой комнате','name','required maxlength="32" value="'+escape(saved?.name||'')+'" '+(saved?'readonly':''))+
      (saved?'<p class="meta">Код подтверждения для организатора</p><p class="roomcode">'+escape(saved.pairing)+'</p>':'')+submit(saved?'Проверить подтверждение':'Получить код подтверждения')+error+'</form>'+(saved?button('Получить код заново','renew-return','quiet'):'')+button('К обычному входу','join','quiet'))+'</div>';
  }
  if(homeScreen==='join'&&args.get('room')&&code){
    const entrance='<form class="form" data-form="join">'+(homeError?input('Код комнаты','code','required maxlength="6" value="'+escape(code)+'"'):'<input type="hidden" name="code" value="'+escape(code)+'">')+name+submit('Присоединиться')+error+'</form><p class="meta">Приглашение в комнату '+escape(code)+'</p>'+button('Вернуть свою роль','restore','quiet');
    return cover(entrance,false);
  }
  if(homeScreen==='quick'){
    return cover('<form class="form" data-form="quick">'+name+submit('Войти в комнату')+error+'</form><p class="meta">Откройте эту же ссылку на втором телефоне.</p>'+button('Вернуть свою роль','restore','quiet'),true);
  }
  if(homeScreen==='home'){
    const last=store('last');
    return cover('<div class="row">'+button('Создать комнату','create','primary')+button('Войти по коду','join')+'</div><p class="meta">Для двоих дома или компании из 7–10 человек в ГЭС‑2.</p>'+(last&&store('access:'+last)?button('Вернуться в комнату '+last,'resume','quiet',last):''),false);
  }
  const create=homeScreen==='create',recover=homeScreen==='restore';
  return '<div class="entry">'+heading('ГЭС‑2',create?'Создать комнату':recover?'Вернуть свою роль':'Войти в комнату',recover?'Введите код комнаты и личный код из раздела «Моя роль» на прежнем устройстве. После входа здесь откроется ваше досье.':create?'Каждому понадобится свой телефон или браузер.':'На каждом устройстве укажите имя того, кто будет с него играть.')+
    panel('<form class="form" data-form="'+homeScreen+'">'+(create?'':input('Код комнаты','code','required maxlength="6" autocapitalize="characters" spellcheck="false" value="'+escape(code)+'"'))+
    (recover?input('Личный код восстановления','recovery','required autocomplete="off" autocapitalize="characters" maxlength="16"'):name)+
    (create?'<label class="field">Как будете играть?<select name="mode"><option value="duo">Вдвоём</option><option value="company">Всей компанией</option></select></label><label class="field">Сколько ролей в деле?<select name="size">'+[7,8,9,10].map(n=>'<option>'+n+'</option>').join('')+'</select></label><p class="meta">В игре вдвоём за остальных персонажей отвечает архив. Решения принимаете вы двое.</p>':'')+
    submit(create?'Открыть комнату':recover?'Восстановить роль':'Войти')+error+'</form>'+(!create&&!recover?button('Вернуть свою роль','restore','quiet'):'')+(recover?button('Помощь организатора','return','secondary'):'')+button('Назад','home','quiet'))+'</div>';
}
function lobby(){
  const target=room.mode==='duo'?2:room.size, filled=room.players.length===target, host=room.host===room.me.id;
  const instruction=filled?(host?'Все на месте. Раздайте роли — у каждого откроется своя карточка.':'Все на месте. Дождитесь раздачи ролей на этом экране.'):(host?'Передайте приглашение остальным. Их имена появятся здесь после входа.':'Вы в комнате. Здесь появится ваша роль, когда организатор начнёт игру.');
  const controls=host?button(filled?'Раздать роли':'Ждём участников','start','primary','',filled?'':'disabled'):'';
  return heading('Комната '+code,'Участники игры',instruction)+'<div class="spread">'+
    panel('<p class="kicker">В комнате '+room.players.length+' из '+target+'</p><h2>Кто уже здесь</h2><ul class="roster">'+room.players.map(p=>'<li><span>'+escape(p.name)+(p.id===room.me.id?' · вы':'')+'</span>'+(p.id===room.host?'<small>организатор</small>':'')+'</li>').join('')+'</ul>'+(room.mode==='company'?'<p class="meta">С раздачи ролей начнётся отсчёт. На 80-й минуте откроется вердикт. К 87-й минуте команде нужно утвердить протокол.</p>':'')+controls+assistReturn(),'lead-panel')+
    panel('<h2>Приглашение</h2><label class="field">'+(room.mode==='duo'?'Ссылка для второго устройства':'Ссылка для участников')+'<input type="text" inputmode="url" readonly value="'+escape(invite())+'" data-link></label>'+button('Скопировать ссылку','copy','secondary')+'<p class="meta">Код входа <strong class="code">'+escape(code)+'</strong>. '+(room.mode==='duo'?'Остальные роли ведёт игра: '+(room.size-2)+'.':'На каждом устройстве — одна роль.')+'</p>'+(globalThis.questFetch?'<p class="meta">Можно закрыть вкладку и вернуться по приглашению.</p>':'')+recoveryDetails(),'sidebar')+'</div>';
}
function tabnav(){
  const tabs=[['main',room.phase==='done'?'Итог':'Мой ход'],['board','Досье'],['role','Моя роль']];
  return '<nav class="tabs" aria-label="Игра">'+tabs.map(([id,label])=>button(label,'tab','tab '+(tab===id?'selected':''),id,'aria-pressed="'+(tab===id)+'"')).join('')+'</nav>';
}
const yearForms=new Intl.PluralRules('ru');
function ageOf(n){return n+' '+({one:'год',few:'года',many:'лет',other:'лет'}[yearForms.select(n)]);}
const titleOf=id=>room.docs[id]?.title||'Материал';
function sourceButtons(ids){
  return '<div class="sources">'+ids.filter(id=>room.docs[id]).map(id=>{
    const d=room.docs[id];
    const sound=d.audio||(room.voices||[]).some(v=>v.doc===id&&globalThis.questVoices?.[v.id]);
    const kind=d.kind+(sound?' · можно послушать':'');
    const number=(d.stamp||'').match(/^У\d+/u)?.[0];
    const mark=d.image?'<span class="source-shot" aria-hidden="true"></span>':'<span class="source-mark" aria-hidden="true">'+escape(number||(sound?'♪':d.photo?'Фото':'Лист'))+'</span>';
    return '<button type="button" class="source" data-act="doc" data-val="'+escape(id)+'" aria-label="'+escape(d.title+' · '+kind)+'">'+mark+'<span class="source-name">'+escape(d.title)+'</span><span class="source-kind">'+escape(kind)+'</span><span class="source-arrow" aria-hidden="true">↗</span></button>';
  }).join('')+'</div>';
}
function refSelect(ids,def){return '<label class="field">Материал<select name="ref">'+ids.filter(id=>room.docs[id]).map(id=>'<option value="'+escape(id)+'" '+(id===def?'selected':'')+'>'+escape(titleOf(id))+'</option>').join('')+'</select></label>';}
function refChecks(ids,selected=[],label='Приложения с общей доски'){return '<fieldset class="refchecks"><legend>'+escape(label)+'</legend>'+ids.map(id=>'<div class="protocol-source"><label><input type="checkbox" name="refs" value="'+escape(id)+'" '+(selected.includes(id)?'checked':'')+'> '+escape(titleOf(id))+'</label>'+button('Открыть','doc','quiet',id,'aria-label="Открыть материал '+escape(titleOf(id))+'"')+'</div>').join('')+'</fieldset>';}
function sceneAudio(id, fallback){
  const entry=globalThis.questVoices?.[id];
  const src=typeof entry==='string'?entry:entry?.src||fallback;
  if(!src)return '';
  const cue=room?.voices?.find(row=>row.id===id);
  const label=cue?cue.title+' · '+cue.actor:room?.docs?.[id]?.title||'Запись из досье';
  const number=cue?.id||(id==='veraTape'?'12':id==='levTape'?'14':null);
  if(!number||!room.voices.some(v=>v.id===number))return '';
  return '<audio class="audio" aria-label="'+escape(label)+'" preload="metadata" controls data-media="voice-'+escape(number)+'"></audio>';
}
function introduction(replay=false){
  const r=room.me.role;
  const sound=(id,title,line)=>'<section class="brief-record"><h3>'+title+'</h3>'+sceneAudio(id)+'<details data-fold="transcript-'+id+'"><summary>Прочитать текст</summary>'+paragraphs(line)+'</details></section>';
  const brief='<section class="witness-tapes stack"><h2>Что случилось на репетиции</h2><p>Утром несколько человек переслали Егору одни и те же снимки. Под ними стояло его имя.</p>'+
    sound('01','Рассказчик · гибель Веры',room.intro.narrator)+sound('02','Сообщение Егора',room.intro.egor)+'</section>';
  if(replay)return button('Назад','close','quiet')+heading('Дело о гибели Веры Ланской','Первые свидетельства')+brief;
  const role='<article class="role-intro"><p class="kicker">Ваша роль</p><h1>'+escape(r.name)+'</h1><p class="role-occupation">'+escape(r.job)+' · '+escape(ageOf(r.age))+'</p><blockquote>'+escape(r.intro)+'</blockquote>'+
    '<details data-fold="intro-private"><summary>Только вам · воспоминание и личное задание</summary>'+paragraphs(r.secret)+'<h3>Ваша задача</h3>'+paragraphs(r.goal)+'</details></article>';
  return '<div class="brief-layout"><div class="brief-lead">'+role+'<p class="meet-line">Представьтесь друг другу. Достаточно имени персонажа и того, кем он работал.</p>'+button('Открыть первое поручение','intro','primary')+'</div>'+brief+'</div><details class="fold" data-fold="rules"><summary>Как играть</summary>'+briefRules()+'</details>';
}
function messages(items,canReply=false){
  if(!items.length)return '<p class="meta">Здесь появятся переданные вам материалы и записи.</p>';
  return '<div class="thread">'+items.map(n=>'<article class="record stack"><p class="meta">'+escape(who(n.from))+' · Раунд '+n.round+'</p>'+(n.text?paragraphs(n.text):'')+sourceButtons(n.refs||[])+
    (canReply&&room.me.active&&room.phase!=='done'&&person(n.from)?.active?button('Ответить отправителю','reply-to','quiet',n.id):'')+'</article>').join('')+'</div>';
}
// Titles name the question on this player's assignment. They contain no answer.
const taskTitles={
  'Ася':['Что попало в каждую камеру?','Выполнили ли просьбу Веры?','Который час был в студии?'],
  'Тимур':['Что слышно в двух записях?','С какой секунды искать звук?','Когда прозвучал крик?'],
  'Надя':['О чём спрашивали Льва?','Кому предназначались деньги?','Чьё это время — часов или камеры?'],
  'Миша':['Кого видно за монитором?','Что осталось за краем кадра?','Что обрезали на снимке Веры?'],
  'Лада':['О чём ещё спросить свидетеля?','За что расписался Егор?','Чем проверить слова свидетеля?'],
  'Давид':['Что закрыто сгибом расписки?','Кому перечислили деньги?','Речь об одном платеже или о двух?'],
  'Рая':['Что семье до сих пор не объяснили?','Что ответить Егору?','Кто распорядился деньгами?'],
  'Пётр':['Что разрешил Егор своей подписью?','Можно ли снова напечатать портрет?','Что именно подписал Егор?'],
  'Женя':['Кого вы узнали без подписи?','Как найти целый кадр?','В каком дубле появился этот кадр?'],
  'Костя':['Как подписать эти два снимка?','Какой кадр попросить у архива?','За какие имена вы можете поручиться?']
};
function progressLine(){
  const n=room.round||1;
  return '<div class="round-progress" aria-label="Раунд '+n+' из 3">'+[1,2,3].map(i=>'<span class="'+(i<n?'finished':i===n?'current':'')+'"></span>').join('')+'</div>';
}
function readiness(){
  const waiting=room.players.filter(p=>p.active&&!p.bot&&!p.ready);
  return '<div class="status ready-state" role="status"><strong>Ваш ход принят.</strong> '+(waiting.length?(waiting.length===1?'Свой ход заканчивает ':'Свой ход заканчивают ')+waiting.map(p=>escape(p.name)).join(', ')+'.':'Все участники отметились.')+'</div>';
}
function teamList(){
  const others=room.players.filter(p=>p.id!==room.me.id);
  return '<details data-fold="team"><summary>Игроки и их профессии</summary><ul class="roster">'+others.map(p=>'<li><span><strong>'+escape(p.name)+'</strong><br>'+escape(p.role.job)+'</span><small>'+(p.bot?'роль ведёт игра':!p.active?'на паузе':'')+'</small></li>').join('')+'</ul></details>';
}
function handedOver(jobs){
  return jobs.map(t=>'<article class="record stack">'+(t.ownerName?'<h3>'+escape(t.ownerName)+'</h3>':'')+'<p class="meta">'+escape(t.zone)+'</p>'+paragraphs(t.prompt)+
    (t.onSite||t.alternative?'<details><summary>Как провести сверку</summary>'+paragraphs(t.onSite)+paragraphs(t.alternative)+'</details>':'')+'</article>').join('');
}
function printPage(d){
  const mirrored=d.printSide==='A';
  return '<figure class="print-proof"><div class="print-photo"><img data-media="prospekt" alt="'+
    (mirrored?'Оттиск А. Слева от окна лестничный марш, справа зелёный кран.':'Оттиск Б. Слева от окна зелёный кран, справа лестничный марш.')+
    '"'+(mirrored?' class="print-reversed"':'')+'></div><figcaption><strong>'+escape(d.stamp)+'</strong><span>Строка под семейным портретом</span>«'+escape(d.credit)+'»</figcaption></figure>';
}
function printAttribution(){
  const source=room.phase==='done'?' <a href="https://commons.wikimedia.org/wiki/File:GES-2_04.jpg" target="_blank" rel="noopener">Оригинал фотографии</a>.':'';
  return '<details data-fold="print-credits"><summary>Об этих материалах</summary><p>Письма, макеты и вечер памяти придуманы для игры. Фото интерьера — <a href="https://www.mos.ru/" target="_blank" rel="noopener">Mos.ru</a>, 2021, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Снимок кадрирован; один вариант отражён.'+source+'</p></details>';
}
function printAssignment(m){
  const witness=m.printWork.seat==='witness',peer=person(m.printWork.peer);
  const own=m.notes.find(n=>n.round===1&&n.print);
  const other=room.boardNotes.find(n=>n.round===1&&n.from!==m.id&&n.refs?.some(ref=>['proofA','proofB','proofMail'].includes(ref)));
  const question=witness?'Какой оттиск совпадает с залом?':'Что именно разрешил Егор?';
  const introduction='<p>К вечеру памяти готовили буклет. Родным сказали, что Егор разрешил убрать имя матери из подписи к её портрету. Сохранились два оттиска одной страницы и ответ Егора.</p>';
  const partner=peer?.active?'<p class="partner"><span>В паре с вами</span><strong>'+escape(peer.name)+'</strong></p>':'<p>Напарник на паузе. Переданные материалы остались в вашем досье.</p>';
  const home=room.mode==='duo'?'<details data-fold="print-rehearsal"><summary>Проверяем дома</summary><p>Для домашней репетиции замените вид из зала контрольной фотографией. В очной партии сравните оттиски с самим Проспектом.</p><img class="photo" data-media="prospekt" alt="Контрольный вид в сторону полукруглого остекления. Кран слева, марш справа."></details>':'';
  const material=witness?'<p>На Проспекте повернитесь к полукруглому остеклению. Сверьте кран и белый лестничный марш с обоими оттисками. Как подписан портрет на той странице, которая совпала?</p>'+printPage(room.docs.proofA)+printPage(room.docs.proofB)+home+
    '<details data-fold="print-closed"><summary>Если с вашей точки не видно</summary><p>Останьтесь на доступной части Проспекта и сместитесь вдоль прохода так, чтобы различить обе детали. Если одна закрыта, сохраните, что удалось увидеть, и отметьте сомнение.</p></details>':
    '<p>У вас переписка, у напарника — оттиски. Найдите номер заказа в обоих источниках. Прочитайте ответ Егора и вместе установите, какая подпись осталась на согласованной странице.</p>'+evidenceBody('proofMail');
  const choice=witness?'<label class="field">Какой вид совпал?<select name="choice" required><option value="">Выберите после сверки</option><option value="proofA">Оттиск А</option><option value="proofB">Оттиск Б</option><option value="unknown">Пока установить не удалось</option></select></label>':'';
  const form='<form class="form" data-form="print" data-persist>'+choice+
    area(witness?'По каким деталям это видно?':'Как письмо связано с оттисками и что из него следует?','text',true,450)+submit(own?'Передать уточнение':'Передать на общую доску')+'</form>';
  const finding=other?'<section class="record"><h2>Запись напарника</h2>'+paragraphs(other.text)+sourceButtons(other.refs)+'</section>':'';
  const saved=own?'<section class="record"><h2>Ваша запись на общей доске</h2>'+paragraphs(own.text)+'</section>':'';
  const done=own?((peer?.active?'<input type="hidden" data-partner value="'+escape(peer.id)+'">':'')+button('Закончить ход','ready','primary')):'';
  return progressLine()+heading('Раунд 1 · Буклет вечера памяти',question)+introduction+partner+material+finding+saved+
    (own?'<details data-fold="print-edit"><summary>Уточнить наблюдение</summary>'+form+'</details>':form)+done+printAttribution();
}
function inspectionAssignment(m){
  const {seat,peer:peerId,ref,otherRef}=m.inspection;
  const field=seat==='witness',roof=room.round===2,peer=person(peerId);
  const own=m.notes.find(n=>n.round===room.round&&n.inspection);
  const other=room.boardNotes.find(n=>n.round===room.round&&n.refs?.includes(otherRef));
  const title=roof?(field?'К какому зданию относятся трубы?':'Можно ли датировать страницу по обложке?'):(field?'Как найти ту же секунду на другой камере?':'Какую полосу поднять из архива?');
  const lead=roof?'Вере прислали страницу без имени Али и сослались на папку первого выпуска. В 2013 году подпись уже выглядела так же?':'Спор о буклете объясняет, почему заподозрили Егора. Где он был, когда упала Вера? У вас записи двух камер. Найдите на них один и тот же момент.';
  const instruction=roof?(field?'У стойки информации найдите макет с набережной. Найдите на нём воду и фасад с высокими окнами. Сравните с фотографией, с какой стороны видны эти окна и к какому зданию относятся трубы за крышей. Передайте напарнику две детали, по которым узнали место.':'Возьмите у напарника номер листа и описание того, где стоят трубы. Сверьте номер с описью, а вид здания — с датой в хронике. Какой вывод о подписи под портретом вы готовы сообщить семье?'):(field?'Прочтите напарнику всё, что видно у края стола. Попросите его найти эту деталь в журнале. Какой кадр нужно сравнить с общим планом, чтобы узнать, кто сидел за столом?':'Узнайте, какая деталь видна на общей камере. Сверьтесь с журналом и решите, какую полосу запросить. Архив пришлёт выбранный кадр вам обоим.');
  const blocked=roof&&field?'<details data-fold="roof-alternative"><summary>'+(room.mode==='duo'?'Репетиция дома или макет недоступен':'Если с доступной стороны не видно')+'</summary><p>Можно записать, какую деталь вы не смогли увидеть. Для сверки дома или при закрытом обзоре есть описание здания: четыре воздухозаборные трубы стоят на бывшей электростанции, главный фасад которой выходит на Болотную набережную. Если воспользовались описанием, укажите это в ответе.</p></details>':'';
  const choice=!roof&&!field?'<label class="field">Какую полосу запросить?<select name="choice" required><option value="">Выберите после разговора</option><option value="first">Первый дубль</option><option value="second">Второй дубль</option><option value="both">Обе для сравнения</option></select></label>':'';
  const prompt=roof?(field?'Какие детали вы сопоставили?':'Что можно установить о дате листа?'):(field?'Какой признак связывает две записи?':'Почему вы запрашиваете эту полосу?');
  const form='<form class="form" data-form="inspection" data-persist>'+choice+area(prompt,'text',true,650)+submit(own?'Передать уточнение':choice?'Запросить и показать команде':'Передать на общую доску')+'</form>';
  const finding=other?'<section class="record"><h2>Запись напарника</h2>'+paragraphs(other.text)+sourceButtons(other.refs)+'</section>':'';
  const saved=own?'<section class="record"><h2>Ваша запись на общей доске</h2>'+paragraphs(own.text)+sourceButtons(own.refs.filter(id=>id!==ref))+'</section>':'';
  const done=own?((peer?.active?'<input type="hidden" data-partner value="'+escape(peer.id)+'">':'')+button('Закончить ход','ready','primary')):'';
  const prev=room.history.at(-1),answer=prev?'<details data-fold="inspection-council"><summary>Что ответил архив на совете</summary>'+paragraphs(prev.answer)+sourceButtons(prev.refs||[])+'</details>':'';
  const extra=m.takeover.length?'<details data-fold="inspection-cover"><summary>Поручение коллеги</summary>'+handedOver(m.takeover)+'</details>':'';
  const voices=(room.voices||[]).filter(v=>!v.doc&&Number(v.id)>=8&&Number(v.id)<=13&&roof);
  const ancillary='<details data-fold="inspection-role"><summary>Другие материалы вашей роли</summary>'+paragraphs(m.task.prompt)+sourceButtons(m.task.grant)+voiceRows(voices)+button('Запросить архив','ask','secondary',m.task.grant[0]||ref)+'</details>';
  return progressLine()+heading('Раунд '+room.round+' · '+(roof?'Архив семьи':'Камеры студии'),title)+paragraphs(lead)+
    (peer?.active?'<p class="partner"><span>В паре с вами</span><strong>'+escape(peer.name)+'</strong></p>':'<p>Проверьте переданные материалы в своём досье.</p>')+
    paragraphs(instruction)+evidenceBody(ref)+blocked+finding+saved+(own?'<details data-fold="inspection-edit"><summary>Уточнить наблюдение</summary>'+form+'</details>':form)+done+answer+ancillary+extra;
}
function task(){
  const m=room.me,job=m.task,docs=Object.keys(room.docs);
  if(!m.active)return heading(stage(),'Вы на паузе','Коллеги продолжают расследование. После возвращения откроется текущий ход.')+button('Вернуться в партию','back','primary');
  if(m.printWork&&!m.ready)return printAssignment(m);
  if(m.inspection&&!m.ready)return inspectionAssignment(m);
  const grants=(job?.grant||[]).filter(id=>room.docs[id]);
  const refs=grants.length?grants:room.board.filter(id=>room.docs[id]).slice(-2);
  const own=m.notes.filter(n=>n.round===room.round);
  const partner=job.partner?.name;
  const prompt='<div class="task-prompt"><h2>Моё поручение</h2>'+paragraphs(job.prompt)+'</div>';
  const place='<p class="location"><span>Где</span> '+escape(job.zone)+'</p>';
  const site=job.onSite?paragraphs(job.onSite):'';
  const fallback=job.alternative||'Сядьте рядом с коллегой и откройте материалы на двух экранах. Прочитайте друг другу по одной детали, затем проверьте, о каком моменте говорит каждый.';
  const companion=partner?'<p class="partner"><span>Ваш напарник</span><strong>'+escape(partner)+'</strong></p>':room.mode==='company'&&room.players.some(p=>p.active&&!p.bot&&p.id!==m.id)?'<p class="partner"><span>С кем</span>Выберите участника для сверки. Ориентируйтесь на его профессию.</p>':'';
  const materials=refs.length?'<div class="stack compact"><h3>Откройте для проверки</h3>'+sourceButtons(refs)+'</div>':'';
  const location=room.mode==='duo'?
    companion+materials+'<details data-fold="location"><summary>Если вы в ГЭС‑2</summary>'+place+site+paragraphs(fallback)+'</details>':
    companion+place+site+materials+'<details data-fold="location"><summary>Если место закрыто или занято</summary>'+paragraphs(fallback)+'</details>';
  const extra=m.takeover.length?'<section class="takeover"><h2>Поручение коллеги</h2>'+handedOver(m.takeover)+'</section>':'';
  const written=own.length?'<article class="record stack"><p class="meta">Ваша последняя запись</p><p>'+escape(own[0].text)+'</p>'+button('Поделиться этой записью','note-share','quiet',own[0].id)+'</article>':'';
  const logForm='<form class="form" data-form="note" data-persist>'+refSelect(docs,refs[0]||'collage')+area('Что вы заметили или хотите проверить?','text')+submit('Сохранить у себя',own.length?'secondary':'primary')+'</form>';
  const peers=room.players.filter(p=>!p.bot&&p.active&&p.id!==m.id);
  let partnerChoice='';
  if(room.cooperative&&own.length&&!m.ready&&peers.length){
    if(peers.length===1)partnerChoice='<p class="meta">Если вы уже поговорили, закончите ход. Напарник: '+escape(peers[0].name)+'.</p><input type="hidden" data-partner value="'+escape(peers[0].id)+'">';
    else partnerChoice='<label class="field">С кем вы сверились вслух?<select data-partner><option value="">Передали или получили улику в игре</option>'+peers.map(p=>'<option value="'+escape(p.id)+'">'+escape(p.name)+'</option>').join('')+'</select></label>';
  }
  const closeRound=m.ready?readiness():own.length?partnerChoice+button(room.cooperative?'Закончить ход':room.round===3?'Готов к вердикту':'Готов к совету','ready','primary'):'';
  const notePanel=panel('<h2>Ваш блокнот</h2>'+written+(m.ready?'':closeRound+logForm),'notes-sheet');
  const inbox=m.inbox.length?'<details data-fold="incoming"><summary>Входящие ('+m.inbox.length+')</summary>'+messages(m.inbox,true)+'</details>':'';
  const exchange='<section class="utility stack"><h2>Передать находку</h2><div class="row">'+button('Передать материал','share','secondary',refs[0]||'collage')+(room.round>1?button('Запросить архив','ask','secondary',refs[0]||'collage'):'')+'</div>'+inbox+teamList()+'</section>';
  const recentVoices=(room.voices||[]).filter(v=>!v.doc&&Number(v.id)>=8&&Number(v.id)<=13&&room.round===2);
  const prev=room.history.at(-1);
  const assignment=panel(prompt+location+extra,'lead-panel assignment');
  return progressLine()+heading('Раунд '+room.round+' из 3 · '+m.role.name,m.ready?'Вы закончили ход':(taskTitles[m.role.name]?.[room.round-1]||'Ваше поручение'))+
    (m.ready?readiness():'')+
    (prev?'<details class="archive-answer" data-fold="last-answer" open><summary>Ответ на вопрос совета</summary><blockquote>'+escape(prev.question)+'</blockquote>'+paragraphs(prev.answer)+sourceButtons(prev.refs||[])+'</details>':'')+
    (recentVoices.length?'<details class="archive-answer" data-fold="round-voices"><summary>Записи к этому ходу</summary>'+voiceRows(recentVoices)+'</details>':'')+
    '<div class="task-layout">'+(m.ready?'<details class="assignment" data-fold="completed-task"><summary>Завершённое поручение</summary>'+assignment+'</details>':assignment)+notePanel+exchange+'</div>';
}
function dossier(){
  const normalize=s=>String(s||'').toLocaleLowerCase('ru').replace(/ё/g,'е');
  const q=normalize(query.trim()),cues=room.voices||[];
  const matches=(...parts)=>parts.some(s=>normalize(s).includes(q));
  const found=Object.keys(room.docs).filter(id=>{
    const d=room.docs[id];
    return !q||matches(d.title,d.kind,d.stamp,d.body,...cues.filter(v=>v.doc===id).flatMap(v=>[v.actor,v.title,v.line]));
  });
  const m=room.me, editing=room.phase!=='done'&&m.active;
  const notes=m.notes.map(n=>'<article class="record stack"><p class="meta">Раунд '+n.round+'</p>'+paragraphs(n.text)+sourceButtons(n.refs)+(editing?button('Поделиться записью','note-share','quiet',n.id):'')+'</article>').join('');
  const history=room.history.map(h=>'<article class="record stack"><h3>Совет '+h.round+'</h3>'+paragraphs(h.question)+'<p class="meta">Ответ архива</p>'+paragraphs(h.answer)+sourceButtons(h.refs||[])+'</article>').join('');
  let failed=[];try{failed=JSON.parse(store('unsent:'+code+':'+token)||'[]');}catch{}
  const unsent=failed.length?'<details data-fold="unsent" open><summary>Остались на этом устройстве ('+failed.length+')</summary>'+failed.map(n=>'<article class="record stack">'+paragraphs(n.text||(n.note?m.notes.find(item=>item.id===n.note)?.text:'')||'Передача материала')+sourceButtons(n.refs||[])+'<p class="meta">'+escape(n.error)+'</p></article>').join('')+'</details>':'';
  const voices=cues.filter(v=>!v.doc&&!['01','02'].includes(v.id));
  const recordings=Object.keys(room.docs).filter(id=>room.docs[id].audio||cues.some(v=>v.doc===id));
  const personalFiles='<div class="file-index"><details data-fold="voices"><summary>Голоса и расшифровки</summary>'+button('Открыть вводную и сообщение Егора','brief','quiet')+sourceButtons(recordings)+voiceRows(voices)+'</details>'+
    '<details data-fold="inbox"><summary>Входящие ('+m.inbox.length+')</summary>'+messages(m.inbox,true)+'</details>'+
    '<details data-fold="my-notes"><summary>Мои записи ('+m.notes.length+')</summary>'+(notes||'<p class="meta">Первую запись можно сделать в разделе «Мой ход».</p>')+'</details>'+unsent+'</div>';
  let related='';
  if(q){
    for(const [label,items] of [['Мои записи',m.notes],['Входящие',m.inbox],['Записи на доске',room.boardNotes]]){
      const hits=items.filter(n=>matches(n.text,n.from?who(n.from):m.name,...(n.refs||[]).map(titleOf)));
      if(hits.length)related+='<section class="stack"><h3>'+label+'</h3>'+messages(hits.map(n=>({...n,from:n.from||m.id})))+'</section>';
    }
    const replies=room.history.filter(h=>matches(h.question,h.answer));
    if(replies.length)related+='<section class="stack"><h3>Вопросы советов</h3>'+replies.map(h=>'<article class="record">'+paragraphs(h.question)+paragraphs(h.answer)+'</article>').join('')+'</section>';
    const clips=voices.filter(v=>matches(v.actor,v.title,v.line));
    if(clips.length)related+='<section class="stack"><h3>Голоса и расшифровки</h3>'+voiceRows(clips)+'</section>';
    if(room.intro&&matches(room.intro.narrator,room.intro.egor))related+=button('Открыть вводную и сообщение Егора','brief','quiet');
  }
  return heading('Улики и записи','Досье')+
    '<div class="spread"><section class="stack archive-catalog"><div class="between"><h2>Все доступные улики</h2>'+(editing?button('Добавить фото','upload','secondary'):'')+'</div><form class="search-bar" data-form="search">'+input('Поиск по тексту и именам','q','type="search" value="'+escape(query)+'"')+submit('Найти','secondary')+'</form>'+
    (q?button('Сбросить поиск','search-clear','quiet'):personalFiles)+sourceButtons(found)+related+(q&&!found.length&&!related?'<p>Совпадений нет.</p>':'')+'</section>'+
    panel('<h2>Общая доска</h2><p class="meta">Здесь улики, которые видят все. Отсюда их можно приложить к вашей версии.</p>'+sourceButtons(room.board)+(room.boardNotes.length?'<details data-fold="shared"><summary>Записи на доске ('+room.boardNotes.length+')</summary>'+messages(room.boardNotes)+'</details>':'')+(history?'<details data-fold="history"><summary>Вопросы прошлых советов</summary>'+history+'</details>':''),'sidebar')+'</div>';
}
function recoveryDetails(){
  return '<details data-fold="recovery"><summary>Личный код для смены устройства</summary><p>Запишите этот код. На другом устройстве откройте приглашение, выберите «Вернуть свою роль» и введите его вместе с кодом комнаты.</p><p class="roomcode">'+escape(room.me.recovery)+'</p><p class="meta">По этому коду можно открыть ваше личное досье. Храните его у себя.</p></details>';
}
function assistReturn(){
  const people=room.players.filter(p=>!p.bot&&p.id!==room.me.id);
  if(room.host!==room.me.id||!people.length)return '';
  return '<details data-fold="return"><summary>Помочь вернуть роль</summary><p>На новом телефоне коллега выбирает «Вернуть свою роль», затем «Помощь организатора». Сверьте его имя и код на экране.</p><form class="form" data-form="approve-return"><label class="field">Кто возвращается?<select name="player" required><option value="">Выберите участника</option>'+people.map(p=>'<option value="'+escape(p.id)+'">'+escape(p.name)+'</option>').join('')+'</select></label>'+input('Код с нового телефона','pairing','required maxlength="8" autocapitalize="characters" autocomplete="off" spellcheck="false"')+submit('Подтвердить возвращение','secondary')+'</form></details>';
}
function profile(){
  const m=room.me,r=m.role,live=room.phase!=='done';
  const firstCouncil=room.history.find(h=>h.round===1);
  const goalStatus=r.goalByCouncil?(firstCouncil?(firstCouncil.branch==='family'?'Первым совет запросил расписку. Ваша задача выполнена.':'Совет начал с другого вопроса.'):'Результат определит вопрос, который команда утвердит на первом совете.'):(m.goalClaim?'Вы отметили задачу выполненной.':'После финала команда увидит задачи и отметки участников.');
  const replacements=room.players.filter(p=>p.id!==m.id&&p.active&&!p.bot);
  const allowCover=live&&(m.canCover||room.canCover)&&replacements.length;
  const organize=allowCover?'<details data-fold="organizer"><summary>Если участник ушёл</summary><p>Если у коллеги есть доступ к своему телефону, он сам может отметить паузу в «Моей роли». Если доступа уже нет, выберите его имя.</p><div class="list">'+replacements.map(p=>button(p.name+' · передать поручение','cover-confirm','secondary',p.id)).join('')+'</div></details>':'';
  return heading(m.name+' · Моя роль',r.name,ageOf(r.age)+' · '+r.job)+'<div class="spread">'+
    panel('<h2>Что можно рассказать</h2><blockquote class="quote">'+escape(r.intro)+'</blockquote><h3>Личное воспоминание</h3>'+paragraphs(r.secret),'role-sheet')+
    panel('<h2>Личная задача</h2>'+paragraphs(r.goal)+(live&&m.active&&!r.goalByCouncil?button(m.goalClaim?'Снять отметку':'Отметить выполнение','goal','secondary'):'')+'<p class="meta">'+escape(goalStatus)+'</p>'+recoveryDetails()+organize+assistReturn()+
    (live?'<details data-fold="pause"><summary>Участие в текущем ходе</summary><p>На паузе ваше текущее поручение может получить коллега. После возвращения откроется тот этап, на котором находится команда.</p>'+button(m.active?'Отойти на время':'Вернуться в партию',m.active?'away':'back','secondary')+'</details>':''),'sidebar')+'</div>';
}
function coverView(){
  const colleague=person(view.id);
  if(!colleague||!colleague.active)return button('К моей роли','close','secondary')+heading('Участники','Поручение уже передано');
  return button('К моей роли','close','quiet')+heading('Участники','Передать поручение?')+panel('<p><strong>'+escape(colleague.name)+'</strong> будет на паузе. Во время раунда его поручение получит один из оставшихся игроков. Если сейчас обсуждается текст совета, его потребуется подтвердить снова.</p><p>Участник сможет вернуться со своей ролью.</p>'+button('Подтвердить паузу для '+colleague.name,'cover','primary',colleague.id)+button('Оставить в игре','close','secondary'),'lead-panel');
}
function exhibit(doc,preview=false){
  const e=doc.exhibit;
  if(e?.kind==='receipt')return '<figure class="receipt-paper"><figcaption>Семейный архив · строки расписки</figcaption><p>'+escape(e.top)+'</p>'+
    (e.middle?'<p class="receipt-line">'+escape(e.middle)+'</p>':'<p class="folded-line">Строка внутри сгиба</p>')+
    '<p class="signature">'+escape(e.signature)+'</p></figure>';
  if(e?.kind==='camera'){
    const selected=preview?'all':view?.take||'all';
    const rows=e.takes.filter(t=>selected==='all'||String(t.take)===selected);
    const options=[['all','Оба дубля'],...e.takes.map(t=>[String(t.take),'Дубль '+t.take])];
    const controls=preview?'':'<div class="take-picker" role="group" aria-label="Какой дубль показать">'+options.map(([key,label])=>button(label,'take','frame-choice',key,'aria-pressed="'+(selected===key)+'"')).join('')+'</div>';
    return '<div class="camera-view">'+controls+'<table class="camera-sheet"><caption>Опись портретной камеры</caption><thead><tr><th>Счётчик</th><th>Слева за столом</th><th>Справа</th></tr></thead><tbody>'+
      rows.map(t=>'<tr><th scope="row">Дубль '+escape(t.take)+'<small>'+escape(t.time)+'</small></th><td>'+escape(t.left)+'</td><td>'+escape(t.right)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  return '';
}
function photoDesk(){
  const d=room.docs[view.id],frame=view.frame||'both';
  if(!d?.image)return button('К материалу','close','quiet');
  const frameLabels={both:'Оба снимка',upper:'Верхний снимок',lower:'Нижний снимок'};
  const frameText={both:'Вверху двое у микрофона, внизу женщина у монитора.',upper:'Двое сидят за столом у микрофона и держат листы.',lower:'Женщина у монитора с листом в руке. Справа видна часть тёмного рукава.'};
  return button('К материалу','close','quiet')+heading('Утренняя пересылка','Снимки без подписи')+
    '<div class="photo-desk"><div class="frame-controls" role="group" aria-label="Какой снимок показать">'+Object.entries(frameLabels).map(([k,label])=>button(label,'frame','frame-choice',k,'aria-pressed="'+(k===frame)+'"')).join('')+
    '</div><figure class="frame-window frame-'+escape(frame)+'"><img data-media="collage" alt="'+escape(frameText[frame])+'"></figure></div>';
}
function evidenceBody(id,preview=false){
  const d=room.docs[id];
  if(d.printSide)return printPage(d)+printAttribution();
  if(d.sceneImage)return '<article class="source-sheet stack"><p class="source-stamp">'+escape(d.stamp)+'</p><figure><img class="photo" data-media="roof" alt="Вид через воду на длинный корпус с высокими окнами, стеклянной крышей и трубами."><figcaption>Ф-14/6 · страница из папки первого выпуска</figcaption></figure>'+paragraphs(d.body)+'<details data-fold="roof-credit"><summary>О фотографии</summary><p>Фото здания — <a href="https://commons.wikimedia.org/wiki/File:GES-2_location_in_Moscow.jpg" target="_blank" rel="noopener">Lapchenko</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>. Уменьшено для телефона. Архивная страница создана для игры.</p></details></article>';
  const voices=(room.voices||[]).filter(v=>v.doc===id);
  const audio=voices.length?'':sceneAudio(id,d.audio);
  if(d.image){
    return '<article class="contact-sheet stack">'+(preview?'<h3>'+escape(d.title)+'</h3>':'')+'<figure><img class="evidence-image" data-media="collage" alt="Два снимка. Вверху двое за столом. Внизу Вера читает лист у монитора. Лица за монитором не видно."><figcaption>'+escape(d.stamp)+'</figcaption></figure>'+
      (!preview?button('Показать снимки без подписи','photo-desk','secondary',id):'')+
      '<details data-fold="sender-'+escape(id)+'"><summary>Что написал отправитель</summary><blockquote>'+escape(d.caption)+'</blockquote></details>'+
      '<details data-fold="witnesses-'+escape(id)+'"><summary>Кого опознали на снимках</summary>'+paragraphs(d.body)+'</details></article>';
  }
  return '<article class="source-sheet stack">'+(preview?'<h3>'+escape(d.title)+'</h3>':'')+'<p class="source-stamp">'+escape(d.stamp||'Архив дела')+'</p>'+
    (d.photo?'<img class="photo" '+(preview?'data-compare-photo':'id="uploaded-image"')+' alt="'+escape(d.title)+'">':'')+audio+voiceRows(voices,d.audio,d.body)+
    (audio?'<p class="meta">Расшифровка</p>':'')+exhibit(d,preview)+(d.exhibit?'<details data-fold="paper-'+escape(id)+'"><summary>Прочитать полную архивную выписку</summary>'+paragraphs(d.body)+'</details>':'<div class="paper-copy">'+String(d.body||'').split(/\n+/).filter(Boolean).map(line=>{
      const timed=line.match(/^(\d{2}:\d{2})\.\s+(.+)$/);
      return timed?'<p class="timed-line"><time>'+escape(timed[1])+'</time><span>'+escape(timed[2])+'</span></p>':paragraphs(line);
    }).join('')+'</div>')+
    (id==='receiptFold'&&!preview&&room.docs.receipt?button('Развернуть расписку','doc','secondary','receipt'):'')+'</article>';
}
function comparisonPanel(id){
  const otherIds=Object.keys(room.docs).filter(other=>other!==id);
  if(!otherIds.length)return '';
  const canWrite=room.me.active&&room.phase!=='done';
  return '<details class="fold" data-fold="compare"><summary>Сопоставить с другой уликой</summary>'+
    '<form class="form" data-form="compare" data-persist><label class="field">Второй материал<select name="other" required><option value="">Выберите из своего досье</option>'+
    otherIds.map(other=>'<option value="'+escape(other)+'">'+escape(titleOf(other))+'</option>').join('')+'</select></label><div data-compare-source></div>'+
    (canWrite?'<div data-compare-actions hidden><label class="field">Пометка (по желанию)<select name="relation"><option value="">Без пометки</option><option>Поддерживает версию</option><option>Противоречит версии</option><option>Нужно проверить</option></select></label>'+
      area('Что вы заметили, когда сравнили материалы?','text',true,860)+submit('Сохранить связь в досье')+'</div>':'')+'</form></details>';
}
function refreshComparison(form){
  const other=form.elements.other.value, doc=room.docs[other];
  const output=form.querySelector('[data-compare-source]');
  output.innerHTML=doc&&other!==view.id?evidenceBody(other,true):'';
  const actions=form.querySelector('[data-compare-actions]');
  if(actions)actions.hidden=!doc||other===view.id;
  if(doc?.photo)showPhoto(other,output.querySelector('[data-compare-photo]'));
}
function documentView(id){
  const d=room.docs[id];
  if(!d)return heading('Досье','Материал пока закрыт')+button('Назад','close','quiet');
  const shared=room.board.includes(id);
  const working=room.phase==='round'&&room.me.active&&!room.me.ready;
  const note=working?'<details data-fold="note-source" class="inline-note"><summary>Записать наблюдение по этой улике</summary><form class="form" data-form="source-note" data-persist>'+area('Что вы заметили или хотите проверить?','text')+submit('Сохранить у себя')+'</form></details>':'';
  return button('Назад','close','quiet')+heading(d.kind||'Улика',d.title)+'<div class="spread">'+evidenceBody(id)+
    panel(note+comparisonPanel(id)+'<p class="meta">'+(shared?'На общей доске. Можно приложить к общему вопросу.':'В вашем досье. Коллега увидит материал, если вы передадите копию.')+'</p>'+(room.phase!=='done'&&room.me.active?button('Передать материал','share','secondary',id):''),'sidebar')+'</div>';
}
function sharing(){
  const refs=Object.keys(room.docs), n=room.me.notes.find(n=>n.id===view.note);
  const reply=room.me.inbox.find(item=>item.id===view.replyId);
  const attachments=n?'<p class="meta">'+(n.refs.length>1?'Вместе с записью вы передадите оба материала.':'С записью уйдёт её источник.')+'</p>'+list(n.refs.map(id=>escape(titleOf(id)))):refSelect(refs,view.id||'collage');
  return button('Назад','close','quiet')+heading('Обмен уликами','С кем поделиться?','На общей доске копию увидят все. При личной передаче она попадёт во входящие выбранному коллеге.')+
    panel('<form class="form" data-form="share" data-persist>'+(reply?'<p class="meta">Вы отвечаете на сообщение от '+escape(who(reply.from))+'</p>'+paragraphs(reply.text):'')+attachments+'<label class="field">Получатель<select name="to" required><option value="" disabled '+(reply?'':'selected')+'>Выберите получателя</option><option value="board">Общая доска</option>'+room.players.filter(p=>p.active&&p.id!==room.me.id).map(p=>'<option value="'+escape(p.id)+'" '+(reply?.from===p.id?'selected':'')+'>'+escape(p.name)+' · '+escape(p.role.job)+(p.bot?' · роль ведёт игра':'')+'</option>').join('')+'</select></label>'+
    (n?'<p class="meta">С копией уйдёт ваша запись</p><p class="quote">'+escape(n.text)+'</p>':area('Сообщение или вопрос (по желанию)','text',false,700))+
    (room.mode==='duo'?'<p class="meta">Если роль ведёт игра, ответ придёт во входящие с уликой этого персонажа.</p>':'')+submit('Отправить копию')+'</form>','entry');
}
function archiveAsk(){
  return button('Назад','close','quiet')+heading('Досье','Вопрос архиву','Выберите улику и напишите, какой её фрагмент или источник вы хотите проверить. Ответ придёт лично вам.')+
    panel('<form class="form" data-form="ask" data-persist>'+refSelect(Object.keys(room.docs),view.id)+area('Что хотите проверить?','text')+(clarify?'<p role="status" class="hint">'+escape(clarify)+'</p>':'')+submit('Отправить запрос')+'</form>','entry');
}
function archiveReply(id){
  const entry=room.me.inbox.find(msg=>msg.id===id&&msg.from==='archive');
  if(!entry)return button('К моему ходу','tab','secondary','main');
  return button('К моему ходу','tab','quiet','main')+heading('Личный запрос','Ответ архива')+
    panel(paragraphs(entry.text)+sourceButtons(entry.refs)+'<p class="meta">Копия этого ответа есть во входящих вашего досье.</p>','lead-panel');
}
function uploadView(){
  const draft=photoDraft;
  return button('Назад','close','quiet')+heading('Личное досье','Добавить фото','Снимок сначала увидите только вы. После сохранения его можно передать коллеге или положить на общую доску.')+
    panel('<form class="form" data-form="upload" data-persist><label class="field">Фотография<input '+(draft?'':'required ')+'type="file" name="file" accept="image/*" aria-describedby="photo-limit"></label><p class="meta" id="photo-limit">До 12 фотографий на комнату. Один снимок — до 35 МБ.</p><p class="meta" data-photo-draft aria-live="polite">'+(draft?escape(photoDraftMessage()):'Выберите снимок на устройстве.')+'</p>'+input('Что на снимке? (по желанию)','caption','maxlength="65"')+submit('Сохранить фотографию')+button('Убрать выбранный снимок','discard-photo','quiet','',draft?'':'hidden')+'</form>','entry');
}
function council(){
  const final=room.phase==='verdict',d=room.proposal,canDraft=room.me.active&&(!d||d.author===room.me.id&&editDraft);
  const instructions=final?'Обсудите, кто столкнул Веру и чем это можно доказать. Один из вас запишет версию. Если вы ещё сомневаетесь, так и напишите.':'Назовите друг другу по одной находке. Чего вам ещё не хватает? Договоритесь, что спросить у архива.';
  let content=(!final?progressLine():'')+heading(final?'После третьего раунда':'После раунда '+room.round,final?'Кто виновен?':'Общий совет',instructions);
  if(!room.me.active)return content+panel('<p>Вы на паузе. Вернитесь, чтобы участвовать в обсуждении.</p>'+button('Вернуться в партию','back','primary'));
  if(final&&room.me.takeover.length)content+='<details class="fold" data-fold="handed-over"><summary>Поручения, которые вам передали</summary>'+handedOver(room.me.takeover)+'</details>';
  if(room.attempts)content+='<p class="status">Предыдущая формулировка вернулась на обсуждение. У вас ещё одна попытка договориться.</p>';
  const approval=room.voters===2?'Для отправки нужны оба подтверждения.':'Для отправки нужно больше половины голосов активных участников.';
  if(final&&room.me.active&&!room.archiveRequested)content+=panel('<h2>Оригиналы из архива</h2><p>Команда может запросить семь документов и две записи для сверки. Копии появятся на общей доске.</p>'+button('Запросить оригиналы для команды','requestOriginals','secondary'));
  if(canDraft){
    const text=final?area('Кто, по-вашему, виновен?','who')+area('Какое показание вы проверили?','lie',false)+area('Что известно о мотиве?','why',false)+area('Как улики связаны между собой?','proof',false):area('Что проверим в первую очередь?','text');
    content+='<div class="spread">'+panel('<h2>'+(final?'Версия команды':'Наш вопрос')+'</h2><form class="form" data-form="propose" data-persist data-draft="'+escape(d?.id||'')+'" data-phase="'+escape(room.phase)+'" data-round="'+room.round+'">'+text+
      refChecks(room.board,d?.refs||[],'Приложите хотя бы одну улику с общей доски')+
      (clarify?'<div class="hint" role="status">'+escape(clarify)+'</div><label><input type="checkbox" name="keep" value="yes"> Передать эту формулировку как есть</label>':'')+
      submit('Показать команде')+'</form>','lead-panel')+
      panel('<h2>Перед отправкой</h2><p>'+approval+' Каждый увидит текст и приложения на своём телефоне.</p><p class="meta">Нашли улику только у себя? Откройте её в досье и передайте на общую доску. Черновик останется в этой вкладке.</p>','sidebar')+'</div>';
  }else if(d){
    content+=panel('<p class="kicker">'+escape(who(d.author))+' · текст для совета</p><h2>'+escape(d.text)+'</h2>'+
      (d.form?[['lie','Проверенное показание'],['why','Мотив'],['proof','Доказательства']].filter(([k])=>d.form[k]).map(([k,label])=>'<p class="meta">'+label+'</p>'+paragraphs(d.form[k])).join(''):'')+
      sourceButtons(d.refs)+'<p class="meta">Подтвердили '+d.yes+' из '+room.voters+'. '+approval+'</p>'+
      (d.mine===null?'<div class="row">'+button('Подтвердить текст','yes','primary',d.id)+button('Вернуть на обсуждение','no','secondary',d.id)+'</div>':'<p class="status">'+(d.mine?'Вы подтвердили текст.':'Вы вернули текст на обсуждение.')+' Другие участники ещё выбирают.</p>')+
      (d.author===room.me.id?button('Изменить формулировку','edit','quiet'):''),'lead-panel');
  }
  return content;
}
function result(){
  if(!room.debrief)return heading('Время вышло',room.result.title)+button('Открыть разбор дела','readDebrief','primary');
  const r=room.result||{};
  const voices=(room.voices||[]).filter(v=>Number(v.id)>=15);
  return heading('Итог расследования',r.title||'Итог партии')+
    '<div class="spread">'+panel('<p class="kicker">Общий результат</p><h2>'+(r.points==null?'Без итогового балла':r.points+' из 10')+'</h2>'+list((r.reasons||[]).map(escape))+
    (r.checks||[]).map(c=>'<div class="between record"><span>'+escape(c.label)+'</span><strong>'+escape(c.points)+' / '+escape(c.max)+'</strong></div>').join('')+
    (r.form?'<details data-fold="team-report"><summary>Что подала команда</summary>'+['who','lie','why','proof'].filter(k=>r.form[k]).map(k=>paragraphs(r.form[k])).join('')+sourceButtons(r.form.refs||[])+'</details>':'')+
    (voices.length?voiceRows(voices):'')+(room.debrief?.length?'<details data-fold="answer"><summary>Как восстановить события</summary>'+room.debrief.map(item=>'<article class="record stack"><h3>'+escape(item.title)+'</h3>'+paragraphs(item.text)+sourceButtons(item.refs||[])+'</article>').join('')+'</details>':''),'lead-panel')+
    panel('<h2>Личные задачи</h2>'+(room.personal||[]).filter(x=>!String(x.status).startsWith('Учебный')).map(x=>'<article class="record stack"><h3>'+escape(x.name)+' · '+escape(x.role)+'</h3>'+paragraphs(x.goal)+'<p class="meta">'+escape(x.status)+'</p></article>').join('')+
    ((room.personal||[]).some(x=>String(x.status).startsWith('Учебный'))?'<details data-fold="bot-goals"><summary>Задачи остальных персонажей</summary>'+(room.personal||[]).filter(x=>String(x.status).startsWith('Учебный')).map(x=>'<article class="record"><h3>'+escape(x.name)+' · '+escape(x.role)+'</h3>'+paragraphs(x.goal)+'</article>').join('')+'</details>':'')+button('На стартовую страницу','home','quiet'),'sidebar')+'</div>';
}
function currentScreen(){
  return [code,room?.me.id,room?.phase,room?.round,room?.me.intro,tab,view?.kind,view?.id,view?.note].join('|');
}
function navigation(){
  return {code,player:room?.me.id,phase:room?.phase,round:room?.round,tab,view,trail:viewTrail};
}
function writeNavigation(push=false){
  if(!room)return;
  try{history[push?'pushState':'replaceState']({quest:navigation()},'',location.href);}catch{}
}
function restoreNavigation(){
  const state=history.state?.quest;
  if(!state||!room||state.code!==code||state.player!==room.me.id||state.phase!==room.phase||state.round!==room.round)return false;
  tab=['main','board','role'].includes(state.tab)?state.tab:'main';
  view=state.view||null;viewTrail=Array.isArray(state.trail)?state.trail:[];
  if(view?.kind==='doc'&&!room.docs[view.id])view=null;
  if(view?.kind==='cover-confirm'&&!(room.me.canCover||room.canCover))view=null;
  return true;
}
addEventListener('popstate',()=>{
  if(!room)return;
  const urlCode=new URLSearchParams(location.search).get('room')||new URLSearchParams(location.search).get('duo');
  if(urlCode?.toUpperCase()!==code){location.reload();return;}
  if(!restoreNavigation()){view=null;viewTrail=[];tab='main';}
  clarify='';editDraft=false;noteMsg='';draw();scrollTo(0,0);
});
function voiceRows(rows,fallback='',documentText=''){
  const words=s=>' '+String(s||'').toLocaleLowerCase('ru').replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  const transcript=words(documentText);
  return rows.map(v=>{
    const alreadyPrinted=documentText&&transcript.includes(words(v.line));
    const clip=sceneAudio(v.id,['12','14'].includes(v.id)?fallback:'');
    return '<article class="voice-letter stack"><h3>'+escape(v.title)+'</h3><p class="meta">'+escape(v.actor)+'</p>'+clip+(alreadyPrinted?'':paragraphs(v.line))+'</article>';
  }).join('');
}
let mediaOwner='',mediaFiles=new Map();
function loadCaseMedia(){
  const owner=room?code+':'+token:'';
  if(mediaOwner!==owner){
    for(const entry of mediaFiles.values())entry.then(url=>URL.revokeObjectURL(url)).catch(()=>{});
    mediaFiles=new Map();mediaOwner=owner;
  }
  if(!room)return;
  for(const el of app.querySelectorAll('[data-media]')){
    const key=el.dataset.media,files=mediaFiles;
    if(!files.has(key)){
      const request=apiFetch(roomsUrl('/media/'+key),{headers:{Authorization:'Bearer '+token}})
        .then(async res=>{if(!res.ok)throw Error('Материал не загрузился.');return URL.createObjectURL(await res.blob());});
      files.set(key,request);
      request.catch(()=>files.delete(key));
    }
    files.get(key).then(url=>{if(el.isConnected&&mediaOwner===owner)el.src=url;}).catch(()=>{
      if(el.isConnected&&mediaOwner===owner)notify('Материал не загрузился. Откройте его ещё раз.');
    });
  }
}
function draw(){
  if(!room){loadCaseMedia();document.body.dataset.screen=(['quick','home'].includes(homeScreen)||(homeScreen==='join'&&args.get('room')&&code))?'cover':'entry';app.innerHTML=home();return;}
  document.body.dataset.screen=room.phase==='lobby'?'lobby':view?.kind||(tab!=='main'?tab:room.phase==='done'?'done':!room.me.intro?'brief':room.phase);
  const screen=currentScreen();
  const open=screen===paintedScreen?new Set([...app.querySelectorAll('details[data-fold][open]')].map(el=>el.dataset.fold)):null;
  paintedScreen=screen;
  topbar.innerHTML='<span class="code">'+escape(code)+'</span><span class="tag">'+escape(room.me.name)+'</span>';
  let body;
  if(room.phase==='lobby')body=lobby();
  else if(view?.kind==='doc')body=documentView(view.id);
  else if(view?.kind==='photo-desk')body=photoDesk();
  else if(view?.kind==='share')body=sharing();
  else if(view?.kind==='ask')body=archiveAsk();
  else if(view?.kind==='archive-reply')body=archiveReply(view.id);
  else if(view?.kind==='upload')body=uploadView();
  else if(view?.kind==='brief')body=introduction(true);
  else if(view?.kind==='cover-confirm')body=coverView();
  else if(view?.kind==='fast-confirm')body=button('Назад','close','quiet')+heading('Перед вердиктом','Открыть архив досрочно?')+panel('<p>Все участники перейдут к финальному протоколу. Оставшиеся поручения и советы закроются. Открытые находки останутся в досье.</p>'+button('Перейти к вердикту','fastTrack','primary')+button('Продолжить текущий ход','close','secondary'));
  else if(tab==='board')body=dossier();
  else if(tab==='role')body=profile();
  else if(room.phase==='done')body=result();
  else if(!room.me.intro)body=introduction();
  else if(room.phase==='round')body=task();
  else body=council();
  const pendingCount=queues().length;
  app.innerHTML=(room.phase==='lobby'?'':tabnav())+(offline?'<p class="error" role="status">Связь с комнатой прервалась. Ждём подключения.</p>':'')+(pendingCount?'<p class="status">На этом устройстве. Ожидают отправки: '+pendingCount+'.</p>':'')+(noteMsg?'<p class="status" role="status">'+escape(noteMsg)+'</p>':'')+scheduleNote()+body;
  if(open)for(const el of app.querySelectorAll('details[data-fold]'))el.open=open.has(el.dataset.fold);
  loadCaseMedia();
  restoreForms();
  const comparison=app.querySelector('form[data-form="compare"]');
  if(comparison)refreshComparison(comparison);
  if(editDraft&&room.proposal&&app.querySelector('[data-form="propose"]')){const f=app.querySelector('[data-form="propose"]');for(const [k,v] of Object.entries(room.proposal.form??{text:room.proposal.text})){const el=f.elements.namedItem(k);if(el?.tagName==='TEXTAREA'&&!el.value)el.value=v;}}
  if(view?.kind==='doc'&&room.docs[view.id]?.photo)showPhoto(view.id);
  if(view?.kind==='upload')loadPhotoDraft();
  writeNavigation();
}
function scheduleNote(){
  const s=room.schedule;
  if(room.mode!=='company'||!s||!['round','council','verdict'].includes(room.phase))return '';
  const closing=new Date(s.closeAt).getTime();
  if(!s.level||!Number.isFinite(closing))return '';
  const endTime=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'}).format(closing);
  if(room.phase==='verdict')return '<p class="status">Подтвердите общий протокол до '+escape(endTime)+'.</p>';
  return '<aside class="status stack"><p>Скоро общий вердикт. К '+escape(endTime)+' протокол нужно утвердить.</p>'+(room.host===room.me.id&&view?.kind!=='fast-confirm'?button('Открыть архив и перейти к вердикту','fast-confirm','secondary'):'')+'</aside>';
}
async function showPhoto(id,el=document.querySelector('#uploaded-image')){
  if(!el)return;
  const k=code+':'+room.me.id+':'+id;
  try{
    if(!cachePhoto.has(k)){
      const response=await apiFetch(roomsUrl('/photo/'+id),{headers:{Authorization:'Bearer '+token}});
      if(!response.ok)throw Error();
      const url=URL.createObjectURL(await response.blob());
      if(cachePhoto.has(k))URL.revokeObjectURL(url);else cachePhoto.set(k,url);
    }
    if(el.isConnected)el.src=cachePhoto.get(k);
  }catch{if(el.isConnected)notify('Не удалось загрузить фото. Откройте его ещё раз.');}
}
function photoDatabase(){
  if(!photoDB)photoDB=new Promise((resolve,reject)=>{
    const req=indexedDB.open('perekat-photo-drafts',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('photos');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  return photoDB;
}
function photoKey(){return storagePrefix+code+':'+room.me.id;}
async function photoRecord(method,key,value){
  const db=await photoDatabase();
  // Private WebKit can persist the JPEG bytes even when IndexedDB rejects a Blob.
  const record=method==='put'?{name:value.name,requestId:value.requestId,
    pendingCaption:value.pendingCaption,jpeg:await value.blob.arrayBuffer()}:null;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('photos',method==='get'?'readonly':'readwrite');
    const saved=tx.objectStore('photos');
    const req=method==='get'?saved.get(key):method==='put'?saved.put(record,key):saved.delete(key);
    tx.oncomplete=()=>{
      const item=req.result;
      if(method==='get'&&item?.jpeg){
        const {jpeg,...meta}=item;resolve({...meta,blob:new Blob([jpeg],{type:'image/jpeg'})});
      }else resolve(item); // Includes drafts saved on an earlier version with a Blob.
    };
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
function photoDraftMessage(){
  const saved=photoDraft.stored?'Черновик сохранён на этом устройстве.':'До ответа оставьте эту вкладку открытой.';
  return photoDraft.name+'. '+saved+(photoDraft.pendingCaption!==undefined?' Комната ещё не подтвердила приём. При повторной отправке подпись сохранится.':'');
}
function reflectPhoto(){
  const form=app.querySelector('[data-form="upload"]');
  if(!form)return;
  const desc=form.querySelector('[data-photo-draft]');desc.textContent=photoDraft?photoDraftMessage():'Выберите снимок на устройстве.';
  form.elements.file.required=!photoDraft;
  const caption=form.elements.caption;
  caption.readOnly=photoDraft?.pendingCaption!==undefined;
  if(caption.readOnly)caption.value=photoDraft.pendingCaption;
  form.querySelector('[data-act="discard-photo"]').hidden=!photoDraft;
}
async function loadPhotoDraft(){
  const key=photoKey();if(photoOwner===key){reflectPhoto();return photoPreparation;}
  photoOwner=key;photoDraft=null;
  const loading=photoRecord('get',key).then(value=>{
    if(value&&photoOwner===key&&!photoDraft){photoDraft={...value,stored:true};reflectPhoto();}
  }).catch(()=>{});
  photoPreparation=loading;return loading;
}
app.addEventListener('change',e=>{
  if(e.target.name!=='file'||e.target.form?.dataset.form!=='upload')return;
  const file=e.target.files[0];if(!file)return;
  const key=photoKey();photoOwner=key;
  const field=e.target;
  const previous=photoPreparation;
  photoPreparation=(async()=>{
    await previous;
    const blob=await makeJPEG(file),draft={name:file.name,requestId:hex(),blob};
    if(photoOwner!==key)return;
    try{await photoRecord('put',key,draft);draft.stored=true;}catch{draft.stored=false;}
    if(photoOwner===key){photoDraft=draft;reflectPhoto();}
  })().catch(error=>{field.value='';reflectPhoto();notify(error.message);});
});
async function clearPhotoDraft(){
  const key=photoKey();await photoRecord('delete',key).catch(()=>{});
  if(photoOwner===key){photoDraft=null;photoPreparation=null;}
}
async function makeJPEG(file){
  if(!file?.size)throw Error('Выберите изображение.');if(file.size>35e6)throw Error('Выберите фотографию меньше 35 МБ.');
  const url=URL.createObjectURL(file);let img;
  try{img=new Image();img.src=url;await img.decode();let ratio=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight));
    for(let i=0;i<4;i++){const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*ratio));c.height=Math.max(1,Math.round(img.naturalHeight*ratio));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);const blob=await new Promise(ok=>c.toBlob(ok,'image/jpeg',.78));if(blob&&blob.size<=700000)return blob;ratio*=.65;}throw Error();
  }catch{throw Error('Не удалось прочитать фотографию. Подойдёт JPEG или PNG.');}finally{URL.revokeObjectURL(url);}
}
function changeView(kind,id,more={}){
  if(kind)viewTrail.push(view);
  else viewTrail=[];
  view=kind?{kind,id,...more}:null;
  clarify='';noteMsg='';editDraft=false;
  writeNavigation(Boolean(kind));draw();scrollTo(0,0);
}
function closeView(){
  if(viewTrail.length&&history.state?.quest?.code===code){history.back();return;}
  view=null;viewTrail=[];clarify='';noteMsg='';draw();scrollTo(0,0);
}
function enterRoom(received,claim){
  token=claim;setRoom(received);
  store('access:'+code,token);store('last',code);
  const u=new URL(location.href);u.searchParams.delete('duo');u.searchParams.set('room',code);
  history.replaceState(null,'',u);homeError='';view=null;viewTrail=[];tab='main';scrollTo(0,0);
}
function savedReturn(code){
  try{return JSON.parse(store('return:'+code)||'null');}catch{return null;}
}
async function requestReturn(data){
  const dest=String(data.code||'').trim().toUpperCase(),name=String(data.name||'').trim();
  if(!/^[A-Z2-9]{6}$/.test(dest))throw Error('Введите код комнаты из шести символов.');
  const saved=savedReturn(dest);
  const claim=saved?.name===name?saved.claim:hex();
  store('return:'+dest,JSON.stringify(saved?.claim===claim?saved:{code:dest,name,claim}));
  const v=await post('/api/rooms/'+dest+'/return',{name,claim});
  if(v.room){store('return:'+dest,null);returnRequest=null;enterRoom(v.room,claim);return;}
  if(!v.pairing)throw Error('Не удалось получить подтверждение. Попробуйте ещё раз.');
  returnRequest={code:dest,name,claim,pairing:v.pairing,expiresAt:v.expiresAt};
  store('return:'+dest,JSON.stringify(returnRequest));
  homeError='';code=dest;
  const u=new URL(location.href);u.searchParams.delete('duo');u.searchParams.set('room',dest);history.replaceState(null,'',u);
}
async function admit(mode,data){
  const dest=mode==='create'?'':mode==='quick'?quickCode:String(data.code??'').trim().toUpperCase();
  if(mode!=='create'&&!/^[A-Z2-9]{6}$/.test(dest))throw Error('Код комнаты состоит из шести латинских букв и цифр.');
  const k='claim:'+mode+':'+dest+':'+String(data.name||data.recovery||'').trim(),claim=store(k)||hex();store(k,claim);
  let address=mode==='create'?'/api/rooms':'/api/rooms/'+dest+'/'+(mode==='restore'?'restore':'join');
  if(mode==='quick')address='/api/rehearsals/'+dest;
  const v=await post(address,{...data,claim,...(['create','quick'].includes(mode)?{cooperative:true}:{})});
  enterRoom(v.room,claim);store(k,null);
}
const clearDraft=k=>store('draft:'+k,null);
function formError(form,message){
  let element=form.querySelector('[data-error],.error');
  if(!element){element=document.createElement('p');element.className='error';element.dataset.error='';element.setAttribute('role','alert');form.append(element);}
  element.textContent=message;
}
app.addEventListener('submit',async e=>{
  const f=e.target.closest('form[data-form]');if(!f)return;e.preventDefault();if(pending)return;
  const data=new FormData(f),values=Object.fromEntries(data),mode=f.dataset.form,key=keyForm(f);
  beginRequest();f.setAttribute('aria-busy','true');
  try{
    if(['quick','create','join','restore'].includes(mode))await admit(mode,values);
    if(mode==='return')await requestReturn(values);
    if(mode==='inspection'){
      const v=await action({type:'fileInspection',text:values.text,choice:values.choice,round:room.round},{queue:true});
      clearDraft(key);noteMsg=v.queued?'Запись на телефоне. Команда получит её после подключения.':'Запись и материалы на общей доске.';
    }
    if(mode==='print'){
      const v=await action({type:'filePrint',text:values.text,choice:values.choice,round:1},{queue:true});
      clearDraft(key);noteMsg=v.queued?'Наблюдение сохранено на телефоне. Доска обновится после подключения.':'Наблюдение и материалы на общей доске.';
    }
    if(mode==='approve-return'){
      await action({type:'approveReturn',player:values.player,pairing:String(values.pairing||'').trim().toUpperCase()});
      noteMsg='Возвращение подтверждено. На новом телефоне нажмите «Проверить подтверждение».';
    }
    if(mode==='search')query=String(values.q||'');
    if(['note','source-note','compare'].includes(mode)){
      const comparing=mode==='compare';
      const refs=comparing?[view.id,values.other]:[mode==='source-note'?view.id:values.ref];
      if(comparing&&(!room.docs[values.other]||values.other===view.id))throw Error('Выберите другой материал из своего досье.');
      const text=comparing&&values.relation?values.relation+'. '+values.text:values.text;
      const v=await action({type:'note',text,refs,round:room.round},{queue:true});
      clearDraft(key);noteMsg=v.queued?'Запись пока на этом устройстве. После подключения она появится в личном досье.':comparing?'Связь сохранена в досье, в разделе «Мои записи».':'Сохранено в личном досье.';
      if(mode==='source-note'){
        view=null;viewTrail=[];tab='main';scrollTo(0,0);
      }
    }
    if(mode==='share'){
      const note=room.me.notes.find(n=>n.id===view.note);
      const refs=note?note.refs:[values.ref];
      const v=await action({type:'share',to:values.to,text:values.text||'',note:view.note,refs,round:room.round},{queue:true});
      clearDraft(key);noteMsg=v.queued?'Передача ожидает связи.':values.to==='board'?'Опубликовано на общей доске.':'Доставлено · '+who(values.to);
      view=null;viewTrail=[];tab='main';
    }
    if(mode==='ask'){
      const v=await action({type:'ask',text:values.text,refs:[values.ref],round:room.round});
      if(v.clarify)clarify=v.clarify;
      else{
        clearDraft(key);viewTrail=[];
        const reply=v.room.me.inbox.find(msg=>msg.from==='archive');
        view=reply?{kind:'archive-reply',id:reply.id}:null;noteMsg='';scrollTo(0,0);
      }
    }
    if(mode==='propose'){
      const v=await action({type:'propose',...values,refs:data.getAll('refs'),keep:values.keep==='yes',
        phase:f.dataset.phase,round:Number(f.dataset.round),baseDraft:f.dataset.draft||null});
      if(v.clarify)clarify=v.clarify;
      else{clearDraft(key);editDraft=false;clarify='';noteMsg='Текст передан участникам для подтверждения.';}
    }
    if(mode==='upload'){
      await loadPhotoDraft();
      await photoPreparation;
      if(!photoDraft?.blob)throw Error('Выберите фотографию, которую нужно сохранить.');
      if(photoDraft.pendingCaption===undefined){
        photoDraft.pendingCaption=String(values.caption||'');
        try{await photoRecord('put',photoKey(),photoDraft);}catch{photoDraft.stored=false;}
        reflectPhoto();
      }
      const v=await req(roomsUrl('/photo?caption='+encodeURIComponent(photoDraft.pendingCaption)),{method:'POST',
        headers:{'Content-Type':'image/jpeg','X-Action-Id':photoDraft.requestId},body:photoDraft.blob});
      await clearPhotoDraft();clearDraft(key);setRoom(v.room);view={kind:'doc',id:v.photoId};noteMsg='Фото сохранено в вашем досье.';
    }
    draw();
    if((mode==='source-note'||mode==='note')&&room?.phase==='round'&&!room.me.ready){
      const next=app.querySelector('[data-act="ready"]');
      if(next){next.focus({preventScroll:true});next.scrollIntoView({block:'center'});}
    }
  }catch(err){
    if(!room)homeError=err.message;
    const message=mode==='upload'&&photoDraft&&err.net?err.message+' Снимок остался на устройстве. Повторите отправку, когда появится связь.':err.message;
    formError(f,message);
    if(err.status===409&&room)needPaint=true;
  }finally{f.removeAttribute('aria-busy');endRequest();}
});
app.addEventListener('play',e=>{
  if(!(e.target instanceof HTMLAudioElement))return;
  for(const recording of app.querySelectorAll('audio'))if(recording!==e.target&&!recording.paused)recording.pause();
},true);
app.addEventListener('change',e=>{
  if(e.target.name==='other'&&e.target.form?.dataset.form==='compare')refreshComparison(e.target.form);
});
app.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]');if(!el)return;
  const k=el.dataset.act,v=el.dataset.val||'';
  if(pending){
    if(k==='tab'){
      pendingTab=v;requestProgress.textContent='Открываем «'+el.textContent.trim()+'» после сохранения…';requestProgress.hidden=false;
    }
    return;
  }
  if(k==='home'){
    room=null;token='';code='';homeScreen='home';homeError='';view=null;viewTrail=[];returnRequest=null;
    history.replaceState(null,'',location.pathname);draw();scrollTo(0,0);return;
  }
  if(['create','join','restore','return'].includes(k)){
    if(k==='return'){
      const saved=savedReturn(code);returnRequest=saved?.pairing?saved:null;
    }
    homeScreen=k;homeError='';draw();scrollTo(0,0);return;
  }
  if(k==='renew-return'){store('return:'+code,null);returnRequest=null;homeError='';draw();return;}
  if(k==='resume'){location.href=location.pathname+'?room='+encodeURIComponent(v);return;}
  if(k==='search-clear'){query='';draw();return;}
  if(k==='tab'){tab=v;changeView(null);return;}
  if(['doc','photo-desk','share','ask','upload','brief','cover-confirm','fast-confirm'].includes(k)){changeView(k,v);return;}
  if(k==='take'&&view?.kind==='doc'){
    const takes=room.docs[view.id]?.exhibit?.takes;
    if(takes&&(v==='all'||takes.some(t=>String(t.take)===v))){
      view.take=v;writeNavigation(false);draw();app.querySelector('[data-act="take"][aria-pressed="true"]')?.focus({preventScroll:true});
    }
    return;
  }
  if(k==='frame'&&view?.kind==='photo-desk'&&['both','upper','lower'].includes(v)){
    view.frame=v;draw();app.querySelector('[data-act="frame"][aria-pressed="true"]')?.focus({preventScroll:true});return;
  }
  if(k==='reply-to'){
    const received=room.me.inbox.find(item=>item.id===v);
    if(received&&person(received.from)?.active)changeView('share',received.refs?.[0]||'collage',{replyId:v});
    return;
  }
  if(k==='note-share'){const n=room.me.notes.find(x=>x.id===v);if(n)changeView('share',n.refs[0],{note:v});return;}
  if(k==='close'){closeView();return;}
  if(k==='edit'){editDraft=true;noteMsg='';draw();return;}
  if(k==='copy'){
    try{await navigator.clipboard.writeText(invite());notify('Ссылка скопирована.');}
    catch{const link=app.querySelector('[data-link]');link.focus();link.select();notify('Ссылка выделена. Её можно скопировать.');}
    return;
  }
  beginRequest();const before=room.phase;
  try{
    if(k==='discard-photo'){await photoPreparation;await clearPhotoDraft();draw();return;}
    if(['start','intro','ready','away','back','goal','cover','fastTrack','requestOriginals','readDebrief'].includes(k)){
      const message={type:k,round:room.round};
      if(k==='goal')message.done=!room.me.goalClaim;
      if(k==='cover')message.player=v;
      if(k==='ready'&&room.cooperative){const partner=app.querySelector('[data-partner]')?.value;if(partner)message.partner=partner;}
      await action(message);
    }
    if(k==='yes'||k==='no')await action({type:'vote',draft:v,yes:k==='yes'});
    noteMsg='';view=null;viewTrail=[];
    if(k==='intro'||before!==room.phase||k==='start'){tab='main';scrollTo(0,0);}
    draw();
  }catch(err){notify(err.message);if(err.status===409)needPaint=true;}finally{endRequest();}
});
apiFetch('/api/connect',{cache:'no-store'}).then(r=>r.json()).then(v=>{if(v.origin)inviteOrigin=v.origin;if(room?.phase==='lobby')draw();}).catch(()=>{});
if(code&&!token){const saved=savedReturn(code);if(saved?.pairing){returnRequest=saved;homeScreen='return';}}
if(code&&token)sync(true);else draw();

