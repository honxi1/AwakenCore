// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
import {createScene} from '@awaken-core/pose-solver/scene';

const actor=()=>createEmbodiedPerformance(createScene()({v:1,op:'init',trial:true}));

test('subtitle separators consume one code point each, even at a playback boundary',()=>{
  const role=actor(),ticket=role.begin();
  const text='\u2028风🦊\u2028\u2029\u0085吹\r\n\t过\u2029',line=[...' 风🦊   吹   过 '];
  assert.ok(role.accept(ticket,{text}));
  for(let n=0;n<=line.length;n++){
    assert.ok(role.playback(ticket,{count:n,done:n===line.length}));
    const {spoken,remaining}=role.feedback().speech;
    assert.equal(spoken,line.slice(0,n).join(''));
    assert.equal(remaining,line.slice(n).join(''));
  }
  role.close();
});

test('invalid subtitle controls do not consume a ticket or change the intent vocabulary',()=>{
  const role=actor(),ticket=role.begin();
  for(let n=0x80;n<=0x9f;n++)if(n!==0x85)
    assert.equal(role.accept(ticket,{text:'a'+String.fromCodePoint(n)+'b'}),false);
  for(const text of ['a\u000bb','\ud800','🦊'.repeat(241)])
    assert.equal(role.accept(ticket,{text}),false);
  assert.equal(role.accept(ticket,{text:'好',intent:{target:'self',goal:'stay\n'}}),false);
  assert.ok(role.accept(ticket,{text:'🦊'.repeat(239)+'\u0085'}));
  assert.ok(role.playback(ticket,{count:240,done:true}));
  assert.equal(role.feedback().speech.spoken,'🦊'.repeat(239)+' ');
  role.close();
});
