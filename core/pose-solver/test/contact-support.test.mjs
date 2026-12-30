// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {Interaction} from '../src/interaction/index.mjs';
import {endpoints} from '../src/motion/contact-support.mjs';

const init={v:1,op:'init',trial:true};
function setup(hz=72){
  const solve=createScene(),base=solve(init).frame.pose,dt=1/hz;
  function step(input={}){
    const r=solve({v:1,op:'step',dt,...input});
    assert.equal(r.error,undefined);
    return r.frame;
  }
  function packet(y=0,{region='UpperArm',depth=.034,one=false,pinch=false,dx=0,dy=0,
    links=6,back=false,tip=false,swept=false,angle=0,cross=false}={}){
    const palms={},surfaces={};
    for(const [side,sign] of [['left',1],['right',-1]]){
      if(one&&sign===1)continue;
      const site=/^[a-z]/.test(region)?region:side+region;
      const [a,b]=endpoints(site),t=region==='UpperArm'||region==='Thigh'?.10:
        region==='Forearm'||region==='Calf'?.52:1;
      const p=base[a].map((x,j)=>x+(base[b][j]-x)*t);
      if(!/^[A-Z]/.test(region)){p[0]=sign*.127;p[1]=base[site]?.[1]??base.chest[1];}
      p[0]+=dx;p[1]+=y+sign*dy-.025;
      const normal=pinch?[sign,0,0]:[sign*Math.sin(angle),-Math.cos(angle),0];
      palms[side]={point:p,back:back?normal.map(v=>-v):normal};
      surfaces[side]=Array.from({length:links},(_,link)=>({link,point:p,site,
        depth,normal,swept,face:tip?'tip':back?'back':'palm'}));
    }
    if(cross)for(const pair of [palms,surfaces])[pair.left,pair.right]=[pair.right,pair.left];
    return {palms,surfaces};
  }
  function play(seconds,fn){
    const n=Math.round(seconds*hz);
    return Array.from({length:n},(_,i)=>step(fn((i+1)/n)));
  }
  const lift=(options={},height=.32)=>[
    ...play(.14,()=>packet(0,options)),
    ...play(.78,t=>packet(height*(.5-.5*Math.cos(Math.PI*t)),options)),
    ...play(.72,()=>packet(height,options))];
  return {solve,step,packet,play,lift,base};
}

test('slight tremor under two level shins or feet does not gradually collapse either knee',()=>{
  for(const region of ['Calf','Foot']){
    const {lift,packet,step,base}=setup();
    const top=lift({region}).at(-1).pose.hips[1];
    assert.ok(top-base.hips[1]>.25);
    for(let i=1;i<=72*5;i++){
      const f=step(packet(.32+.00065*Math.sin(i*.83),{region,dx:.001*Math.sin(i*.23)}));
      assert.equal(f.state,'suspended');
      assert.ok(Math.abs(f.pose.hips[1]-top)<.002);
      assert.ok(f.support.hands.left.vertical>0&&f.support.hands.right.vertical>0);
    }
    const free=step();
    assert.ok(!free.grip&&!free.anchors);
    assert.deepEqual(free.support.hands,{});
    assert.equal(free.support.load,0);
  }
});

test('alternating broad supports absorb height differences without a hidden anchor',()=>{
  for(const region of ['Thigh','Calf','hips','UpperArm']){
    for(const sign of [-1,1]){
      const {lift,packet,play,base}=setup();
      const start=lift({region}).at(-1);
      let max=0;
      const frames=play(1.2,t=>{
        const wave=sign*Math.sin(Math.PI*2*Math.min(1,2*t));
        return packet(.32,{region,dy:.035*wave,dx:.005*wave,angle:.2*wave});
      });
      for(const f of frames){
        assert.ok(!f.anchors&&!f.grip);
        max=Math.max(max,Math.hypot(f.pose.roll,f.pose.lean));
        for(const hand of Object.values(f.support?.hands??{})){
          assert.ok(hand.normal>=0&&hand.friction<=.86*hand.normal+1e-5);
        }
      }
      assert.ok(max<.66,region+' tilt '+max);
      assert.ok(frames.at(-1).pose.hips[1]>start.pose.hips[1]-.09,region+' dropped');
      const rest=play(4,()=>({}));
      assert.deepEqual(rest[0].support.hands,{});
      assert.equal(rest[0].support.load,0);
      assert.ok(!rest.at(-1).pose.rigid);
      assert.ok(Math.abs(rest.at(-1).pose.hips[1]-base.hips[1])<.03);
    }
  }
});

test('palm packets are opt-in, bounded and validated before any command or time change',()=>{
  const {solve,packet,step}=setup();
  const ok=packet(),left=ok.palms.left;
  assert.equal(solve({...init,...ok}).error,'invalid_request');
  for(const palms of [null,[],{other:left},{left:null},{left:{...left,back:[0,0,0]}},
    {left:{...left,point:[1,,2]}},{left:{...left,point:[1,null,NaN]}}]){
    const r=solve({v:1,op:'step',dt:.01,commands:[['grab','leftHand']],...ok,palms});
    assert.deepEqual(r,{v:1,error:'invalid_request'});
  }
  assert.equal(solve({v:1,op:'step',dt:0,palms:ok.palms}).error,'invalid_request');
  assert.deepEqual(step(),setup().step());
  for(let i=0;i<75;i++)assert.equal(step({surfaces:packet(i*.003).surfaces}).support,undefined);
});

test('open hands take weight, pause without creeping and transfer it back to the floor',()=>{
  const {lift,base,play,packet}=setup();
  const frames=lift(),top=frames.slice(-24);
  for(const f of frames){
    assert.equal(f.grip,null);
    assert.equal(f.anchors,undefined);
    assert.equal(f.pose.held??null,null);
  }
  const heights=top.map(f=>f.pose.hips[1]);
  assert.ok(Math.max(...heights)-Math.min(...heights)<.01);
  for(const f of top){
    assert.equal(f.state,'suspended');
    assert.ok(f.pose.hips[1]>base.hips[1]+.24);
    assert.ok(Math.min(f.pose.leftAnkle[1],f.pose.rightAnkle[1])>base.leftAnkle[1]+.2);
    const {load,hands,weight}=f.support;
    assert.ok(Math.abs(load-1)<.06);
    assert.ok(Math.abs(hands.left.vertical+hands.right.vertical-load*weight)<1e-6);
    for(const hand of Object.values(hands))assert.ok(hand.normal>0&&hand.friction<=hand.normal*.86+1e-7);
  }
  const down=play(.8,t=>packet(.32*(.5+.5*Math.cos(t*Math.PI))));
  const last=play(1.8,()=>({})).at(-1);
  assert.ok(down.every(f=>f.state!=='locked'));
  assert.ok(Math.abs(last.pose.hips[1]-base.hips[1])<.02);
  assert.equal(last.support,undefined);
  assert.ok(!last.pose.rigid);
});

test('pressure budget is per hand and two opposing friction cones can share a load',()=>{
  const trial=depth=>setup().lift({pinch:true,region:'chest',depth});
  const pressed=trial(.034),weak=trial(.009);
  const last=pressed.at(-1),light=weak.at(-1);
  assert.ok(last.pose.hips[1]-light.pose.hips[1]>.21);
  for(const p of Object.values(last.support.hands)){
    assert.ok(!p.sliding&&p.friction<=.86*p.normal);
    assert.ok(p.vertical>.38*last.support.weight);
  }
  assert.ok(weak.some(f=>Object.values(f.support?.hands??{}).some(p=>p.sliding&&p.slip>.02)));
  assert.ok(weak.every(f=>f.pose.hips[1]<.97));
  const many=setup().lift({links:19}).at(-1);
  const few=setup().lift({links:4}).at(-1);
  assert.ok(Math.abs(many.pose.hips[1]-few.pose.hips[1])<.006);
});

test('a resting palm, a thin brush, a sweep and pressing down cannot start a carry',()=>{
  for(const options of [{links:1},{tip:true},{swept:true},{pinch:true,one:true},{angle:Math.PI}]){
    const frames=setup().lift(options);
    assert.ok(frames.every(f=>!f.support&&!f.pose.rigid));
  }
  const {play,packet}=setup();
  const frames=play(.9,t=>packet(Math.sin(t*18)*.003,{dx:t*.07}));
  assert.ok(frames.every(f=>!f.support&&!f.pose.rigid));
});

test('lateral load below the limit sticks, a fast slide loses shear instead of springing back',()=>{
  const {lift,play,packet}=setup();
  lift();
  const gentle=play(.6,t=>packet(.32,{dx:.082*(.5-.5*Math.cos(Math.PI*t))}));
  const then=gentle.at(-1);
  assert.ok(then.pose.hips[0]>.045);
  const sliding=play(.18,t=>packet(.32,{dx:.082+t*.31}));
  const hands=sliding.flatMap(f=>Object.values(f.support?.hands??{}));
  assert.ok(hands.some(p=>p.sliding&&p.slip>.02));
  for(const p of hands.filter(p=>p.sliding))assert.ok(p.friction<=p.normal*.61+1e-6);
});

test('hands release independently and loss of tracking does not turn into a pin',()=>{
  const {lift,packet,step,play,base}=setup();
  const top=lift().at(-1);
  const after=step(packet(.32,{one:true}));
  assert.equal(after.support.hands.left,undefined);
  assert.ok(after.support.load<1);
  assert.ok(top.support.hands.left);
  const rest=play(.20,()=>packet(.32,{one:true})).at(-1);
  assert.ok(rest.pose.hips[1]<top.pose.hips[1]-.025);
  const released=step({commands:[['suspend']],...packet(.32)});
  assert.equal(Object.keys(released.support?.hands??{}).length,0);
  const low=play(2,()=>({})).at(-1);
  assert.ok(Math.abs(low.pose.hips[1]-base.hips[1])<.03);
  assert.ok(!low.support&&!low.grip&&!low.anchors);
});

test('contact ownership yields to an explicit grip or pin at the current pose',()=>{
  for(const op of ['pin','grab']){
    const {lift,step,packet}=setup(),f=lift().at(-1);
    const hand=f.pose.rightHand;
    const take=step({...packet(.32),commands:[op==='pin'?['pin','rightHand',hand]:['grab','rightHand']]});
    assert.equal(take.support,undefined);
    assert.equal(op==='pin'?take.anchors[0].part:take.grip.part,'rightHand');
    assert.ok(Math.abs(take.pose.hips[1]-f.pose.hips[1])<.04);
    const free=step({commands:[op==='pin'?['unpinAll']:['release',false]]});
    assert.ok(!free.grip&&!free.anchors&&!free.support);
  }
});

test('a distal support carries the limb while the other foot stays down',()=>{
  for(const region of ['Forearm','Hand','Calf','Foot']){
    const {lift,base}=setup(),leg=region==='Foot'||region==='Calf';
    const f=lift({region,one:true},.16).at(-1),joint=leg?'rightAnkle':'rightHand';
    assert.ok(f.pose[joint][1]>base[joint][1]+.075,region);
    assert.ok(f.pose.leftAnkle[1]<base.leftAnkle[1]+.025,region);
    assert.ok(f.pose.hips[1]<base.hips[1]+.05,region);
  }
});

test('two palms can bear weight at different heights, with no inverted low fulcrum',()=>{
  for(const region of ['shoulders','chest','hips','Thigh']){
    const {lift,base}=setup();
    const top=lift({region}).at(-1);
    assert.ok(top.pose.hips[1]>base.hips[1]+.21,region);
    assert.ok(Math.abs(top.pose.lean)<.31&&Math.abs(top.pose.roll)<.31,region);
  }
  const {lift,play,packet}=setup();
  lift();
  const tilt=play(.45,t=>packet(.32,{dy:.04*t})).at(-1);
  assert.ok(tilt.pose.leftShoulder[1]-tilt.pose.rightShoulder[1]>.035);
});

test('rate changes, angles and the back of an open hand all keep a bounded support',()=>{
  const heights=[];
  for(const hz of [36,60,72,90,120,144]){
    const {lift,base}=setup(hz);
    const top=lift({back:hz===90,angle:hz===60?.35:0}).at(-1);
    heights.push(top.pose.hips[1]-base.hips[1]);
    assert.equal(top.state,'suspended',String(hz));
  }
  assert.ok(Math.min(...heights)>.23&&Math.max(...heights)-Math.min(...heights)<.03,heights.join());
});

test('a hand that breaks away cannot tow another site on the same stroke',()=>{
  const {lift,packet,step}=setup();
  lift();
  const brk=step(packet(.32,{dx:.28}));
  assert.ok(!Object.keys(brk.support.hands).length);
  for(let i=0;i<9;i++){
    const f=step(packet(.32+i*.006,{region:'head'}));
    assert.ok(!Object.keys(f.support?.hands??{}).length);
  }
});

test('downward withdrawal cannot pull a resting load, init clears every contact',()=>{
  const {solve,step,lift,packet}=setup();
  lift();
  for(let i=1;i<=4;i++){
    const f=step(packet(.32-i*.028));
    for(const hand of Object.values(f.support?.hands??{}))assert.ok(hand.vertical>=0);
  }
  const restarted=solve(init);
  assert.deepEqual(restarted,createScene()(init));
  assert.deepEqual(step(),setup().step());
});
test('two loaded lower legs can share weight, including the whole return to standing',()=>{
  for(const region of ['Foot','Calf']){
    const {lift,base,play,packet}=setup(),options={region};
    const up=lift(options),top=up.at(-1);
    assert.ok(top.pose.hips[1]-base.hips[1]>.22);
    const down=play(.85,t=>packet(.32*(.5+.5*Math.cos(t*Math.PI)),options));
    const rest=play(2,()=>({}));
    for(const f of [...up,...down,...rest]){
      assert.ok(Math.abs(f.pose.lean)<.42&&Math.abs(f.pose.roll)<.42);
      assert.ok(f.pose.hips[1]>.78);
    }
    assert.ok(!rest.at(-1).pose.rigid);
  }
});

test('a strike and a change of tracking origin spend no support impulse',()=>{
  const {play,packet,step}=setup();
  const hits=play(.16,t=>{
    const p=packet(t*.24);
    for(const list of Object.values(p.surfaces))Object.assign(list[0],{impact:1.5,velocity:[0,1.5,0]});
    return p;
  });
  assert.ok(hits.every(f=>!f.support));
  play(.2,()=>packet());
  assert.ok(!step(packet(.28)).support);
});

test('load samples belong to their own physics tick and disappearing inputs clear even at zero dt',()=>{
  const {solve,packet,lift}=setup();
  lift();
  const s=solve({v:1,op:'step',dt:1/30,capture:true,...packet(.32)});
  assert.equal(s.samples.length,4);
  for(const f of s.samples)assert.ok(f.support?.hands.left.normal>0);
  s.samples[0].support.hands.left.normal=0;
  assert.ok(s.samples[1].support.hands.left.normal>0);
  const loss=solve({v:1,op:'step',dt:0});
  assert.equal(loss.clock,s.clock);
  assert.deepEqual(loss.frame.support.hands,{});
  assert.equal(loss.frame.support.load,0);
  assert.ok(s.frame.support.hands.left.normal>0);
});

test('the spatial picker permits a deliberate supported grip while still blocking a falling body and a ray',()=>{
  const {lift,step,packet}=setup(),f=lift().at(-1);
  const near={part:'rightShoulder',zone:'shoulder',near:true,directGrip:true};
  function press(frame,hit,touchOnly=false){
    const input=new Interaction();
    const view={scale:100,right:[1,0,0],up:[0,1,0],project:()=>[0,0],pick:()=>hit};
    input.handle({type:'down',x:0,y:0,now:1000,touchOnly},frame,view);
    return input.drain();
  }
  assert.deepEqual(press(f,{...near,near:false}),[]);
  assert.deepEqual(press(f,near,true),[]);
  assert.deepEqual(press({...f,support:undefined},near),[]);
  const commands=press(f,near);
  assert.deepEqual(commands,[['grab','rightShoulder']]);
  const next=step({...packet(.32),commands});
  assert.equal(next.grip.part,'rightShoulder');
  assert.ok(next.pose.rigid.supported);
  assert.equal(next.support,undefined);
});

function omit(input,side){
  delete input.palms[side];
  delete input.surfaces[side];
  return input;
}

test('alternating grips and pins keep the opposite palm loaded without accumulating sag',()=>{
  for(const hz of [45,72,120]){
    const {step,lift,packet,play}=setup(hz);
    let f=lift().at(-1);
    const height=f.pose.hips[1];
    for(let i=0;i<10;i++){
      const side=i%2?'left':'right',free=i%2?'right':'left',part=side+'Shoulder';
      const pinned=i%4>=2,target=f.pose[part];
      for(let n=0;n<Math.round(hz*.2);n++){
        const input=omit(packet(.32),side);
        if(!n)input.commands=[pinned?['pin',part,target]:['grab',part]];
        f=step(input);
        assert.equal(f.support?.hands[side],undefined);
        assert.ok(f.support?.hands[free]?.vertical>0);
        assert.equal(f.pose.held,part);
        if(pinned)assert.deepEqual(f.anchors[0].target,target);
        else assert.equal(f.grip.part,part);
        assert.ok(Math.abs(f.pose.hips[1]-height)<.035);
      }
      f=step({...omit(packet(.32),side),commands:[pinned?['unpin',part]:['release',false]]});
      assert.ok(!f.anchors&&!f.grip&&f.support.hands[free]);
      const open=play(.28,()=>packet(.32));
      assert.equal(open[0].support.hands[side],undefined);
      f=open.at(-1);
      assert.ok(f.support.hands[side].vertical>0&&f.support.hands[free].vertical>0);
      assert.ok(Math.abs(f.pose.hips[1]-height)<.02);
    }
  }
});

test('two temporary pins can release into the palms in either order without a new lift stroke',()=>{
  for(const first of ['left','right']){
    const {step,lift,packet,play}=setup();
    const other=first==='left'?'right':'left';
    const top=lift().at(-1);
    const pin=side=>['pin',side+'Shoulder',top.pose[side+'Shoulder']];
    const both=step({commands:[pin(first),pin(other)]});
    assert.equal(both.anchors.length,2);
    assert.equal(both.support,undefined);
    play(.15,()=>({}));
    step({commands:[['unpin',first+'Shoulder']]});
    step(omit(packet(.32),other));
    step({...omit(packet(.32),other),commands:[['unpin',other+'Shoulder']]});
    const open=play(.4,()=>packet(.32));
    assert.ok(open.every(f=>!f.grip&&!f.anchors&&f.pose.hips[1]>top.pose.hips[1]-.065));
    assert.ok(Math.abs(open.at(-1).support.load-1)<.1);
    const end=play(2,()=>({})).at(-1);
    assert.ok(!end.pose.rigid&&!end.support);
  }
});

test('a real gap unloads immediately, then requires fresh, broad contact before sharing weight',()=>{
  const {step,lift,play,packet}=setup();
  const high=lift().at(-1).pose.hips[1];
  for(let i=0;i<5;i++){
    const miss=step(omit(packet(.32),'left'));
    assert.ok(!miss.support.hands.left&&miss.support.hands.right);
    const tap=packet(.32);
    for(const c of tap.surfaces.left)c.face='tip';
    assert.ok(!step(tap).support.hands.left);
    const rejoin=play(.3,()=>packet(.32));
    assert.equal(rejoin[0].support.hands.left,undefined);
    assert.ok(rejoin.at(-1).support.hands.left.normal>0);
    assert.ok(Math.abs(rejoin.at(-1).pose.hips[1]-high)<.015);
  }
  const lost=step({commands:[['suspend']],...packet(.32)});
  assert.deepEqual(lost.support.hands,{});
  const rest=play(2,()=>({})).at(-1);
  assert.ok(!rest.support&&!rest.pose.rigid&&!rest.grip&&!rest.anchors);
});

test('a gradual palm roll retains a loaded surface, a flipped normal or unrelated site cannot',()=>{
  for(const change of ['normal','site','tracking']){
    const {step,lift,play,packet}=setup();
    const top=lift().at(-1);
    const roll=play(.4,t=>{
      const q=packet(.32);
      q.palms.right.back=[Math.sin(Math.PI*t),-Math.cos(Math.PI*t),0];
      return q;
    });
    assert.ok(roll.every(f=>f.support?.hands.right?.vertical>0&&
      Math.abs(f.pose.hips[1]-top.pose.hips[1])<.01));
    const q=packet(.32);
    if(change!=='tracking')q.palms.right.back=[0,1,0];
    for(const c of q.surfaces.right){
      if(change==='normal')c.normal=[0,1,0];
      if(change==='site')c.site='leftFoot';
    }
    const after=step(q);
    assert.ok(!after.support.hands.right&&after.support.hands.left);
  }
});

test('underhand support and opposed side pressure exchange load through a rotating contact plane',()=>{
  for(const region of ['chest','Thigh'])for(const fromSide of [false,true]){
    const {lift,play,packet}=setup();
    const start=lift({region,angle:fromSide?Math.PI/2:0}).at(-1);
    const path=play(1.4,t=>{
      const a=.5-.5*Math.cos(t*Math.PI*2);
      return packet(.32,{region,angle:(fromSide?1-a:a)*Math.PI/2});
    });
    for(const f of path){
      assert.ok(Math.abs(f.pose.hips[1]-start.pose.hips[1])<.04);
      for(const side of ['left','right']){
        const p=f.support.hands[side];
        assert.ok(p.normal>=0&&p.friction<=p.normal*.86+1e-6);
      }
    }
  }
});

test('a wrist lifted first keeps its calibrated target while the other hand takes load and releases',()=>{
  for(const side of ['left','right']){
    const {step,base,packet,play}=setup();
    const part=side+'Hand',other=side==='left'?'right':'left';
    const offset=[.02,.01,.03],target=[...base[part]];
    target[1]=2.43;
    step({commands:[['grab',part],['lift',part,offset]]});
    play(1.1,t=>({commands:[['move',target.map((v,i)=>v+(base[part][i]-v)*(.5+.5*Math.cos(Math.PI*t)))]]}));
    const up=play(1.3,()=>({commands:[['move',target]]})).at(-1);
    const free=t=>{
      const q=omit(packet(0,{region:'hips'}),side);
      const p=[...up.pose.hips];p[1]+=t*.085;
      q.palms[other].point=p;
      for(const c of q.surfaces[other])c.point=p;
      return q;
    };
    const mixed=play(.32,free);
    for(const f of mixed){
      assert.deepEqual(f.grip.target,target);
      assert.deepEqual(f.pose.rigid.offset,offset);
      assert.ok(Math.abs(f.pose[part][1]-target[1])<.002);
      assert.ok(!f.support?.hands[side]);
    }
    assert.ok(mixed.some(f=>f.support?.hands[other]?.vertical>20));
    const released=step({...free(1),commands:[['release',false]]});
    assert.ok(!released.grip&&!released.anchors&&released.support?.hands[other]);
    assert.ok(Math.abs(released.pose.hips[1]-mixed.at(-1).pose.hips[1])<.02);
    const rest=play(7,()=>({})).at(-1);
    assert.ok(!rest.support&&!rest.pose.rigid&&!rest.grip&&!rest.anchors);
  }
});

test('two hands sharing a segment do not depend on input order or hand labels',()=>{
  function trial(swapped){
    const {step,packet}=setup();
    return Array.from({length:104},(_,i)=>{
      const y=.22*Math.min(1,Math.max(0,(i-15)/58));
      const a=packet(y,{one:true,region:'UpperArm',depth:.025});
      const b=packet(y*.97,{one:true,region:'UpperArm',dx:.018,depth:.034});
      const q={palms:{},surfaces:{}};
      for(const key of ['palms','surfaces']){
        q[key][swapped?'right':'left']=a[key].right;
        q[key][swapped?'left':'right']=b[key].right;
      }
      return step(q);
    });
  }
  const a=trial(false),b=trial(true);
  assert.ok(a.some(f=>f.support?.hands.left&&f.support?.hands.right));
  for(const [i,f] of a.entries()){
    const g=b[i];
    for(const joint of ['hips','chest','rightHand','rightElbow']){
      assert.ok(Math.hypot(...f.pose[joint].map((v,j)=>v-g.pose[joint][j]))<1e-6);
    }
    assert.equal(f.state,g.state);
    assert.ok(Math.abs((f.support?.load??0)-(g.support?.load??0))<1e-6);
  }
});

test('a stationary pin frees both player hands after the takeover packet',()=>{
  for(const side of ['left','right']){
    const {step,lift,packet,play}=setup();
    const first=lift().at(-1),part=side+'Shoulder',target=first.pose[part];
    const pin=step({...packet(.32),commands:[['pin',part,target]]});
    assert.equal(pin.support,undefined);
    const ready=play(.3,()=>packet(.32)).at(-1);
    assert.deepEqual(ready.anchors[0].target,target);
    assert.ok(ready.support?.hands.left&&ready.support?.hands.right);
    const held=play(.32,()=>packet(.32));
    assert.ok(held.every(f=>Math.abs(f.pose[part][1]-target[1])<.002));
    const free=step({...packet(.32),commands:[['unpinAll']]});
    assert.ok(!free.grip&&!free.anchors);
    assert.deepEqual(Object.keys(free.support.hands),['left','right']);
    const rest=play(2,()=>({})).at(-1);
    assert.ok(!rest.support&&!rest.pose.rigid);
  }
});

test('asymmetric thigh and shin support survives a roll or a knee takeover on either side',()=>{
  for(const side of ['left','right'])for(const grip of [false,true]){
    const other=side==='left'?'right':'left',part=side+'Knee';
    const {base,step,play,packet}=setup(45);
    let last=base.hips,shared=false,held=false,peak=0;
    for(let i=1;i<=108;i++){
      const t=i/45;
      const lift=Math.max(0,Math.min(1,(t-.11)/.71,(2.3-t)/.72));
      const height=.095*(1-Math.cos(Math.PI*lift));
      const phase=Math.PI*Math.max(0,Math.min(1,(t-.82)/.74));
      const swing=Math.sin(phase*2);
      const q=packet(height+.014*swing,{region:'Thigh',angle:swing*.33,dx:.02*swing});
      const low=packet(height-.014*swing,{region:'Calf',angle:swing*.33,dx:-.024*swing});
      q.palms[other]=low.palms[other];
      q.surfaces[other]=low.surfaces[other];
      if(!grip)q.palms[other].back=[Math.sin(phase),-Math.cos(phase),0];
      if(grip&&i>=42&&i<=54){
        omit(q,side);
        if(i===42)q.commands=[['grab',part]];
        if(i===54)q.commands=[['release',false]];
      }
      const {pose,support,anchors,grip:active}=step(q);
      shared||=!!(support?.hands[side]&&support.hands[other]);
      held||=active?.part===part&&support?.hands[other]?.site===other+'Calf';
      peak=Math.max(peak,pose.hips[1]-base.hips[1]);
      assert.ok(!anchors&&Math.abs(pose.lean)<.7&&Math.abs(pose.roll)<.7);
      assert.ok(Math.hypot(...pose.hips.map((x,j)=>x-last[j]))<.035);
      last=pose.hips;
    }
    assert.ok(shared&&peak>.13);
    assert.equal(held,grip);
    const rest=play(2,()=>({})).at(-1);
    assert.ok(!rest.support&&!rest.grip&&!rest.anchors&&!rest.pose.rigid);
    assert.ok(Math.abs(rest.pose.hips[1]-base.hips[1])<.03);
  }
});

test('lifting under the pelvis and removing a palm lets the load land without pivoting through the support',()=>{
  for(const hz of [60,72,90,120]){
    const {lift,step,packet,base}=setup(hz),region='hips';
    const start=lift({region}).at(-1);
    assert.ok(start.pose.hips[1]-base.hips[1]>.22);
    const side=hz===60||hz===90?'left':'right';
    let f,tilt=0;
    for(let i=0;i<2*hz;i++){
      f=step(omit(packet(.32,{region}),side));
      assert.ok(!f.grip&&!f.anchors&&!f.support?.hands[side]);
      tilt=Math.max(tilt,Math.hypot(f.pose.roll,f.pose.lean));
    }
    assert.ok(tilt<.8,side+' at '+hz+' Hz tilted '+tilt);
    assert.ok(!f.pose.rigid&&Math.abs(f.pose.hips[1]-base.hips[1])<.03);
  }
});

test('a two-frame gap under the heel unloads that foot and leaves both knees stable on return',()=>{
  for(const hz of [60,72,90,120]){
    const {lift,step,packet,base}=setup(hz),region='Foot';
    const start=lift({region}).at(-1);
    assert.ok(start.pose.hips[1]-base.hips[1]>.25);
    const side=hz===60||hz===120?'right':'left';
    let f;
    for(let i=0;i<5*hz;i++){
      const q=packet(.32,{region});
      f=step(i<2?omit(q,side):q);
      if(i<2)assert.ok(!f.support.hands[side]);
      assert.ok(!f.grip&&!f.anchors);
      assert.ok(Math.hypot(f.pose.roll,f.pose.lean)<.35);
      assert.ok(f.pose.hips[1]>start.pose.hips[1]-.055);
    }
    assert.ok(f.support.hands[side].vertical>0&&f.support.load>.9);
    assert.equal(step().support.load,0);
  }
});

test('a knee held over the same supported shin keeps its target and can settle after the handoff',()=>{
  for(const [hz,hand,pin] of [[45,'right',false],[45,'left',true],[72,'left',false],[90,'right',true]]){
    const {lift,packet,step,base}=setup(hz),options={region:'Calf',cross:true};
    const start=lift(options).at(-1),joint=hand+'Knee',target=start.pose[joint];
    const other=hand==='left'?'right':'left';
    let f,tilt=0,released=false;
    for(let i=1;i<=3*hz;i++){
      const q=packet(.32,options);
      const held=i/hz<.30;
      if(held){
        omit(q,hand);
        if(i===1)q.commands=[pin?['pin',joint,target]:['grab',joint]];
      }else if(!released){
        q.commands=[pin?['unpinAll']:['release',false]];
        released=true;
      }
      f=step(q);
      if(held){
        const active=pin?f.anchors[0]:f.grip;
        assert.equal(active.part,joint);
        assert.ok(Math.hypot(...active.target.map((x,j)=>x-target[j]))<.001);
        assert.equal(f.support.hands[other].site,hand+'Calf');
      }else assert.ok(!f.grip&&!f.anchors);
      tilt=Math.max(tilt,Math.hypot(f.pose.roll,f.pose.lean));
    }
    assert.ok(tilt<1.25,hand+' at '+hz+' Hz tilted '+tilt);
    assert.ok(f.pose.hips[1]>base.hips[1]-.06);
  }
});

test('a returning palm beyond the upper arm cannot restore a seat until the hand comes underneath',()=>{
  for(const hz of [60,72,90,120])for(const lower of [false,true]){
    const {lift,step,packet,base}=setup(hz);
    const side=hz===60||hz===90?'right':'left';
    let f=lift().at(-1),caught=false;
    for(let i=0;i<2*hz;i++){
      const t=i/hz-.18,q=packet(.32);
      if(t<0||t>=.25)omit(q,side);
      else if(lower&&t>.09){
        // Keep reporting the same hand. Move down to reacquire the
        // falling arm, then raise the palm a few centimetres.
        const down=Math.min(1,(t-.09)/.10),up=Math.min(1,Math.max(0,(t-.19)/.04));
        q.palms[side].point[1]-=.18*(down-.21*up);
      }
      f=step(q);
      const force=f.support?.hands[side]?.vertical??0;
      if(!lower||t<=.09)assert.equal(force,0);
      caught||=force>1;
      assert.ok(!f.grip&&!f.anchors);
      assert.ok(Math.hypot(f.pose.lean,f.pose.roll)<.75);
      assert.ok(f.pose.hips[1]>base.hips[1]-.065);
    }
    assert.equal(caught,lower,side+' at '+hz+' Hz');
  }
});

test('two palms under the pelvis can exchange pressure over a short gap without losing the seat',()=>{
  for(const hz of [55,80,100]){
    const {lift,step,packet}=setup(hz),region='hips';
    const start=lift({region}).at(-1);
    let f,unloaded=false;
    for(let i=1;i<=Math.round(1.35*hz);i++){
      const t=i/hz,wave=Math.sin(Math.min(1,t/.48)*Math.PI*2);
      const q=packet(.32,{region,dy:.053*wave,depth:.030+.005*Math.sin(1.6*t)});
      for(const side of ['left','right']){
        const p=q.palms[side].point;
        p[0]+=(side==='left'?1:-1)*.008*wave;
        p[2]+=.008*wave;
      }
      f=step(q);
      unloaded||=Object.keys(f.support?.hands??{}).length===1;
      assert.ok(!f.grip&&!f.anchors&&f.pose.hips[1]>start.pose.hips[1]-.09);
    }
    assert.ok(unloaded&&f.support.hands.left.vertical>0&&f.support.hands.right.vertical>0);
  }
});

test('a heel that has dropped through its old seat cannot be lifted through the adjacent shin',()=>{
  for(const hz of [55,72,120]){
    const {lift,step,packet,base}=setup(hz),region='Foot';
    const side=hz===72?'right':'left';
    const start=lift({region}).at(-1);
    assert.ok(start.pose.hips[1]-base.hips[1]>.25);
    for(let i=0;i<3*hz;i++){
      const q=packet(.32,{region});
      const f=step(i<Math.round(hz/8)?omit(q,side):q);
      assert.ok(!f.grip&&!f.anchors);
      assert.ok(Math.hypot(f.pose.roll,f.pose.lean)<.6);
      assert.ok(f.pose.hips[1]>base.hips[1]-.08);
    }
  }
});

test('the side of a shin cannot keep lifting a heel after it rolls past the palm',()=>{
  for(const hz of [45,60,72,90,120])for(const touch of ['side','opposed','under']){
    const {lift,step,packet,base}=setup(hz),region='Foot';
    const side=hz===60||hz===90?'left':'right';
    const start=lift({region}).at(-1);
    assert.ok(start.pose.hips[1]-base.hips[1]>.25);
    assert.ok(start.support.hands[side].vertical>0);
    // A broad palm rolls over the ankle. Keep tracking the same hand
    // and reporting the same pressure, but the sole is no longer there.
    for(let i=1;i<=Math.round(hz*.13);i++){
      const q=packet(.32,{region});
      q.palms[side].point[1]+=Math.min(.046,1.42*i/hz);
      for(const c of q.surfaces[side]){
        c.site=side+'Calf';
        c.normal=touch==='under'?[0,-1,0]:[touch==='opposed'&&c.link%2?-1:1,0,0];
      }
      const f=step(q);
      const vertical=f.support?.hands[side]?.vertical??0;
      if(touch==='under')assert.ok(vertical>0);
      else if(i/hz>=.045)assert.equal(vertical,0,side+' at '+hz+' Hz');
      assert.ok(!f.grip&&!f.anchors);
    }
  }
});

test('a hand returning higher up a fallen shin samples the current material point',()=>{
  for(const hz of [60,72,90,120]){
    const catchAt=alias=>{
      const {lift,step,packet}=setup(hz),options={region:'Calf',cross:true};
      const start=lift(options).at(-1),hand=hz===60||hz===120?'left':'right';
      const side=hand==='right'?'left':'right';
      assert.ok(start.support.hands[hand].vertical>0);
      const poses=[];
      let f,held=true,received=false;
      for(let i=1;i<=Math.ceil(hz*.55);i++){
        const q=packet(.32,options);
        if(i/hz<.38){
          omit(q,hand);
          if(i===1)q.commands=[['grab',hand+'Knee']];
        }else{
          if(held)q.commands=[['release',false]];
          held=false;
          if(alias)for(const c of q.surfaces[hand])c.site=side+'Foot';
        }
        f=step(q);
        if(!held){
          const force=f.support?.hands[hand]?.vertical??0;
          poses.push([...f.pose.hips,force]);
          received||=force>5;
        }
      }
      assert.ok(received&&!f.grip&&!f.anchors);
      return poses;
    };
    // Both labels use the knee-to-ankle capsule. The alias cannot
    // recover the former seat and supplies a fresh-contact reference.
    assert.deepEqual(catchAt(false),catchAt(true),hz+' Hz');
  }
});

test('a palm above the entire thigh cannot support it through a stale surface packet',()=>{
  for(const [hz,hold] of [[45,.47],[72,.30],[72,.38],[90,.47],[120,.47]]){
    const {lift,step,packet}=setup(hz),options={region:'Thigh',cross:true};
    lift(options);
    let f,released=false;
    for(let i=1;i<=4*hz;i++){
      // Deliberately keep sending the old upward pressure even if
      // the hip has rolled right through the stationary palm.
      const q=packet(.32,options);
      if(i/hz<hold){
        omit(q,'right');
        if(i===1)q.commands=[['grab','rightKnee']];
      }else if(!released){
        q.commands=[['release',false]];
        released=true;
      }
      f=step(q);
      for(const [hand,h] of Object.entries(f.support?.hands??{})){
        if(h.vertical<=10)continue;
        const side=hand==='left'?'right':'left';
        const top=Math.max(f.pose[side+'Hip'][1],f.pose[side+'Knee'][1]);
        assert.ok(q.palms[hand].point[1]<top+.14,hz+' Hz '+hand);
      }
    }
    assert.ok(!f.grip&&!f.anchors);
    if(hold===.30)assert.ok(f.support.load>.9);
    else assert.ok(!(f.support?.load>0));
  }
});

test('a tilted thigh can roll across the edge of a level palm without losing support',()=>{
  for(const hz of [80,100]){
    const {lift,step,packet}=setup(hz),options={region:'Thigh',back:hz===80};
    const start=lift(options).at(-1);
    for(let i=1;i<=Math.round(hz*1.34);i++){
      const t=i/hz,wave=Math.sin(2*Math.PI*Math.min(1,t/.48));
      const q=packet(.32,{...options,depth:.030+.005*Math.sin(1.6*t),dy:.036*wave});
      for(const [side,sign] of [['left',1],['right',-1]]){
        const p=q.palms[side].point;
        p[0]+=.008*wave*sign;
        p[2]+=.008*wave;
        for(const c of q.surfaces[side])c.normal=[sign*Math.sin(.60*wave),-Math.cos(.60*wave),0];
      }
      const f=step(q);
      assert.ok(!f.grip&&!f.anchors);
      assert.ok(f.pose.hips[1]>start.pose.hips[1]-.09);
    }
  }
});
