import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecorder,replay} from '../src/research/index.mjs';
import {createScene} from '../src/scene/index.mjs';
import {createSession} from '../src/protocol.mjs';

const pins=[['pin','leftHand',[.35,2.05,0]],['pin','rightHand',[-.35,2.05,0]]];
const tick=t=>({v:1,type:'tick',t});

function wristScene(side,dt=1/60){
  const scene=createScene();
  scene({op:'init',v:1,trial:true});
  const step=(...commands)=>scene({op:'step',v:1,dt,capture:true,commands});
  const sign=side==='leftHand'?1:-1;
  const other=sign===1?'rightHand':'leftHand';
  const goal=[sign*.30,1.14,.28], next=[-sign*.30,1.14,.20];
  return {step,other,goal,next};
}

const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
for(const primary of ['leftHand','rightHand'])test(primary+' socket survives wrist changes only during the same hold',()=>{
  for(const dropFirst of [false,true]){
    const {step,other,goal,next}=wristScene(primary);
    const offset=[.051,.113,.024];
    step(['grab',primary],['lift',primary,offset]);
    step(['move',goal]);
    for(let i=0;i<24;i++)step();
    const pinned=step(['pin',primary,goal]).frame;
    assert.deepEqual(pinned.pose.rigid.offset,offset);
    step(['grab',other],['lift',other,[...offset]],['move',next]);
    const both=step(['pin',other,next]).frame;
    assert.deepEqual(both.anchors.map(a=>a.part),[primary,other]);
    assert.deepEqual(both.pose.rigid.offset,offset);
    const single=step(['unpin',dropFirst?primary:other]).frame;
    assert.deepEqual(single.pose.rigid.offset,offset);
    const fresh=step(['unpinAll'],['pin',primary,goal]).frame;
    assert.equal(fresh.pose.rigid.offset,undefined);
  }
});

test('a raw or differently calibrated second wrist does not inherit the first pin offset',()=>{
  for(const primary of ['leftHand','rightHand'])for(const mode of ['raw','mismatch','cancelled']){
    const {step,other,goal,next}=wristScene(primary);
    const offset=[.051,.113,.024];
    step(['grab',primary],['lift',primary,offset],['pin',primary,goal]);
    if(mode==='cancelled')step(['grab',other],['lift',other,offset],['release',false]);
    step(['grab',other],...mode==='mismatch'?[['lift',other,[0,0,0]]]:[],['move',next]);
    const both=step(['pin',other,next]);
    for(const f of [both.frame,...both.samples])assert.equal(f.pose.rigid.offset,undefined,mode);
    assert.deepEqual(step(['unpin',other]).frame.pose.rigid.offset,offset);
    assert.equal(step(['unpinAll'],['pin',primary,goal]).frame.pose.rigid.offset,undefined);
  }
});

test('a held wrist keeps its calibration when the last opposing pin is cleared',()=>{
  const {step,other,goal,next}=wristScene('leftHand');
  const offset=[-.08,.09,.01];
  step(['grab','leftHand'],['lift','leftHand',offset]);
  step(['pin','leftHand',goal]);
  step(['grab',other],['lift',other,offset],['move',next]);
  const held=step(['unpinAll']).frame;
  assert.equal(held.grip.part,other);
  assert.deepEqual(held.pose.rigid.offset,offset);
  step(['release',false]);
  assert.equal(step(['pin','leftHand',goal]).frame.pose.rigid.offset,undefined);
});

test('pinning a surviving drag transfers its calibrated socket',()=>{
  const {step,other,goal,next}=wristScene('leftHand');
  const offset=[-.08,.09,.01];
  step(['grab','leftHand'],['lift','leftHand',offset]);
  step(['pin','leftHand',goal]);
  step(['grab',other],['lift',other,offset],['move',next]);
  step(['unpinAll']);
  const pin=step(['pin',other,next]).frame;
  assert.deepEqual(pin.pose.rigid.offset,offset);
  assert.deepEqual(pin.anchors.map(a=>a.part),[other]);
  assert.equal(pin.grip,null);
});

for(const joint of ['Shoulder','Elbow','Knee','Ankle']){
  test('paired '+joint+' pins advance both IK targets from the pose in either command order',()=>{
    for(const first of ['left','right']){
      const scene=createScene();
      let prev=scene({op:'init',v:1,trial:true}).frame.pose;
      const parts=[first+joint,(first==='left'?'right':'left')+joint];
      const commands=parts.map(part=>{
        const [x,y,z]=prev[part];
        return ['pin',part,[x,y+.9,z]];
      });
      for(let i=0;i<12;i++){
        const {samples,frame}=scene({op:'step',v:1,dt:1/30,capture:true,commands});
        for(const [,part,goal] of commands){
          assert.deepEqual(frame.anchors.find(a=>a.part===part).target,goal);
        }
        for(const {pose} of samples){
          // Resting elbows may start at different heights.
          const remaining=commands.map(([,part,goal])=>dist(
            pose.rigid.anchors.find(a=>a.part===part).target,goal));
          assert.ok(Math.abs(remaining[0]-remaining[1])<1e-6,'asymmetric target advance');
          for(const part of parts){
            assert.ok(dist(pose[part],prev[part])<.055,part+' skipped a sweep step');
          }
          prev=pose;
        }
      }
      for(const [,part,goal] of commands)assert.ok(dist(prev[part],goal)<.001);
    }
  });
}

test('small pointer motion during a long lift does not teleport the remaining distance',()=>{
  for(const part of ['hips','leftShoulder','rightElbow','leftKnee','rightAnkle']){
    for(const hz of [30,60,120]){
      const scene=createScene();
      let prev=scene({op:'init',v:1,trial:true}).frame.pose[part];
      const [x,y,z]=prev;
      for(let i=0;i<hz/2;i++){
        const goal=[x+.1*i/hz,y+1.3,z];
        const {samples}=scene({op:'step',v:1,dt:1/hz,capture:true,commands:[['pin',part,goal]]});
        for(const {pose} of samples){
          assert.ok(dist(pose[part],prev)<.055,part+' jumped at '+hz+' Hz');
          prev=pose[part];
        }
      }
      assert.ok(Math.abs(prev[1]-y-1.3)<.002);
    }
  }
});

for(const part of ['leftHand','rightHand','leftAnkle','rightAnkle']){
  test(part+' keeps rising through the transition from standing to hanging',()=>{
    const scene=createScene();
    let prev=scene({op:'init',v:1,trial:true}).frame.pose[part];
    const goal=[prev[0],prev[1]+1.3,prev[2]];
    for(let i=0;i<8;i++){
      const commands=i===0?[['pin',part,goal]]:[];
      const {samples}=scene({op:'step',v:1,dt:.1,capture:true,commands});
      for(const f of samples){
        const pos=f.pose[part];
        assert.ok(pos[1]>=prev[1]-.001,'reversed by '+(prev[1]-pos[1])+' m');
        assert.ok(dist(pos,prev)<=5.4/120+1e-6,'lift speed jumped at handoff');
        prev=pos;
      }
    }
    assert.ok(dist(prev,goal)<.001);
  });

  test(part+' follows the same sweep when a host resends a fixed target',()=>{
    function trajectory(hz,resend){
      const scene=createScene();
      const [x,y,z]=scene({op:'init',v:1,trial:true}).frame.pose[part];
      const result=[];
      for(let i=0;i<hz/2;i++){
        const commands=resend||i===0?[['pin',part,[x,y+1.3,z]]]:[];
        const {samples}=scene({op:'step',v:1,dt:1/hz,capture:true,commands});
        for(const f of samples)result.push(f.pose[part]);
      }
      return result;
    }
    for(const hz of [30,60,120]){
      const once=trajectory(hz,false), repeated=trajectory(hz,true);
      assert.equal(once.length,60);
      assert.equal(repeated.length,once.length);
      repeated.forEach((p,i)=>assert.ok(dist(p,once[i])<1e-9,hz+' Hz, sample '+i));
    }
  });
}

for(const side of ['leftHand','rightHand']){
  test(side+' keeps the solved position on the first substep with a second pin',()=>{
    for(const hz of [30,60,120]){
      const {step,other,goal,next}=wristScene(side,1/hz);
      for(let i=0;i<hz;i++)step(['pin',side,goal]);
      const {samples,frame}=step(['pin',other,next]);
      for(const f of [...samples,frame]){
        const jump=dist(f.pose[side],goal);
        assert.ok(jump<.001,hz+' Hz, first wrist moved '+jump+' m');
      }
    }
  });

  test(side+' can be replaced after release without inheriting a pending drop',()=>{
    for(const pause of [false,true])for(const same of [false,true]){
      const {step,other,goal,next}=wristScene(side);
      step(['pin',side,goal]);
      for(let i=0;i<54;i++)step();
      const release=pause?['unpin',side]:['unpinAll'];
      if(pause)step(release);
      const part=same?side:other;
      const point=same?[goal[0],1.14,.20]:next;
      step(...(pause?[]:[release]),['pin',part,point]);
      for(let i=0;i<90;i++){
        const f=step().frame;
        assert.deepEqual(f.anchors?.map(a=>a.part),[part]);
        if(i>=20)assert.ok(dist(f.pose[part],point)<.001,'lost the replacement pin');
      }
      assert.equal(step(['unpinAll']).frame.anchors?.length??0,0);
    }
  });

  test(side+' lift hands control to a pin on the other wrist',()=>{
    const {step,other,next}=wristScene(side);
    step(['grab',side],['lift',side,[.01,0,0]]);
    step(['pin',other,next]);
    for(let i=0;i<40;i++)step();
    const f=step().frame;
    assert.equal(f.anchors[0].part,other);
    assert.ok(dist(f.pose[other],next)<.001);
  });
}

test('a recording preserves host limits, custom limits and rope commands against the live scene',()=>{
  for(const jointLimits of ['host',false,{mode:'engine',physics:{kneePlaneDeg:35}}]){
    const init={trial:true,jointLimits}, live=createScene();
    live({op:'init',v:1,...init});
    const recorder=createRecorder({init,scenario:'suspension',engine:'test'});
    for(let i=0;i<120;i++){
      const commands=i===0?pins:i===100?[['pin','leftHand',[.35,2.05,0],{rope:.4}]]:[];
      const packet={dt:1/60,commands};
      const observed=live({v:1,op:'step',...packet}).frame;
      assert.deepEqual(recorder.step(packet).display.frame.pose.leftAnkle,observed.pose.leftAnkle);
    }
    const take=recorder.snapshot();
    assert.deepEqual(take.init,init);
    assert.equal(take.ticks[100].display.frame.anchors[0].rope,.4);
    assert.deepEqual(replay(take),{ok:true,count:120});
    assert.throws(()=>recorder.step({dt:0,commands:[['pin','leftHand',[0,1,0],{mesh:{}}]]}));
  }
});

test('a stationary wrist cannot sustain free spinning in the last ten seconds',()=>{
  for(const side of ['left','right']){
    const scene=createScene();
    scene({op:'init',v:1,trial:true});
    let last, travel=0;
    for(let i=0;i<=900;i++){
      const commands=i===0?[['pin',side+'Hand',[side==='left'?.30:-.30,2.10,0]]]:[];
      const {frame}=scene({op:'step',v:1,dt:i===0?.016:1/30,commands});
      const {leftShoulder:a,rightShoulder:b}=frame.pose;
      const angle=Math.atan2(a[2]-b[2],a[0]-b[0]);
      if(i>600){
        assert.equal(frame.state,'suspended');
        travel+=Math.abs(Math.atan2(Math.sin(angle-last),Math.cos(angle-last)));
      }
      last=angle;
    }
    assert.ok(travel<Math.PI,side+' shoulder line travelled '+travel/(Math.PI*2)+' turns');
  }
});

test('a moving pair of pins transmits momentum to the hips before settling',()=>{
  const scene=createScene();
  scene({op:'init',v:1,trial:true});
  let peak=-Infinity;
  for(let i=1;i<=228;i++){
    const z=.3*Math.max(0,Math.min(1,(i-120)/18));
    const commands=i===1||i>120&&i<=138?['leftHand','rightHand'].map((k,j)=>['pin',k,[j?-.3:.3,2.3,z]]):[];
    const {frame}=scene({op:'step',v:1,dt:1/60,commands});
    if(i>=138) peak=Math.max(peak,frame.pose.hips[2]-.3);
  }
  assert.ok(peak>.01 && peak<.25,'swing peak '+peak);
});

test('game v1 queues detached pins, validates atomic ticks and releases both wrists',()=>{
  const s=createSession({legacyHello:true});
  assert.ok(s.hello().capabilities.includes('pin'));
  const target=[.35,2.05,0];
  const pin={v:1,type:'pin',bone:'leftHand',target};
  assert.throws(()=>s.handle({...pin,rope:-1}));
  assert.throws(()=>s.handle({...pin,target:[1,NaN,1]}));
  assert.equal(s.handle(pin),null);
  target[1]=0;
  assert.throws(()=>s.handle({...tick(0),commands:[['unpinAll'],['oops']]}));
  let f=s.handle({...tick(0),commands:[pins[1]]});
  assert.equal(f.anchors[0].target[1],2.05);
  f.anchors[0].target[1]=0;
  for(let i=1;i<=120;i++) f=s.handle(tick(i/60));
  assert.equal(f.state,'suspended');
  assert.equal(f.anchors.length,2);
  assert.equal(f.anchors[0].target[1],2.05);
  assert.ok(f.rot.length===21 && f.rot.flat().every(Number.isFinite));
  s.handle({v:1,type:'unpin',bone:'leftHand'});
  assert.equal(s.handle(tick(2.1)).anchors.length,1);
  s.handle({v:1,type:'unpinAll'});
  for(let i=1;i<=600;i++) f=s.handle(tick(2.1+i/60));
  assert.equal(f.anchors?.length??0,0);
  assert.equal(f.state,'idle');
  s.close();
});
