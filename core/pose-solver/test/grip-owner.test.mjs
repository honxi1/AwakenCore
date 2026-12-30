import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolver} from '../src/index.mjs';

function stream(t) {
  const solver=createSolver({reflectZ:false});
  t.after(()=>solver.close());
  let seq=0;
  return (mouseOrCommand,phase,options={})=>{
    const time=++seq/60;
    if(Array.isArray(mouseOrCommand)) return solver.step({t:time,commands:[mouseOrCommand]});
    const event={id:1,seq,t:time,mouse:mouseOrCommand,phase,bone:'leftHand',target:[0,0,0],lift:false,...options};
    return solver.step({t:time,events:phase?[event]:[]});
  };
}

for(const mouse of [false,true]) {
  const source=mouse?'mouse':'tracked hand';
  test('a missing pin on the other device cannot end the '+source+' press',t=>{
    for(const action of [{},{lift:true},{anchor:'pin'}]) {
      const send=stream(t),control=stream(t);
      for(const step of [send,control]) {
        step(mouse,'start');
        step(mouse,'move',action);
      }
      // The second device tries to edit a pin that does not exist. Even if
      // the first wrist is pinned, it must still follow its original press.
      const rejected=send(!mouse,'start',{bone:'rightHand',anchor:'pin'});
      assert.deepEqual(rejected,control());
      const move={target:[.08,0,.025]};
      assert.deepEqual(send(mouse,'move',move),control(mouse,'move',move));
      const cancel={cancelled:true};
      assert.deepEqual(send(mouse,'end',cancel),control(mouse,'end',cancel));
    }
  });

  test('a refused start cannot drop a live '+source+' lift',t=>{
    for(const bone of ['leftHand','rightHand']) {
      const send=stream(t),control=stream(t);
      for(const step of [send,control]) {
        step(mouse,'start');
        assert.equal(step(mouse,'move',{lift:true}).state,'locked');
      }
      const refused=send(!mouse,'start',{bone});
      assert.equal(refused.held,'leftHand');
      assert.deepEqual(refused,control());
      assert.deepEqual(send(!mouse,'end',{bone,cancelled:true}),control());
      const move={target:[0,.12,0]};
      assert.deepEqual(send(mouse,'move',move),control(mouse,'move',move));
      assert.equal(send(mouse,'end',{cancelled:true}).held,null);
    }
  });

  test('an ordinary '+source+' press still allows a new device to take over',t=>{
    const send=stream(t),other={bone:'rightHand'};
    assert.equal(send(mouse,'start').held,'leftHand');
    assert.equal(send(!mouse,'start',other).held,'rightHand');
    assert.equal(send(mouse,'end',{cancelled:true}).held,'rightHand');
    assert.equal(send(!mouse,'end',{...other,cancelled:true}).held,null);
  });

  test('clearing the last pin leaves the '+source+' drag in control',t=>{
    for(const clear of [['unpin','rightHand'],['unpinAll']]) {
      const send=stream(t),control=stream(t);
      for(const step of [send,control]) {
        step(['pin','rightHand',[-.31,.9,.13]]);
        step(mouse,'start');
        assert.equal(step(clear).held,'leftHand');
      }
      const refused=send(!mouse,'start',{bone:'rightHand'});
      assert.equal(refused.held,'leftHand');
      assert.deepEqual(refused,control());
      const move={target:[.04,.01,.02]};
      assert.deepEqual(send(mouse,'move',move),control(mouse,'move',move));
      assert.equal(send(mouse,'end',{cancelled:true}).held,null);
    }
  });

  test('a remaining pin allows another device to take over the '+source+' drag',t=>{
    const send=stream(t);
    send(['pin','rightHand',[-.31,.9,.13]]);
    assert.equal(send(mouse,'start').held,'leftHand');
    assert.equal(send(!mouse,'start',{bone:'rightHand'}).held,'rightHand');
    assert.equal(send(mouse,'end',{cancelled:true}).held,'rightHand');
  });

  test('an existing '+source+' pin accepts a new device with a reused id',t=>{
    const send=stream(t);
    send(mouse,'start');
    const pin=send(mouse,'move',{anchor:'pin'}).anchors[0];
    send(!mouse,'start',{anchor:'pin',target:[.5,0,0]});
    send(mouse,'end',{cancelled:true});
    const moved=send(!mouse,'move',{target:[.58,0,0]});
    assert.ok(Math.abs(moved.anchors[0].target[0]-pin.target[0]-.08)<1e-9);
    assert.equal(send(!mouse,'end',{anchor:'unpin'}).anchors?.length??0,0);
  });
}
