import assert from 'node:assert/strict';
import test from 'node:test';
import {act,createRoom,joinRoom,summary} from '../game.mjs';

import {route} from '../answers.mjs';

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

