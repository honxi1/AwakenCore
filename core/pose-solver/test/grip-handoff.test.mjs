import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';

for(const first of ['left','right']) {
  const other=first==='left'?'right':'left';
  const a=first+'Hand',b=other+'Hand';
  test(a+' joins a pair and lets go while '+b+' keeps moving',()=>{
    const scene=createScene();
    scene({v:1,op:'init',trial:true});
    const step=(...commands)=>scene({v:1,op:'step',dt:1/60,capture:true,commands});
    const start=step(['grab',a]).frame;
    assert.equal(start.grip.part,a);
    // The host promotes the soft pointer before cancelling it. The second
    // wrist uses its own solved point, even on the first substep.
    const pair=step(['pin',a,start.pose[a]],['release',false],['pin',b,start.pose[b]]);
    assert.equal(pair.frame.grip,null);
    assert.deepEqual(pair.frame.anchors.map(p=>p.part),[a,b]);
    for(const f of pair.samples) assert.deepEqual(f.pose.rigid.anchors.map(p=>p.part),[a,b]);
    for(let i=0;i<10;i++) step();
    assert.deepEqual(step().frame.pose.rigid.wrists,{left:1,right:1});

    const [x,y,z]=start.pose[b];
    let weight=1;
    for(let i=1;i<=18;i++) {
      const target=[x,y+.002*i,z+.004*i];
      // A repeated cancellation must neither detach the survivor nor
      // restart the released fingers' fade.
      const commands=i<=2 ? [['unpin',a],['release',false]] : [];
      const {frame,samples}=step(...commands,['pin',b,target]);
      assert.deepEqual(frame.anchors.map(p=>p.part),[b]);
      assert.deepEqual(frame.anchors[0].target,target);
      for(const f of samples) {
        assert.equal(f.grip,null);
        assert.equal(f.pose.rigid.part,b);
        assert.ok(Math.hypot(...f.pose[b].map((v,j)=>v-target[j]))<.001);
        const {wrists}=f.pose.rigid;
        if(wrists) {
          assert.equal(wrists[other],1);
          assert.ok(wrists[first]<=weight);
          weight=wrists[first];
        } else {
          assert.deepEqual(f.pose.grasp,{side:b,weight:1});
        }
      }
    }
    assert.ok(weight<1e-6);
    const released=step(['unpinAll'],['unpinAll']).frame;
    assert.equal(released.anchors?.length??0,0);
    assert.equal(released.grip,null);
    let last=released;
    for(let i=0;i<180;i++) last=step().frame;
    assert.equal(last.state,'idle');
    assert.equal(last.pose.rigid,undefined);
    assert.equal(step(['grab',a]).frame.grip.part,a);
  });
}
