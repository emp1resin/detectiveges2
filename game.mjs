import { ROLES, EVIDENCE, INTRO, EGOR, DEBRIEF } from './case.mjs';
import { route, grade } from './answers.mjs';
import { DIALOGUE } from './voices.mjs';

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
    have:[],notes:[],inbox:[],goalClaim:false,goalPeer:null,takeover:[],actions:[],lastBotRound:0};
}
export function createRoom(code,body) {
  const size=Number(body.size);
  check(Number.isInteger(size)&&size>=7&&size<=10,'Выберите от семи до десяти участников.');
  check(['duo','company'].includes(body.mode),'Выберите режим комнаты.');
  const name=clip(body.name,32);check(name,'Введите своё имя.');
  const host=player(name,body.claim);
  return {code,size,mode:body.mode,cooperative:body.cooperative===true,host:host.id,phase:'lobby',round:0,version:0,created:Date.now(),updated:Date.now(),players:[host],board:[],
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
  bindDevice(r,p,body.claim);return p;
}
function bindDevice(r,p,claim){
  p.token=claim;p.restore=randomHex(6).toUpperCase();
  r.returnRequests=(r.returnRequests??[]).filter(request=>request.player!==p.id);
}
export function requestReturn(r,body,now=Date.now()){
  const prior=r.players.find(p=>!p.bot&&p.token===body.claim);
  if(prior)return {p:prior,readOnly:true};
  const name=clip(body.name,32).toLocaleLowerCase('ru');
  const player=r.players.find(p=>!p.bot&&p.name.toLocaleLowerCase('ru')===name);
  check(player,'Введите имя, которое вы указали при первом входе.',404);
  check(player.id!==r.host,'Организатор возвращает свою роль по личному коду из профиля.',409);
  r.returnRequests=(r.returnRequests??[]).filter(q=>q.expiresAt>now);
  const existing=r.returnRequests.find(q=>q.claim===body.claim);
  if(existing){
    check(existing.player===player.id,'Этот запрос уже создан для другого имени.',409);
    return {readOnly:true,extra:{pairing:existing.pairing,expiresAt:existing.expiresAt}};
  }
  check(r.returnRequests.length<24,'В комнате есть незавершённые запросы на возврат. Используйте личный код или повторите через десять минут.',409);
  const ticket={player:player.id,claim:body.claim,pairing:randomHex(4).toUpperCase(),expiresAt:now+600000};
  r.returnRequests.push(ticket);
  return {extra:{pairing:ticket.pairing,expiresAt:ticket.expiresAt}};
}
function approveReturn(r,p,b){
  check(p.id===r.host,'Возврат роли подтверждает организатор.',403);
  const pairing=clip(b.pairing,20).replace(/[\s-]/g,'').toUpperCase();
  const ticket=(r.returnRequests??[]).find(q=>q.player===b.player&&q.pairing===pairing&&q.expiresAt>Date.now());
  check(ticket,'Код и имя не совпали или прошло десять минут. Сверьте их с новым телефоном.',409);
  const target=r.players.find(x=>x.id===ticket.player&&!x.bot&&x.id!==p.id);
  check(target,'Участник не найден.',404);bindDevice(r,target,ticket.claim);
}
function grant(p,ids){p.have=unique([...p.have,...ids.filter(id=>EVIDENCE[id])]);}
function publicDocs(r,ids){r.board=unique([...r.board,...ids.filter(id=>EVIDENCE[id]||r.photos[id])]);}
function visible(r,p,id){return p.have.includes(id)||r.board.includes(id);}
function evidence(r,id){return EVIDENCE[id]||r.photos[id];}
const clipDocs={'03':'audioClip','04':'audioClip','05':'egorShort','06':'ingaAlibi','07':'levVoice','12':'veraTape','13':'veraTape','14':'levTape'};
function specialCues(r,p){
  if(r.round<2)return [];
  const found=[];
  const sourceHolders=r.players.filter(member=>['lada','misha'].includes(member.role));
  const teams=sourceHolders.map(owner=>[owner,...r.players.filter(helper=>helper.active&&helper.takeover.some(job=>job.round===r.round&&job.ownerId===owner.id))]);
  if(teams.length===2&&teams.some(team=>team.includes(p))&&teams.every(team=>team.some(member=>visible(r,member,'receipt')))&&visible(r,p,'receipt'))found.push('10');
  if(visible(r,p,'wideEdge')&&visible(r,p,'sheetFront'))found.push('11');
  return found;
}
export function saveVoiceAccess(r){
  if(r.round<2)return;
  for(const p of r.players.filter(member=>!member.bot)){
    const earned=specialCues(r,p);
    if(earned.length)p.voiceIds=unique([...(p.voiceIds??[]),...earned]);
  }
}
function roomVoices(r,p){
  if(r.phase==='lobby')return [];
  const plays=new Map([['01',null],['02',null]]);
  for(const [id,doc] of Object.entries(clipDocs))if(visible(r,p,doc))plays.set(id,doc);
  const first=r.history.find(council=>council.round===1)?.branch;
  if(first==='family'&&visible(r,p,'receipt'))plays.set('08','receipt');
  if(first==='sound'&&visible(r,p,'track'))plays.set('09','track');
  for(const id of unique([...(p.voiceIds??[]),...specialCues(r,p)]))plays.set(id,id==='10'?'receipt':null);
  if(r.phase==='done'&&r.result&&(r.clockLevel!==3||p.readDebrief)){
    const result=r.result;
    if(result.outcome==='solved'){plays.set('15',null);plays.set('16',null);}
    else if(result.outcome==='wrong'){
      const subject=result.subject??(result.form?grade(result.form).subject:null);
      if(['egor','lev'].includes(subject)){plays.set('17',null);plays.set(subject==='egor'?'18':'19',null);}
    }else if(result.outcome==='guess')plays.set('20',null);
    else if(result.outcome==='open')plays.set(result.form?'21':'22',null);
  }
  return DIALOGUE.filter(cue=>plays.has(cue.id)).map(cue=>({...cue,doc:plays.get(cue.id)}));
}
export function playableFile(r,p,key){
  if(r.phase==='lobby')return null;
  if(key==='prospekt')return visible(r,p,'proofA')||visible(r,p,'proofB')?'assets/prospekt.jpg':null;
  if(key==='roof')return visible(r,p,'folioLeaf')?'assets/roof-proof.jpg':null;
  if(key==='collage')return visible(r,p,'collage')?'assets/dossier.webp':null;
  const cue=roomVoices(r,p).find(v=>key==='voice-'+v.id);
  if(!cue)return null;
  if(cue.id==='12')return 'assets/vera.wav';
  if(cue.id==='14')return 'assets/lev.wav';
  return 'assets/audio/'+cue.id+(['03','04'].includes(cue.id)?'.wav':'.mp3');
}
function checkedRefs(r,p,raw,onlyBoard=false) {
  const refs=unique((Array.isArray(raw)?raw:[]).slice(0,12));
  check(refs.every(id=>typeof id==='string'&&evidence(r,id)&&(onlyBoard?r.board.includes(id):visible(r,p,id))),onlyBoard?'Для общего запроса положите выбранный источник на общую доску.':'Этот источник ещё не открыт.',409);
  return refs;
}
function requireText(raw,n=900){const text=clip(raw,n);check(text.length>0,'Напишите своими словами, что хотите сообщить.');return text;}
const inspectionRefs={2:{witness:'folioLeaf',reader:'roofDate'},3:{witness:'cueMark',reader:'cueLog'}};
function issueInspection(r,n){
  if(!r.printTeam||!inspectionRefs[n])return;
  const eligible=voters(r);
  const previous=r.inspectionTeam||r.printTeam;
  const unused=eligible.filter(p=>!Object.values(previous).includes(p.id));
  // Give a third pair a turn in larger groups before anyone repeats.
  const firstPair=Object.values(r.printTeam);
  const next=[...unused.filter(p=>!firstPair.includes(p.id)),...unused.filter(p=>firstPair.includes(p.id))];
  for(const id of [previous.reader,previous.witness]){
    const p=eligible.find(player=>player.id===id);
    if(p)next.push(p);
  }
  r.inspectionTeam={};
  for(const [index,seat] of ['witness','reader'].entries()){
    const ref=inspectionRefs[n][seat],holder=next[index];
    if(holder){r.inspectionTeam[seat]=holder.id;grant(holder,[ref]);}
    else if(next[0])grant(next[0],[ref]);
  }
}
function giveRound(r,n) {
  r.phase='round';r.round=n;r.proposal=null;r.attempts=0;r.cross=[];
  for(const p of r.players){
    p.ready=p.bot;
    const job=roleOf(p).rounds[n-1];
    if(p.active)grant(p,(job.grant??[]).filter(id=>!deferred.has(id)));
  }
  issueInspection(r,n);
  assignCover(r);
}
function assignCover(r){
  const hands=voters(r);
  if(!hands.length||r.phase!=='round')return;
  const need=r.players.filter(p=>!p.active&&!p.bot);
  const owners=new Set();
  for(const holder of r.players){
    holder.takeover=holder.takeover.filter(task=>{
      if(task.round!==r.round)return true;
      if(!holder.active||holder.bot||!need.some(person=>person.id===task.ownerId)||owners.has(task.ownerId))return false;
      owners.add(task.ownerId);return true;
    });
  }
  const count=holder=>holder.takeover.filter(task=>task.round===r.round).length;
  for(const owner of need.filter(person=>!owners.has(person.id))){
    const holder=hands.reduce((best,next)=>count(next)<count(best)?next:best);
    const job=roleOf(owner).rounds[r.round-1];
    grant(holder,job.grant.filter(id=>!deferred.has(id)||visible(r,owner,id)));
    holder.takeover.push({round:r.round,ownerId:owner.id,ownerName:owner.name,
      zone:job.zone,prompt:job.prompt,onSite:job.onSite,alternative:job.alternative});
    holder.ready=false;
    record(r,'Поручение от '+owner.name+' принимает '+holder.name+'.');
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
  publicDocs(r,['collage']);
  const humanPlayers=r.players.filter(member=>!member.bot);
  const witness=humanPlayers.find(member=>roleOf(member).name==='Миша')||humanPlayers[0];
  const readers=humanPlayers.filter(member=>member.id!==witness.id);
  const reader=readers.find(member=>roleOf(member).name==='Лада')||readers[0];
  r.printTeam={witness:witness.id,reader:reader.id};
  grant(witness,['proofA','proofB']);
  grant(reader,['proofMail']);
  r.startedAt=Date.now();giveRound(r,1);record(r,'Редакция собралась. Открыта первая пересылка.');
}
function checkReady(r){
  if(r.phase!=='round'||!active(r).every(p=>p.ready))return;
  r.proposal=null;r.attempts=0;
  if(r.round===3){r.phase='verdict';record(r,'Команда закончила сверку. Можно составить вердикт или запросить оригиналы из архива.');}
  else {r.phase='council';record(r,'Совет начался. Сформулируйте общий запрос.');}
}
const minute=60000;
function schedule(r){
  if(r.mode!=='company'||!r.startedAt)return null;
  return {startedAt:r.startedAt,archiveAt:r.startedAt+75*minute,verdictAt:r.startedAt+80*minute,
    closeAt:r.startedAt+87*minute,level:r.clockLevel??0};
}
function openTimedVerdict(r){
  if(r.phase==='verdict'||r.phase==='done')return;
  if(r.phase==='round'){
    const activeHumans=voters(r);
    const editor=activeHumans.find(p=>p.ready)??activeHumans.find(p=>p.id===r.host)??activeHumans[0];
    if(editor){
      for(const author of activeHumans.filter(p=>p!==editor&&!p.ready)){
        const job=roleOf(author).rounds[r.round-1];
        editor.takeover.push({round:3,ownerId:author.id,ownerName:author.name,
          zone:job.zone,prompt:job.prompt,onSite:job.onSite,alternative:job.alternative});
      }
      record(r,'Оставшиеся поручения для финальной сверки получает '+editor.name+'.');
    }
  }
  r.round=3;r.phase='verdict';r.proposal=null;r.attempts=0;r.cross=[];
  record(r,'Начался вердикт. Оригиналы можно запросить из архива.');
}
function requestOriginals(r,p){
  if(r.archiveRequested)return;
  r.archiveRequested=true;
  publicDocs(r,[...full,'veraTape','levTape',...(r.printTeam?['printRun']:[])]);
  record(r,p.name+' запросил оригиналы для команды. Архив положил копии на доску.');
}
export function advanceClock(r,now){
  const timer=schedule(r);
  if(!timer||r.phase==='lobby'||r.phase==='done')return false;
  if(now>=timer.closeAt){
    openTimedVerdict(r);r.phase='done';r.clockLevel=3;r.proposal=null;
    r.result={outcome:'open',points:null,title:'Общего вердикта нет',checks:[],reasons:['Время на совместный ответ истекло. Редакция не утвердила обвинение.']};
    record(r,'Открыт разбор дела. Все материалы остались в досье.');return true;
  }
  if(now>=timer.verdictAt&&timer.level<2){openTimedVerdict(r);r.clockLevel=2;return true;}
  if(now>=timer.archiveAt&&timer.level<1){
    r.clockLevel=1;record(r,'Прошло 75 минут. Организатор может открыть финальные материалы для всей редакции.');return true;
  }
  return false;
}
function setActive(r,p,state){
  check(r.phase!=='lobby'&&r.phase!=='done','Сейчас пауза недоступна.',409);
  if(p.active===state)return;
  if(!state){
    check(voters(r).length>1&&r.players.filter(x=>!x.active).length<2,'Сейчас оставайтесь в комнате: нужен ещё один активный участник.',409);
    p.active=false;p.ready=false;
    if(r.phase==='round'&&r.inspectionTeam&&inspectionRefs[r.round]){
      for(const [seat,owner] of Object.entries(r.inspectionTeam)){
        if(owner!==p.id)continue;
        const ref=inspectionRefs[r.round][seat];
        const others=voters(r).filter(member=>!Object.values(r.inspectionTeam).includes(member.id));
        const sub=others.find(member=>!member.ready)||others[0];
        if(sub){r.inspectionTeam[seat]=sub.id;sub.ready=false;grant(sub,[ref]);}
        else {const remaining=voters(r)[0];if(remaining)grant(remaining,[ref]);}
      }
    }
    if(r.round===1&&r.phase==='round'&&r.printTeam){
      for(const [seat,owner] of Object.entries(r.printTeam)){
        if(owner!==p.id)continue;
        const refs=seat==='reader'?['proofMail']:['proofA','proofB'];
        const substitute=voters(r).find(member=>!member.ready&&!Object.values(r.printTeam).includes(member.id));
        if(substitute){r.printTeam[seat]=substitute.id;grant(substitute,refs);}
        else {const remaining=voters(r)[0];if(remaining)grant(remaining,refs);}
      }
    }
    record(r,p.name+' сейчас на паузе.');
  } else {p.active=true;p.ready=false;grant(p,(roleOf(p).rounds[r.round-1]?.grant??[]).filter(id=>!deferred.has(id)));record(r,p.name+' снова в партии.');}
  assignCover(r);
  if(r.proposal){r.proposal=null;record(r,'Состав активных участников изменился. Утвердите общую редакцию заново.');}
  checkReady(r);
}
function botReply(r,bot,to){
  const job=roleOf(bot).rounds[r.round-1];const actual=[...(job.grant??[]),...bot.have].filter(id=>id!=='collage'&&visible(r,bot,id));
  const id=actual[0]??'collage';grant(to,[id]);const body='У меня есть «'+evidence(r,id).title+'». Передаю копию из своего досье.';
  to.inbox.unshift({id:randomHex(7),from:bot.id,text:body,refs:[id],round:r.round});
}
function deliver(r,p,b){
  const note=b.note?p.notes.find(n=>n.id===b.note):null;
  check(!b.note||note,'Этой записи уже нет в вашем досье.',409);
  const refs=checkedRefs(r,p,note?note.refs:b.refs);
  const text=note?note.text:clip(b.text,700);
  check(refs.length||text,'Выберите материал или заметку.');
  const sentRound=Math.max(1,Math.min(r.round,Number(b.round)||r.round));
  const item={id:randomHex(8),from:p.id,text,refs,round:sentRound};
  if(b.to==='board'){
    publicDocs(r,refs);
    if(text)r.boardNotes.unshift(item);
    record(r,p.name+' передаёт материал на общую доску.');
  }else{
    const peer=active(r).find(v=>v.id===b.to&&v.id!==p.id);check(peer,'Выберите действующего коллегу.',409);
    peer.have=unique([...peer.have,...refs]);peer.inbox.unshift(item);
    if(peer.bot&&r.phase==='round'&&sentRound===r.round)botReply(r,peer,p);
  }
  p.actions.push({kind:'share',to:b.to,refs,round:sentRound});
}
function replySources(round,branch){
  if(round===1){
    if(branch==='printRun')return ['printRun'];
    if(branch==='family')return ['receipt'];
    if(branch==='sound')return ['track'];
    return branch==='image'?['sheetFront']:[];
  }
  if(branch==='wide')return ['wide','levTape'];
  if(branch==='portraits')return ['portraits','levTape'];
  return [];
}
function advance(r,branch,answer,question){
  const round=r.round, refs=replySources(round,branch);
  r.history.push({round,branch,question,answer,refs});
  giveRound(r,round+1);
  publicDocs(r,refs);
  r.cross=(round===1?['receipt','track']:['wide','portraits']).filter(id=>!refs.includes(id));
  r.answer=answer;record(r,'Архив ответил на запрос. Открыт раунд '+r.round+'.');
}
function newProposal(r,p,b){
  check(r.phase==='council'||r.phase==='verdict','Сейчас идёт другой этап.',409);
  if(b.phase!==undefined)check(b.phase===r.phase&&b.round===r.round,'Раунд сменился. Прочитайте задание нового совета.',409);
  if(Object.hasOwn(b,'baseDraft'))check(b.baseDraft===(r.proposal?.id??null),'Коллега обновил текст. Перечитайте текущую версию.',409);
  check(!r.proposal||r.proposal.author===p.id,'Действующий докладчик редактирует вопрос.',409);
  const refs=checkedRefs(r,p,b.refs,true);
  check(refs.length>0,'Приложите хотя бы один материал с общей доски.');
  if(r.phase==='verdict'){
    const form={who:requireText(b.who),lie:clip(b.lie),why:clip(b.why),proof:clip(b.proof,1700),refs};
    const assessment=grade(form);
    if(!b.keep&&assessment.outcome==='review')return {clarify:assessment.clarification||'Напишите отдельной фразой свой вывод. Можно оставить исходный текст для разбора.'};
    r.proposal={id:randomHex(7),author:p.id,form,refs,votes:{},text:form.who};
  }else{
    const text=requireText(b.text);const matched=route(r.round,text,refs);
    if(matched.branch==='clarify'&&!b.keep){return {clarify:matched.answer||'Что проверить в первую очередь?'};}
    const neutral=matched.branch==='clarify';
    r.proposal={id:randomHex(7),author:p.id,text,refs,votes:{},branch:neutral?'neutral':matched.branch,
      reply:neutral?'Архив сохранил вопрос в вашей формулировке.':matched.answer};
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
    else advance(r,'neutral','Команда не согласовала запрос. Вы можете продолжать по материалам, которые уже получили.',d.text);
  }
}
export function act(r,p,b){
  if(b.type==='readDebrief'){check(r.phase==='done','Разбор откроется после игры.',409);p.readDebrief=true;return {};}
  if(b.type==='start'){start(r,p);return {};}
  if(b.type==='away'||b.type==='back'){setActive(r,p,b.type==='back');return {};}
  if(b.type==='approveReturn'){approveReturn(r,p,b);return {};}
  if(b.type==='cover'){
    check(p.id===r.host,'Передать поручение другого игрока может организатор.',403);
    const target=r.players.find(member=>member.id===b.player&&!member.bot&&member.id!==p.id);
    check(target,'Выберите участника, который отошёл.',400);setActive(r,target,false);return {};
  }
  if(b.type==='fastTrack'){
    check(p.id===r.host,'Архив для всей группы открывает организатор.',403);
    check(r.mode==='company'&&r.clockLevel===1&&['round','council'].includes(r.phase),'Ускоренная сверка сейчас недоступна.',409);
    openTimedVerdict(r);requestOriginals(r,p);r.clockLevel=2;return {};
  }
  check(p.active,'Вы на паузе. Сначала вернитесь к работе.',409);
  if(b.type==='requestOriginals'){
    check(r.phase==='verdict','Запрос оригиналов откроется перед вердиктом.',409);
    requestOriginals(r,p);return {};
  }
  if(b.type==='intro'){check(r.phase!=='lobby','Сначала организатор раздаёт роли.',409);p.intro=true;return {};}
  if(b.type==='filePrint'){
    check(r.phase==='round'&&r.round===1&&b.round===1&&p.intro&&!p.ready,'Первый ход уже закрыт.',409);
    const seat=Object.keys(r.printTeam||{}).find(key=>r.printTeam[key]===p.id);
    check(seat,'Это поручение находится у другого участника.',409);
    const titles={proofA:'Оттиск А',proofB:'Оттиск Б',unknown:'Пока установить не удалось'};
    const refs=seat==='reader'?['proofMail']:['proofA','proofB'];
    const observation=requireText(b.text,450);
    if(seat==='witness')check(Object.hasOwn(titles,b.choice),'Отметьте оттиск или сохраните сомнение.');
    const text=seat==='reader'?'Письмо Егора. '+observation:'Сверка оттисков. '+titles[b.choice]+'. '+observation;
    check(p.notes.length<100,'Блокнот заполнен.');
    if(p.notes.some(note=>note.print&&note.text===text))return {};
    const note={id:randomHex(8),text,refs,round:1,print:true};
    p.notes.unshift(note);
    deliver(r,p,{to:'board',refs,text,round:1});
    return {};
  }
  if(b.type==='fileInspection'){
    check(r.phase==='round'&&b.round===r.round&&inspectionRefs[r.round]&&p.intro&&!p.ready,'Этот ход уже завершён.',409);
    const seat=Object.keys(r.inspectionTeam||{}).find(key=>r.inspectionTeam[key]===p.id);
    check(seat,'Это материал напарника.',409);
    const ref=inspectionRefs[r.round][seat],observation=requireText(b.text,650);
    const stripOptions={first:['strip1'],second:['strip2'],both:['strip1','strip2']};
    const selectStrip=r.round===3&&seat==='reader';
    if(selectStrip)check(Object.hasOwn(stripOptions,b.choice),'Выберите полосу, которую хотите посмотреть.');
    check(p.notes.length<100,'Блокнот заполнен.');
    const strips=selectStrip?stripOptions[b.choice]:[];
    if(p.notes.some(note=>note.inspection&&note.round===r.round&&note.text===observation&&note.choice===(selectStrip?b.choice:null)))return {};
    const refs=[ref,...strips];
    grant(p,strips);
    p.notes.unshift({id:randomHex(8),text:observation,refs,round:r.round,inspection:true,choice:selectStrip?b.choice:null});
    deliver(r,p,{to:'board',refs,text:observation,round:r.round});
    return {};
  }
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
    const colleagues=voters(r).filter(other=>other.id!==p.id);
    if(b.partner){
      const peer=colleagues.find(other=>other.id===b.partner);
      check(peer,'Этот участник сейчас на паузе. Выберите другого коллегу.',409);
      if(!p.actions.some(a=>a.kind==='compare'&&a.round===r.round&&a.to===peer.id)){
        p.actions.push({kind:'compare',to:peer.id,round:r.round});
      }
    }
    if(r.cooperative&&colleagues.length){
      const sent=p.actions.some(a=>a.round===r.round&&['compare','share'].includes(a.kind)&&colleagues.some(peer=>peer.id===a.to));
      const received=p.inbox.some(msg=>msg.round===r.round&&colleagues.some(peer=>peer.id===msg.from));
      check(sent||received,'Сверьте одну деталь с коллегой и укажите его имя. Можно также передать ему материал из досье.',409);
    }
    p.ready=true;checkReady(r);return {};
  }
  if(b.type==='ask'){
    check(r.phase==='round'&&r.round>=2&&b.round===r.round,'Эта сверка сейчас недоступна.',409);
    const refs=checkedRefs(r,p,b.refs);check(refs.length,'Приложите свой материал.');
    const text=requireText(b.text);const answer=route(r.round===2?1:2,text,refs);
    if(answer.branch==='clarify')return {clarify:answer.answer};
    const requested={family:'receipt',sound:'track',image:'sheetFront',wide:'wide',portraits:'portraits',printRun:'printRun'}[answer.branch];
    if(r.round===2&&(refs.some(id=>id==='statement'||id==='fund')||answer.branch==='family'))grant(p,['veraTape']);
    if(requested){
      grant(p,[requested]);r.cross=r.cross.filter(x=>x!==requested);p.inbox.unshift({id:randomHex(7),from:'archive',text:answer.answer,refs:[requested],round:r.round});
    }else p.inbox.unshift({id:randomHex(7),from:'archive',text:'Такого материала в описи нет. Вопрос сохранён.',refs:[],round:r.round});
    p.actions.push({kind:'ask',refs,round:r.round});return {};
  }
  if(b.type==='propose')return newProposal(r,p,b);
  if(b.type==='vote'){vote(r,p,b);return {};}
  if(b.type==='goal'){check(!['lobby','done'].includes(r.phase),'Личную задачу можно отметить во время игры.',409);p.goalClaim=Boolean(b.done);return {};}
  throw new GameError('Неизвестное действие.');
}
export function addPhoto(r,p,id,caption){
  check(p.active&&!['lobby','done'].includes(r.phase),'Загрузка сейчас закрыта.',409);
  check(Object.keys(r.photos).length<MAX_PHOTOS,'В репетиции можно сохранить до 12 фотографий.');
  r.photos[id]={id,title:clip(caption,65)||'Фото игрока '+p.name,kind:'Фотография участника',body:'Фотография добавлена участником '+p.name+'.',photo:true,stamp:'Раунд '+r.round};
  p.have.push(id);
}
export function summary(r,p){
  const started=r.phase!=='lobby',isEnd=r.phase==='done',canReadEnding=isEnd&&(r.clockLevel!==3||p.readDebrief);
  const people=r.players.map(v=>({id:v.id,name:v.name,bot:v.bot,active:v.active,ready:v.ready,
    role:started?{name:roleOf(v).name,job:roleOf(v).job}:null}));
  const docs={};for(const id of started?unique([...r.board,...p.have]):[]){const data=evidence(r,id);if(data)docs[id]={...data,id};}
  const role=started?roleOf(p):null;
  const me={id:p.id,name:p.name,active:p.active,intro:p.intro,ready:p.ready,goalClaim:p.goalClaim,recovery:p.restore,
    role:role?{name:role.name,age:role.age,job:role.job,intro:role.intro,secret:role.secret,goal:role.goal,goalByCouncil:role.id==='raya'}:null,
    task:role?role.rounds[r.round-1]:null,have:p.have,notes:p.notes,inbox:p.inbox,takeover:p.takeover.filter(x=>x.round===r.round)};
  if(r.printTeam&&r.round===1&&started){
    const seat=Object.keys(r.printTeam).find(key=>r.printTeam[key]===p.id);
    if(seat)me.printWork={seat,peer:r.printTeam[seat==='reader'?'witness':'reader']};
  }
  if(me.task){
    if(r.inspectionTeam&&inspectionRefs[r.round]&&r.phase==='round'){
      const seat=Object.keys(r.inspectionTeam).find(key=>r.inspectionTeam[key]===p.id);
      if(seat)me.inspection={seat,peer:r.inspectionTeam[seat==='reader'?'witness':'reader'],ref:inspectionRefs[r.round][seat],otherRef:r.board.includes(inspectionRefs[r.round][seat==='reader'?'witness':'reader'])?inspectionRefs[r.round][seat==='reader'?'witness':'reader']:null};
    }
    const peer=r.mode==='duo'?voters(r).find(other=>other.id!==p.id):null;
    me.task={zone:me.task.zone,prompt:me.task.prompt,onSite:me.task.onSite,alternative:me.task.alternative,
      partner:peer?{id:peer.id,name:peer.name}:null,grant:me.task.grant.filter(id=>docs[id])};
  }
  let draft=null;if(r.proposal){const d=r.proposal;draft={id:d.id,author:d.author,refs:d.refs,text:d.text,form:d.form??null,yes:Object.values(d.votes).filter(v=>v).length,voted:Object.keys(d.votes).length,mine:d.votes[p.id]??null};}
  let personal=null;if(canReadEnding)personal=r.players.map(v=>{const role=roleOf(v);const family=r.history[0]?.branch==='family';return {name:v.name,role:role.name,goal:role.goal,status:v.bot?'Учебный участник':role.id==='raya'?(family?'Достигнута · запрос совета':'Первым был другой запрос'):v.goalClaim?'Выполнено · самоотметка':'Выполнение не отмечено'};});
  const history=r.history.map(h=>({...h,refs:(h.refs??replySources(h.round,h.branch)).filter(id=>r.board.includes(id))}));
  const closing=canReadEnding?[...DEBRIEF]:null;
  if(closing&&r.printTeam)closing.push({title:'Что на самом деле разрешил Егор',text:'Зелёный кран слева от остекления, белый марш справа. С залом совпадает оттиск Б. Егор разрешил печатать этот вариант, с именем матери. В типографию ушёл лист А. Наряд не называет человека, который его прислал.',refs:['proofA','proofB','proofMail','printRun'].filter(id=>docs[id])});
  if(closing&&r.inspectionTeam&&docs.folioLeaf&&docs.roofDate)closing.push({title:'Почему дата на папке ввела в заблуждение',text:'Четыре синие трубы появились при реконструкции в 2020 году. Страница с их фотографией и подписью под портретом попала в папку позднее 2013-го. По этому листу нельзя узнать, как подписали портрет в первом выпуске. Из старой расписки известно только, что Егор разрешил один раз опубликовать фотографию матери.',refs:['folioLeaf','roofDate','receipt'].filter(id=>docs[id])});
  return {code:r.code,size:r.size,mode:r.mode,phase:r.phase,round:r.round,rev:r.version,host:r.host,me,players:people,
    docs,board:r.board,boardNotes:r.boardNotes,news:r.news.slice(0,5),answer:r.answer,history,proposal:draft,attempts:r.attempts,
    voters:voters(r).length,canCover:started&&!isEnd&&r.host===p.id,cooperative:r.cooperative===true,
    archiveRequested:!!r.archiveRequested,schedule:schedule(r),voices:roomVoices(r,p),result:isEnd?r.result:null,debrief:closing,personal,intro:started?{narrator:INTRO,egor:EGOR}:null};
}

