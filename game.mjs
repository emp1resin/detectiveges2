import { ROLES, EVIDENCE, INTRO, EGOR, route, grade } from './case.mjs';

export class GameError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function check(value, message, status = 400) { if (!value) throw new GameError(message, status); }
export function randomHex(bytes = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), n => n.toString(16).padStart(2,'0')).join('');
}
function shuffle(values) {
  const arr = [...values];
  for (let i=arr.length-1;i>0;i--) {
    const n=crypto.getRandomValues(new Uint32Array(1))[0], j=Math.floor(n/4294967296*(i+1));
    [arr[i],arr[j]]=[arr[j],arr[i]];
  }
  return arr;
}
const names=['Ира','Лёня','Маша','Паша','Дина','Антон','Варя','Кирилл','Нина','Олег','Юля','Борис'];
const full=['sheet','fund','receipt','track','wide','portraits','statement'];
const deferred=new Set(['receipt','track','wide','portraits']);
const photoLimit=12;
export const MAX_PHOTOS=photoLimit;
const clip=(s,n=900)=>String(s??'').trim().slice(0,n);
const unique=items=>[...new Set(items)];
const roleOf=p=>ROLES.find(r=>r.id===p.role);
const active=r=>r.players.filter(p=>p.active);
const voters=r=>active(r).filter(p=>!p.bot);
const record=(r,msg)=>{r.news.unshift({id:randomHex(5),round:r.round,text:msg});r.news=r.news.slice(0,20)};
function player(name, token, bot=false) {
  return {id:randomHex(8),name,token,restore:bot?'':randomHex(6).toUpperCase(),bot,active:true,role:null,intro:false,ready:false,
    have:['collage'],notes:[],inbox:[],goalClaim:false,goalPeer:null,takeover:[],actions:[],lastBotRound:0};
}
export function createRoom(code,body) {
  const size=Number(body.size);
  check(Number.isInteger(size)&&size>=7&&size<=10,'Выберите от семи до десяти участников.');
  check(['duo','company'].includes(body.mode),'Выберите режим комнаты.');
  const name=clip(body.name,32);check(name,'Введите своё имя.');
  const host=player(name,body.claim);
  return {code,size,mode:body.mode,host:host.id,phase:'lobby',round:0,version:0,created:Date.now(),updated:Date.now(),players:[host],board:['collage'],
    boardNotes:[],photos:{},news:[],history:[],proposal:null,attempts:0,answer:null,cross:[],result:null,receipts:[]};
}
export function joinRoom(r,body) {
  const old=r.players.find(p=>p.token===body.claim&&!p.bot);
  if(old)return old;
  check(r.phase==='lobby','Эта партия уже началась. Для возврата используйте личный код.',409);
  const name=clip(body.name,32);
  check(name,'Введите своё имя.');
  check(!r.players.some(p=>p.name.toLowerCase()===name.toLowerCase()),'Такое имя уже есть. Добавьте первую букву фамилии.',409);
  check(r.players.length<(r.mode==='duo'?2:r.size),'В комнате все места заняты.',409);
  const p=player(name,body.claim); r.players.push(p);return p;
}
export function restore(r,body) {
  const existing=r.players.find(p=>p.token===body.claim&&!p.bot);if(existing)return existing;
  const p=r.players.find(x=>!x.bot&&x.restore===String(body.recovery??'').toUpperCase().replace(/[^A-Z0-9]/g,''));
  check(p,'Код восстановления не подошёл.',403);
  p.token=body.claim;p.restore=randomHex(6).toUpperCase();return p;
}
function grant(p,ids){p.have=unique([...p.have,...ids.filter(id=>EVIDENCE[id])]);}
function publicDocs(r,ids){r.board=unique([...r.board,...ids.filter(id=>EVIDENCE[id]||r.photos[id])]);}
function visible(r,p,id){return p.have.includes(id)||r.board.includes(id);}
function evidence(r,id){return EVIDENCE[id]||r.photos[id];}
function checkedRefs(r,p,raw,onlyBoard=false) {
  const refs=unique((Array.isArray(raw)?raw:[]).slice(0,12));
  check(refs.every(id=>typeof id==='string'&&evidence(r,id)&&(onlyBoard?r.board.includes(id):visible(r,p,id))),onlyBoard?'Для общего запроса положите выбранный источник на общую доску.':'Этот источник ещё не открыт.',409);
  return refs;
}
function requireText(raw,n=900){const text=clip(raw,n);check(text.length>0,'Напишите своими словами, что хотите сообщить.');return text;}
function giveRound(r,n) {
  r.phase='round';r.round=n;r.proposal=null;r.attempts=0;r.cross=[];
  for(const p of r.players){
    p.ready=p.bot;
    const job=roleOf(p).rounds[n-1];
    if(p.active)grant(p,(job.grant??[]).filter(id=>!deferred.has(id)));
  }
  for(const p of r.players.filter(p=>!p.active)){
    const recipient=active(r).filter(x=>!x.bot).sort((a,b)=>a.takeover.length-b.takeover.length)[0];
    if(recipient){const job=roleOf(p).rounds[n-1];grant(recipient,(job.grant??[]).filter(id=>!deferred.has(id)));recipient.takeover.push({round:n,zone:job.zone,prompt:job.prompt});}
  }
}
function start(r,p){
  check(p.id===r.host,'Начать может организатор.',403);
  check(r.phase==='lobby','Партия уже началась.',409);
  const need=r.mode==='duo'?2:r.size;check(r.players.length===need,'Для старта нужны участники, указанные в комнате.',409);
  if(r.mode==='duo') {
    for(const n of names){if(r.players.length===r.size)break;if(!r.players.some(x=>x.name===n))r.players.push(player(n,'',true));}
  }
  const deck=shuffle(ROLES.slice(0,r.size));r.players.forEach((v,i)=>{v.role=deck[i].id;v.intro=v.bot});
  giveRound(r,1);record(r,'Редакция собралась. Открыта первая пересылка.');
}
function checkReady(r){
  if(r.phase!=='round'||!active(r).every(p=>p.ready))return;
  r.proposal=null;r.attempts=0;
  if(r.round===3){r.phase='verdict';publicDocs(r,[...full,'veraTape','levTape']);record(r,'Вердикт. Семь архивных материалов и обе записи доступны всей редакции.');}
  else {r.phase='council';record(r,'Совет начался. Сформулируйте общий запрос.');}
}
function setActive(r,p,state){
  check(r.phase!=='lobby'&&r.phase!=='done','Сейчас пауза недоступна.',409);
  if(p.active===state)return;
  if(!state){
    check(voters(r).length>1&&r.players.filter(x=>!x.active).length<2,'Сейчас оставайтесь в комнате: нужен ещё один активный участник.',409);
    p.active=false;p.ready=false;
    const hand=voters(r).sort((a,b)=>a.takeover.length-b.takeover.length)[0];
    if(r.phase==='round'&&hand){
      const job=roleOf(p).rounds[r.round-1];grant(hand,p.have.filter(x=>!!EVIDENCE[x]));
      hand.takeover.push({round:r.round,zone:job.zone,prompt:job.prompt});hand.ready=false;
      record(r,p.name+' отошёл. Текущее поручение подхватывает '+hand.name+'.');
    }
  } else {p.active=true;p.ready=false;grant(p,(roleOf(p).rounds[r.round-1]?.grant??[]).filter(id=>!deferred.has(id)));record(r,p.name+' снова в партии.');}
  if(r.proposal){r.proposal=null;record(r,'Состав активных участников изменился. Утвердите общую редакцию заново.');}
  checkReady(r);
}
function botReply(r,bot,to){
  const job=roleOf(bot).rounds[r.round-1];const actual=[...(job.grant??[]),...bot.have].filter(id=>id!=='collage'&&visible(r,bot,id));
  const id=actual[0]??'collage';grant(to,[id]);const body='У меня есть «'+evidence(r,id).title+'». Передаю копию из своего досье.';
  to.inbox.unshift({id:randomHex(7),from:bot.id,text:body,refs:[id],round:r.round});
}
function deliver(r,p,b){
  const refs=checkedRefs(r,p,b.refs);const note=p.notes.find(n=>n.id===b.note);
  const text=note?note.text:clip(b.text,700);
  check(refs.length||text,'Выберите материал или заметку.');
  const item={id:randomHex(8),from:p.id,text,refs,round:r.round};
  if(b.to==='board'){
    publicDocs(r,refs);
    if(text)r.boardNotes.unshift(item);
    record(r,p.name+' передаёт материал на общую доску.');
  }else{
    const peer=active(r).find(v=>v.id===b.to&&v.id!==p.id);check(peer,'Выберите действующего коллегу.',409);
    peer.have=unique([...peer.have,...refs]);peer.inbox.unshift(item);
    if(peer.bot&&r.phase==='round')botReply(r,peer,p);
  }
  p.actions.push({kind:'share',to:b.to,refs,round:r.round});
}
function advance(r,branch,answer,question){
  r.history.push({round:r.round,branch,question,answer});
  if(r.round===1){
    giveRound(r,2);
    if(branch==='family'){publicDocs(r,['receipt']);r.cross=['track'];}
    else if(branch==='sound'){publicDocs(r,['track']);r.cross=['receipt'];}
    else {publicDocs(r,['sheetFront','receiptFold','audioClip']);r.cross=['receipt','track'];}
  }else{
    giveRound(r,3);
    publicDocs(r,['levTape']);
    if(branch==='wide'){publicDocs(r,['wide']);r.cross=['portraits'];}
    else if(branch==='portraits'){publicDocs(r,['portraits']);r.cross=['wide'];}
    else {publicDocs(r,['wideEdge','sheet']);r.cross=['wide','portraits'];}
  }
  r.answer=answer;record(r,'Архив ответил на запрос. Открыт раунд '+r.round+'.');
}
function newProposal(r,p,b){
  check(r.phase==='council'||r.phase==='verdict','Сейчас идёт другой этап.',409);
  check(!r.proposal||r.proposal.author===p.id,'Действующий докладчик редактирует вопрос.',409);
  const refs=checkedRefs(r,p,b.refs,true);
  check(refs.length>0,'Приложите хотя бы один материал с общей доски.');
  if(r.phase==='verdict'){
    const form={who:requireText(b.who),lie:clip(b.lie),why:clip(b.why),proof:clip(b.proof,1700),refs};
    if(!b.keep&&grade(form).outcome==='review')return {clarify:'Уточните своими словами, кого вы обвиняете и какое наблюдение связывает материалы. Можно сохранить исходную формулировку для разбора.'};
    r.proposal={id:randomHex(7),author:p.id,form,refs,votes:{},text:form.who};
  }else{
    const text=requireText(b.text);const matched=route(r.round,text,refs);
    if(matched.branch==='clarify'&&!b.keep){return {clarify:matched.answer||'Что проверить в первую очередь?'};}
    r.proposal={id:randomHex(7),author:p.id,text,refs,votes:{},branch:matched.branch==='clarify'?'neutral':matched.branch,reply:matched.answer};
  }
  return {};
}
function vote(r,p,b){
  const d=r.proposal;check(d&&d.id===b.draft,'Редакция запроса изменилась. Перечитайте её.',409);
  check(typeof b.yes==='boolean','Выберите, согласны ли вы отправить этот текст.');
  d.votes[p.id]=b.yes;const members=voters(r);const yes=members.filter(m=>d.votes[m.id]===true).length;
  const no=members.filter(m=>d.votes[m.id]===false).length;
  if(yes>members.length/2){
    if(r.phase==='verdict'){
      r.result={...grade(d.form),form:d.form};r.phase='done';r.proposal=null;record(r,'Общий протокол закрыт.');
    }else advance(r,d.branch,d.reply,d.text);
  }else if(no>members.length/2||yes+no===members.length){
    r.proposal=null;r.attempts++;
    if(r.attempts<2){record(r,'Верните формулировку на обсуждение. У каждого сохранились материалы.');return;}
    if(r.phase==='verdict'){r.phase='done';r.result={outcome:'open',title:'Общего вердикта нет',points:null,checks:[],reasons:['Две редакции протокола не набрали большинства.']};}
    else advance(r,'neutral','Большинство не сложилось. Архив открыл короткие выписки по обоим направлениям.',d.text);
  }
}
export function act(r,p,b){
  if(b.type==='start'){start(r,p);return {};}
  if(b.type==='away'||b.type==='back'){setActive(r,p,b.type==='back');return {};}
  check(p.active,'Вы на паузе. Сначала вернитесь к работе.',409);
  if(b.type==='intro'){p.intro=true;return {};}
  if(b.type==='note'){
    check(['round','council','verdict'].includes(r.phase),'Редакционные записи для этой партии закрыты.',409);
    const refs=checkedRefs(r,p,b.refs);check(refs.length,'Приложите материал.');check(p.notes.length<100,'Досье заполнено.');
    const text=requireText(b.text),round=Math.max(1,Math.min(r.round,Number(b.round)||r.round));
    p.notes.unshift({id:randomHex(8),text,refs,round});return {};
  }
  if(b.type==='share'){check(r.phase!=='lobby'&&r.phase!=='done','Передача сейчас недоступна.',409);deliver(r,p,b);return {};}
  if(b.type==='ready'){
    check(r.phase==='round'&&b.round===r.round,'Раунд уже сменился.',409);
    check(p.intro&&p.notes.some(note=>note.round===r.round),'Сначала запишите наблюдение или свой вопрос по материалу.');
    p.ready=true;checkReady(r);return {};
  }
  if(b.type==='ask'){
    check(r.phase==='round'&&r.round>=2&&b.round===r.round,'Эта сверка сейчас недоступна.',409);
    const refs=checkedRefs(r,p,b.refs);check(refs.length,'Приложите свой материал.');
    const text=requireText(b.text);const answer=route(r.round===2?1:2,text,refs);
    if(answer.branch==='clarify')return {clarify:answer.answer};
    const requested={family:'receipt',sound:'track',image:'sheetFront',wide:'wide',portraits:'portraits'}[answer.branch];
    if(r.round===2&&(refs.some(id=>id==='statement'||id==='fund')||answer.branch==='family'))publicDocs(r,['veraTape']);
    if(requested){
      grant(p,[requested]);r.cross=r.cross.filter(x=>x!==requested);p.inbox.unshift({id:randomHex(7),from:'archive',text:answer.answer,refs:[requested],round:r.round});
    }else p.inbox.unshift({id:randomHex(7),from:'archive',text:'Такого материала в описи нет. Вопрос сохранён.',refs:[],round:r.round});
    p.actions.push({kind:'ask',refs,round:r.round});return {};
  }
  if(b.type==='propose')return newProposal(r,p,b);
  if(b.type==='vote'){vote(r,p,b);return {};}
  if(b.type==='goal'){check(r.phase!=='done','Эпилог уже открыт.',409);p.goalClaim=Boolean(b.done);return {};}
  throw new GameError('Неизвестное действие.');
}
export function addPhoto(r,p,id,caption){
  check(p.active&&!['lobby','done'].includes(r.phase),'Загрузка сейчас закрыта.',409);
  check(Object.keys(r.photos).length<MAX_PHOTOS,'В репетиции можно сохранить до 12 фотографий.');
  r.photos[id]={id,title:clip(caption,65)||'Фото игрока '+p.name,kind:'Фотография участника',body:'Фотография добавлена участником '+p.name+'.',photo:true,stamp:'Раунд '+r.round};
  p.have.push(id);
}
export function summary(r,p){
  const started=r.phase!=='lobby',isEnd=r.phase==='done';
  const people=r.players.map(v=>({id:v.id,name:v.name,bot:v.bot,active:v.active,ready:v.ready,
    role:started?{name:roleOf(v).name,job:roleOf(v).job}:null}));
  const docs={};for(const id of unique([...r.board,...p.have])){const data=evidence(r,id);if(data)docs[id]={...data,id};}
  const role=started?roleOf(p):null;
  const me={id:p.id,name:p.name,active:p.active,intro:p.intro,ready:p.ready,goalClaim:p.goalClaim,recovery:p.restore,
    role:role?{name:role.name,age:role.age,job:role.job,intro:role.intro,secret:role.secret,goal:role.goal}:null,
    task:role?role.rounds[r.round-1]:null,have:p.have,notes:p.notes,inbox:p.inbox,takeover:p.takeover.filter(x=>x.round===r.round)};
  if(me.task)me.task={zone:me.task.zone,prompt:me.task.prompt,grant:me.task.grant.filter(id=>docs[id])};
  let draft=null;if(r.proposal){const d=r.proposal;draft={id:d.id,author:d.author,refs:d.refs,text:d.text,form:d.form??null,yes:Object.values(d.votes).filter(v=>v).length,voted:Object.keys(d.votes).length,mine:d.votes[p.id]??null};}
  let personal=null;if(isEnd)personal=r.players.map(v=>{const role=roleOf(v);const family=r.history[0]?.branch==='family';return {name:v.name,role:role.name,goal:role.goal,status:v.bot?'Учебный участник':role.id==='raya'?(family?'Достигнута · запрос совета':'Первым был другой запрос'):v.goalClaim?'Выполнено · самоотметка':'Выполнение не отмечено'};});
  return {code:r.code,size:r.size,mode:r.mode,phase:r.phase,round:r.round,rev:r.version,host:r.host,me,players:people,
    docs,board:r.board,boardNotes:r.boardNotes,news:r.news.slice(0,5),answer:r.answer,history:r.history,proposal:draft,attempts:r.attempts,
    voters:voters(r).length,result:isEnd?r.result:null,personal,intro:started?{narrator:INTRO,egor:EGOR}:null};
}

