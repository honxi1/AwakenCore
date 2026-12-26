// SPDX-License-Identifier: AGPL-3.0-only
// Run with node --test core/examples/playground/test-spatial.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HandGesture,SpatialInput,spatialView,chooseTarget} from './spatial.mjs';
import {createScene} from '../../pose-solver/src/scene/index.mjs';
import {createInteractionSession} from '../../pose-solver/src/interaction/public.mjs';

const plus=(a,b)=>a.map((n,i)=>n+b[i]);
const sample=(point,pressed=true,key='a')=>({point,pressed,key});
const close=(a,b)=>assert.ok(Math.hypot(...a.map((v,i)=>v-b[i]))<1e-6,JSON.stringify({a,b}));

function rig(offsets={}){
  const solve=createScene(),commands=[];
  let scene=solve({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42}),now=1000;
  const body={...scene.frame,queue:(...c)=>commands.push(c)};
  const view=spatialView({point:p=>plus(body.pose[p],offsets[p]??[0,0,0])});
  const session=createInteractionSession(body,view,{proactive:false});
  const input=new SpatialInput(view);
  const targets=['leftHand','rightHand','head'].map(part=>({part,center:view.point(part),
    radius:.1,zone:part==='head'?'hair':'palm'}));
  function tick(samples,dt=16,observer=[0,1.6,1.2]){
    now+=dt;
    for(const t of targets)t.center=view.point(t.part);
    input.step(now,samples,targets,session,()=>{},body);
    session.tick(now);
    const packet={v:1,op:'step',gait:'A',observer,dt:Math.min(.1,dt*.001),commands:commands.splice(0)};
    session.prepare(packet,scene);scene=solve(packet);
    assert.equal(scene.error,undefined);
    session.present(scene,packet);
    Object.assign(body,scene.frame,{anchors:scene.frame.anchors??[]});
    return packet.commands;
  }
  return {body,tick,session,input,points:targets.map(x=>x.center)};
}

test('direct contact has priority over a distant aim',()=>{
  const targets=[{part:'leftHand',center:[0,0,-1],radius:.1},{part:'rightHand',center:[.03,0,0],radius:.1}];
  const s={point:[0,0,0],ray:{origin:[0,0,0],direction:[0,0,-1]}};
  assert.equal(chooseTarget(s,targets).part,'rightHand');
  assert.equal(chooseTarget(s,[targets[0]]).part,'leftHand');
  assert.equal(chooseTarget(s,[{...targets[0],center:[0,0,1]}]),null);
});

test('one grab uses 1:1 world deltas despite head motion or another press on the same wrist',()=>{
  const {tick,body,points:[a,b]}=rig();
  tick([sample(a)]);const origin=[...body.grip.target];
  tick([sample(a),sample(a,true,'b')],16,[.35,1.56,.77]);
  close(body.grip.target,origin);
  const delta=[.11,.07,.095];
  tick([sample(plus(a,delta)),sample(b,true,'b')]);
  assert.equal(body.grip.part,'leftHand');close(body.grip.target,plus(origin,delta));
  tick([sample(a,false),sample(b,true,'b')]);assert.equal(body.grip,null);
  tick([sample(b,true,'b')]);assert.equal(body.grip,null);
});

test('hold uses the original 600ms lift and cannot create a desktop pin',()=>{
  const {tick,body,points:[p]}=rig();
  tick([sample(p)]);
  for(let i=0;i<29;i++)tick([sample(p)],20);
  assert.equal(body.grip.rigid,false);
  tick([sample(p)],20);assert.equal(body.grip.rigid,true);
  for(let i=0;i<46;i++)tick([sample(p)],20);
  assert.ok(!body.anchors?.length);
  tick([sample(p,false)]);assert.equal(body.grip,null);
});

test('lost pose and long tracking gaps cancel without impulse or re-grabbing',()=>{
  for(const gap of [false,true]){
    const {tick,body,points:[p]}=rig();
    tick([sample(p)]);
    const cmds=gap?tick([sample(p)],350):tick([]);
    assert.ok(cmds.some(([op,impulse])=>op==='release'&&impulse===false));
    assert.equal(body.grip,null);
    tick([sample(p)]);assert.equal(body.grip,null);
    tick([sample(p,false)]);tick([sample(p)]);assert.ok(body.grip);
  }
});

test('hair contact stays touch-only on a fast stroke or a long hold',()=>{
  const {tick,points:[,,p],body,session}=rig();
  tick([sample(p)]);
  for(let i=0;i<40;i++)tick([sample(plus(p,[.05*Math.sin(i),0,0]))],20);
  assert.ok(session.interaction.press.touchOnly);
  assert.equal(body.grip,null);
  tick([sample(plus(p,[0,0,.24]))]);assert.equal(session.interaction.press,null);
});

test('pinch hysteresis, missing joints, and open-hand wave with cooldown',()=>{
  const g=new HandGesture();
  const pose=(x,width)=>({wrist:[x,1.23,0],thumb:[x+width,1.36,0],
    index:[x,1.36,0],middle:[x,1.38,0],little:[x,1.34,0]});
  assert.equal(g.update({},0),null);
  assert.deepEqual([.048,.017,.026,.032,.042].map((w,i)=>g.update(pose(0,w),i*20).pressed),
    [false,true,true,true,false]);
  const flags=[0,.11,-.08,.06,-.09,.03,-.08].map((x,i)=>g.update(pose(x,.08),100+i*100).wave);
  assert.equal(flags.filter(Boolean).length,1);
});

test('spatial and desktop gestures give the same planar grab, motion and release stream',()=>{
  const a=rig(),b=rig(),p=a.points[0];
  let now=1000;
  const reference=spatialView({point:()=>p});
  for(const [type,delta] of [['down',[0,0,0]],['move',[.003,.002,0]],['move',[.14,.04,0]],
                            ['move',[.18,-.06,0]],['up',[.18,-.06,0]]]){
    const point=plus(p,delta);
    const [x,y]=reference.projectPoint(point);
    const actual=a.tick([sample(point,type!=='up')]);
    now+=16;
    b.input.view.hit={part:'leftHand',zone:'palm'};
    b.session.handle({type,x,y,now});
    const expected=b.tick([]);
    assert.deepEqual(actual,expected);
    close(a.body.pose.leftHand,b.body.pose.leftHand);
    assert.equal(a.body.steps,b.body.steps);
  }
});

test('a room control fires once per press and cannot steal a grabbed wrist',()=>{
  const {input,session,points:[p]}=rig(),calls=[];
  const target={center:p,radius:.075,action:'left'};
  for(const [i,down] of [true,true,true,false,true].entries()){
    input.step(1000+i*16,[sample(p,down)],[target],session,key=>calls.push(key));
  }
  assert.deepEqual(calls,['left','left']);
  assert.equal(session.interaction.press,null);
  const b=rig();
  b.tick([sample(b.points[0])]);
  b.input.step(1040,[sample(b.points[0]),sample(p,true,'b')],[target],b.session,key=>calls.push(key));
  assert.equal(calls.length,2);
  assert.ok(b.session.interaction.press);
});

const L='leftHand',R='rightHand';
const pin=(body,part)=>body.anchors.find(a=>a.part===part)?.target;
const left={handedness:'left'},right={handedness:'right'};
const hands=(a,b,x=true,y=true)=>[sample(a,x,right),sample(b,y,left)];

test('simultaneous wrists keep independent model offsets and 3D deltas in either input order',()=>{
  const offsets={[L]:[-.074,.10,.01],[R]:[.074,.10,-.01]};
  const run=reverse=>{
    const {tick,input,body,session,points:[a,b]}=rig(offsets);
    const l=body.pose[L],r=body.pose[R];
    const pair=hands(a,b);
    tick(reverse?pair.reverse():pair);
    assert.deepEqual(body.anchors.map(a=>a.part),[L,R]);
    assert.equal(body.grip,null);assert.equal(session.interaction.press,null);
    for(const part of [L,R])close(input.pair.offsets[part],offsets[part]);
    const u=[.08,.12,-.09],v=[-.1,.04,.13];
    const pull=hands(plus(a,u),plus(b,v));
    // Changing the source iteration order or the observer never swaps wrists.
    for(let i=0;i<15;i++)tick(pull.reverse(),16,[.42,1.4,.85]);
    close(pin(body,L),plus(l,u));close(pin(body,R),plus(r,v));
    assert.deepEqual(body.pose.rigid.wrists,{left:1,right:1});
    return [body.pose[L],body.pose[R],body.pose.hips];
  };
  assert.deepEqual(run(false),run(true));
});

test('crossing the controllers never swaps the acquired wrists',()=>{
  const {tick,body,points:[a,b]}=rig();
  tick(hands(a,b));
  for(let i=1;i<=32;i++){
    const u=[-.76*i/32,.18*i/32,.09],v=[.76*i/32,.17*i/32,-.06];
    tick(hands(plus(a,u),plus(b,v)).reverse());
    close(pin(body,L),plus(a,u));close(pin(body,R),plus(b,v));
  }
});

test('either hand can let go, keep dragging with the other and join again',()=>{
  for(const keep of [L,R]){
    const {tick,input,body,points:[a,b]}=rig();
    for(let i=0;i<18;i++)tick(hands(a,b));
    const free=keep===L?R:L,target=pin(body,keep),delta=[.05,.01,.065];
    const [l,r]=keep===L?[plus(a,delta),b]:[a,plus(b,delta)];
    const cmds=tick(hands(l,r,keep===L,keep===R));
    assert.deepEqual(cmds.filter(c=>c[0]==='unpin'),[['unpin',free]]);
    assert.equal(body.anchors.length,1);assert.equal(input.holds(free),false);
    close(pin(body,keep),plus(target,delta));
    for(let i=0;i<14;i++)tick(hands(l,r,keep===L,keep===R));
    const fresh=input.view.point(free);
    const next=keep===L?hands(l,fresh):hands(fresh,r);
    tick(next);
    assert.equal(body.anchors.length,2);
    close(pin(body,keep),plus(target,delta));
    tick(hands(l,r,false,false));
    assert.equal(input.pair,null);assert.deepEqual(body.anchors,[]);
    for(let i=0;i<580&&body.state!=='idle';i++)tick([]);
    assert.equal(body.state,'idle');
    tick([sample(input.view.point(keep))]);
    assert.equal(body.grip.part,keep);assert.equal(body.grip.rigid,false);
    assert.equal(body.anchors.length,0);
  }
});

test('the second grip takes over a moving lift without releasing the airborne body',()=>{
  const {tick,body,input,points:[a]}=rig({[L]:[-.07,.10,0],[R]:[.07,.10,0]});
  const pull=y=>sample(plus(a,[0,y,.02*y]),true,right);
  for(let i=0;i<42;i++)tick([pull(0)]);
  assert.ok(body.grip.rigid);
  for(let i=1;i<=110;i++)tick([pull(i*.012)]);
  assert.equal(body.state,'suspended');
  const {target}=body.pose.rigid,hips=body.pose.hips;
  const cmds=tick([pull(1.33),sample(input.view.point(R),true,left)]);
  assert.equal(body.anchors.length,2);
  assert.equal(body.state,'suspended');
  close(pin(body,L),plus(target,[0,.01,.0002]));
  assert.ok(Math.hypot(...body.pose.hips.map((v,i)=>v-hips[i]))<.05);
  assert.ok(cmds.findIndex(c=>c[0]==='pin')<cmds.findIndex(c=>c[0]==='release'));
});

test('tracking loss and a controller jump release only the affected wrist until a fresh press',()=>{
  for(const event of ['missing','invalid','jump','replace']){
    const {tick,input,body,session,points:[a,b]}=rig();
    tick(hands(a,b));
    let key=right;
    const other=sample(plus(b,[0,.018,.07]),true,left);
    const gone=event==='missing'||event==='replace';
    if(event==='replace'){
      input.remove(key,session,1017);
      key={handedness:'right'};
    }
    tick(gone?[other]:[other,sample(plus(a,[event==='jump' ? .55 : NaN,0,0]),true,key)]);
    assert.deepEqual(body.anchors.map(t=>t.part),[R]);
    close(pin(body,R),other.point);
    const join=pressed=>tick([other,sample(input.view.point(L),pressed,key)]);
    join(true);assert.equal(body.anchors.length,1);
    join(false);join(true);assert.equal(body.anchors.length,2);
    close(pin(body,R),other.point);
  }
});

test('session loss and a long frame gap clear both grips and block ghost presses',()=>{
  for(const lost of ['cancel','gap']){
    const {tick,input,session,body,points:[a,b]}=rig();
    tick(hands(a,b));
    if(lost==='cancel')input.cancel(session,1017);
    const commands=tick(hands(a,b),lost==='gap'?350:16);
    assert.ok(commands.some(c=>c[0]==='unpinAll')||commands.filter(c=>c[0]==='unpin').length===2);
    assert.deepEqual(body.anchors,[]);assert.equal(input.pair,null);
    assert.equal(session.interaction.press,null);
    for(let i=0;i<12;i++)tick(hands(a,b));
    assert.deepEqual(body.anchors,[]);assert.equal(body.grip,null);
  }
});

test('a duplicate source, a head touch or a held button crossing a wrist cannot start a pair',()=>{
  for(const kind of ['duplicate','head','already down']){
    const {tick,body,points:[a,b,h]}=rig();
    const second=kind==='duplicate'?{handedness:'right'}:left;
    const first=sample(a,true,right);
    tick([first]);
    tick([first,sample(kind==='head'?h:kind==='duplicate'?b:[1.4,.5,0],true,second)]);
    tick([first,sample(b,true,second)]);
    assert.equal(body.grip.part,L);
    assert.equal(body.anchors.length,0);
  }
});
