import assert from 'node:assert/strict';
import test from 'node:test';
import {act,createRoom,joinRoom,summary} from '../game.mjs';

import {route} from '../answers.mjs';

function endRound(r){
  for(const person of r.players.filter(p=>p.active&&!p.bot)){
    const ref=summary(r,person).board[0];
    act(r,person,{type:'intro'});
    act(r,person,{type:'note',refs:[ref],round:r.round,text:'Остаётся вопрос к источнику.'});
    const peer=r.players.find(p=>p.active&&!p.bot&&p!==person);
    act(r,person,{type:'ready',round:r.round,partner:peer?.id});
  }
}
function askCouncil(r,text){
  const people=r.players.filter(p=>p.active&&!p.bot);
  act(r,people[0],{type:'propose',text,refs:['collage'],keep:true});
  const draft=r.proposal.id;
  for(const p of people){
    act(r,p,{type:'vote',draft,yes:true});
    if(!r.proposal)break;
  }
}
for(const size of [7,8,9,10]){
  test('Архив и две камеры при составе '+size+': передача, неверный дубль и уточнение',()=>{
    const r=createRoom('ABCDEF',{mode:'company',size,claim:'host',name:'Организатор'});
    const host=r.players[0];
    for(let i=1;i<size;i++)joinRoom(r,{name:'Игрок '+i,claim:'claim'+i});
    act(r,host,{type:'start'});
    const firstTeam=new Set(Object.values(r.printTeam));
    const mailOwner=r.players.find(p=>p.id===r.printTeam.reader);
    act(r,mailOwner,{type:'share',to:'board',refs:['proofMail']});
    endRound(r);askCouncil(r,'Покажите расписку Егора.');
    const owner=seat=>r.players.find(p=>p.id===r.inspectionTeam[seat]);
    assert.ok(!firstTeam.has(owner('reader').id)&&!firstTeam.has(owner('witness').id));
    assert.ok(summary(r,owner('reader')).docs.roofDate);
    assert.equal(summary(r,owner('reader')).docs.folioLeaf,undefined);
    const original=owner('witness');act(r,original,{type:'away'});
    assert.notEqual(owner('witness'),original);
    assert.ok(summary(r,owner('witness')).docs.folioLeaf);
    act(r,owner('witness'),{type:'fileInspection',round:2,text:'Сверили окна и трубы с макетом.'});
    assert.ok(summary(r,owner('reader')).docs.folioLeaf);
    assert.equal(summary(r,owner('reader')).docs.cueLog,undefined);
    const reporter=owner('reader');
    act(r,reporter,{type:'ask',round:2,text:'Какой лист ушёл в печать?',refs:['proofMail']});
    assert.ok(reporter.inbox[0].refs.includes('printRun'));
    endRound(r);askCouncil(r,'Нужен непрерывный общий план.');
    const reader=owner('reader'),scout=owner('witness');
    assert.ok(!firstTeam.has(reader.id)&&!firstTeam.has(scout.id));
    assert.ok(summary(r,scout).docs.cueMark);
    assert.equal(summary(r,scout).docs.strip1,undefined);
    const request={type:'fileInspection',round:3,text:'Проверим, кто за столом.',choice:'first'};
    act(r,reader,request);act(r,reader,request);
    assert.equal(reader.notes.filter(n=>n.inspection&&n.round===3).length,1);
    assert.ok(summary(r,scout).docs.strip1);
    assert.equal(summary(r,scout).docs.strip2,undefined);
    act(r,reader,{...request,choice:'second'});
    assert.ok(summary(r,scout).docs.strip1&&summary(r,scout).docs.strip2);
    assert.equal(r.result,null);
    endRound(r);assert.equal(r.phase,'verdict');
  });
}

test('Вопрос о тираже связан с предъявленным материалом; оплата портрета остаётся отдельной линией',()=>{
  assert.equal(route(1,'Какой лист ушёл в печать?',['proofMail']).branch,'printRun');
  assert.equal(route(1,'Какой лист ушёл в печать?',['collage']).branch,'neutral');
  assert.equal(route(1,'За что Егор получил деньги?',['proofA','receiptFold']).branch,'family');
});
for(const size of [7,8,9,10]){
  test('Оттиски остаются в деле, если из '+size+' участников уходят оба хранителя',()=>{
    const r=createRoom('ABCDEF',{mode:'company',size,claim:'host',name:'Организатор'});
    const host=r.players[0];
    for(let i=1;i<size;i++)joinRoom(r,{name:'Игрок '+i,claim:'claim'+i});
    for(const p of r.players)assert.equal(summary(r,p).docs.proofA,undefined);
    act(r,host,{type:'start'});
    const witness=r.players.find(p=>p.id===r.printTeam.witness);
    const reader=r.players.find(p=>p.id===r.printTeam.reader);
    assert.ok(summary(r,witness).docs.proofA&&summary(r,witness).docs.proofB);
    assert.equal(summary(r,witness).docs.proofMail,undefined);
    assert.ok(summary(r,reader).docs.proofMail);
    assert.equal(summary(r,reader).docs.proofB,undefined);
    act(r,witness,{type:'away'});
    act(r,reader,{type:'away'});
    const next=r.players.find(p=>p.id===r.printTeam.witness);
    const other=r.players.find(p=>p.id===r.printTeam.reader);
    assert.ok(next.active&&other.active&&next!==other);
    assert.ok(summary(r,next).docs.proofB&&summary(r,other).docs.proofMail);
    act(r,next,{type:'intro'});
    act(r,next,{type:'filePrint',text:'Марш закрыт. Своего вывода пока нет.',choice:'unknown',round:1});
    assert.ok(summary(r,other).boardNotes[0].text.includes('Пока установить не удалось'));
    assert.equal(r.result,null);
    act(r,next,{type:'filePrint',text:'Марш закрыт. Своего вывода пока нет.',choice:'unknown',round:1});
    assert.equal(r.boardNotes.length,1);
  });
}

