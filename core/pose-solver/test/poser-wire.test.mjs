import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,validWireGrab} from '../src/protocol.mjs';
import {interactionPoints,liftPoints} from '../src/index.mjs';

const packet=(seq,phase,extra={})=>({v:1,type:'grab',id:1,seq,t:seq/60,phase,
  bone:'rightHand',mouse:true,cancelled:false,target:[1,2,3],point:[0,0,0],
  source_to_world:[0,0,0,1],...(phase==='end'?{}:{lift:false}),...extra});

test('Poser v1 part order, lift permissions and field shapes',()=>{
  const names='leftHand rightHand leftShoulder rightShoulder hips head leftElbow rightElbow leftKnee rightKnee leftAnkle rightAnkle chest'.split(' ');
  assert.deepEqual(interactionPoints,names);
  assert.deepEqual(liftPoints,names.filter(n=>n!=='head' && n!=='chest'));
  for(const bone of names) {
    assert.ok(validWireGrab(packet(1,'start',{bone})));
    assert.equal(validWireGrab(packet(2,'move',{bone,anchor:'pin'})),liftPoints.includes(bone));
  }
  for(const bad of [{anchor:'unpin'},{anchor:'unpinAll'},{id:0},{anchor:'unknown'},
    {depth:1},{mouse:'true'},{touchOnly:1},{zone:42},{tap:false},{pressSeconds:1}])
    assert.ok(!validWireGrab(packet(2,'move',bad)));
  assert.ok(validWireGrab(packet(2,'move',{stale:true})));
  assert.ok(validWireGrab(packet(3,'end',{pressSeconds:.28,tap:false})));
});

// For cross-repo replay, stage the Poser adapter beside src/ and set CHECK_POSER=1.
const sessions={engine:()=>{
  const s=createSession();
  return {step:t=>s.handle(t),close:()=>s.close()};
}};
if(process.env.CHECK_POSER==='1') sessions.poser=(await import('../game-session.mjs')).createGameSession;
for(const [name,create] of Object.entries(sessions)) {
  function replay(t) {
    const s=create();
    t.after(()=>s.close());
    let seq=0;
    return (phase,extra={})=>{
      const event=packet(++seq,phase,extra);
      return s.step({v:1,type:'tick',t:event.t,events:[event]});
    };
  }
  test(name+': hand off to pin, move relative to handoff, cancel, rebind and unpin',t=>{
    const send=replay(t);
    send('start');
    const first=send('move',{anchor:'pin'}).anchors[0].target;
    const shifted=send('move',{anchor:'pin',target:[1.03,2,3.02]}).anchors[0].target;
    assert.ok(Math.abs(shifted[0]-first[0]-.03)<1e-6);
    assert.ok(Math.abs(shifted[2]-first[2]+.02)<1e-6);
    assert.deepEqual(send('end',{cancelled:true,anchor:'pin'}).anchors[0].target,shifted);
    send('start',{id:2,anchor:'pin'});
    assert.equal(send('end',{id:2,anchor:'unpin'}).anchors?.length??0,0);
  });
  test(name+': Shift release and zero-id global clear',t=>{
    const send=replay(t);
    send('start');
    assert.equal(send('end',{anchor:'pin'}).anchors[0].part,'rightHand');
    assert.equal(send('end',{id:0,anchor:'unpinAll',bone:'hips'}).anchors?.length??0,0);
  });
  test(name+': touch-only never becomes a physical pull',t=>{
    const send=replay(t);
    for(const phase of ['start','move','end'])
      assert.equal(send(phase,{touchOnly:true,zone:'palm'}).held,null);
  });
  test(name+': independent producers can reuse an id without sharing a release',t=>{
    const send=replay(t);
    assert.equal(send('start',{mouse:false}).held,'rightHand');
    send('end',{mouse:false,cancelled:true});
    assert.equal(send('start').held,'rightHand');
    assert.equal(send('end',{mouse:false,cancelled:true}).held,'rightHand');
    assert.equal(send('end',{cancelled:true}).held,null);
  });
  test(name+': mouse lift false suppresses automatic dwell',t=>{
    const send=replay(t);
    send('start');
    for(let i=0;i<45;i++) assert.equal(send('move').rigid,false);
    assert.equal(send('move',{lift:true}).rigid,true);
    assert.equal(send('end',{cancelled:true}).held,null);
  });
}
