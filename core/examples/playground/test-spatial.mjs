// SPDX-License-Identifier: AGPL-3.0-only
// Run with node --test core/examples/playground/test-spatial.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HandGesture,SpatialInput,spatialView,chooseTarget} from './spatial.mjs';
import {RoomPins} from './xr-pins.mjs';
import {bodyTargets,frontTargets,palmTarget,handPressure} from './hand-contact.mjs';
import {createScene} from '../../pose-solver/src/scene/index.mjs';
import {createInteractionSession} from '../../pose-solver/src/interaction/public.mjs';

const plus=(a,b)=>a.map((n,i)=>n+b[i]);
const sample=(point,pressed=true,key='a')=>({point,pressed,key});
const close=(a,b)=>assert.ok(Math.hypot(...a.map((v,i)=>v-b[i]))<1e-6,JSON.stringify({a,b}));

function rig(offsets={},withBody=false){
  const solve=createScene(),commands=[];
  let scene=solve({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,stationaryIdle:true}),now=1000;
  const body={...scene.frame,queue:(...c)=>commands.push(c)};
  const view=spatialView({point:p=>plus(body.pose[p],offsets[p]??[0,0,0])});
  const session=createInteractionSession(body,view,{proactive:false});
  const input=new SpatialInput(view);
  let result;
  const targets=['leftHand','rightHand','head'].map(part=>({part,center:view.point(part),
    radius:.1,zone:part==='head'?'hair':'palm'}));
  function tick(samples,dt=16,observer=[0,1.6,1.2]){
    now+=dt;
    for(const t of targets)t.center=view.point(t.part);
    const extras=typeof withBody==='function'?withBody(view):withBody?[...bodyTargets(view),...frontTargets(view)]:[];
    input.step(now,samples,[...targets,...extras],session,()=>{},body);
    session.tick(now);
    const packet={v:1,op:'step',gait:'A',observer,dt:Math.min(.1,dt*.001),commands:commands.splice(0)};
    if(input.push)packet.push=input.push;
    session.prepare(packet,scene);scene=solve(packet);
    assert.equal(scene.error,undefined);
    result=session.present(scene,packet);
    Object.assign(body,scene.frame,{anchors:scene.frame.anchors??[]});
    return packet.commands;
  }
  return {body,tick,session,input,targets,get result(){return result;},points:targets.map(x=>x.center)};
}

test('direct contact has priority over a distant aim',()=>{
  const targets=[{part:'leftHand',center:[0,0,-1],radius:.1},{part:'rightHand',center:[.03,0,0],radius:.1}];
  const s={point:[0,0,0],ray:{origin:[0,0,0],direction:[0,0,-1]}};
  assert.equal(chooseTarget(s,targets).part,'rightHand');
  assert.equal(chooseTarget(s,[targets[0]]).part,'leftHand');
  assert.equal(chooseTarget(s,[{...targets[0],center:[0,0,1]}]),null);
});

test('an extended fingertip beats the aim ray and curling the hand cannot move a grip',()=>{
  const {tick,body,session,points:[a,b]}=rig(),reference=rig();
  const point=plus(a,[0,0,.17]),ray={origin:plus(b,[0,0,.7]),direction:[0,0,-1]};
  const hand=(pressed,tip=a,delta=[0,0,0])=>({...sample(plus(point,delta),pressed),controller:true,tips:[tip],ray});
  tick([hand(false)]);reference.tick([sample(a,false)]);
  tick([hand(true)]);reference.tick([sample(a)]);
  assert.equal(body.grip?.part,'leftHand');
  const base=[...body.grip.target],origin=[...session.interaction.press.origin];
  tick([hand(true,point)]);reference.tick([sample(a)]);
  close(body.grip.target,base);
  const delta=[.105,-.035,.07];
  tick([hand(true,point,delta)]);reference.tick([sample(plus(a,delta))]);
  close(body.grip.target,plus(origin,delta));
  close(body.grip.target,reference.body.grip.target);
  tick([hand(false,point,delta)]);
  assert.equal(body.grip,null);
});

test('a closing finger keeps a recent wrist only across a short, continuous press',()=>{
  for(const mode of ['curl','late','withdraw','lost']){
    const {tick,body,points:[a]}=rig(),point=plus(a,[0,0,.17]);
    tick([{...sample(point,false),controller:true,tips:[a]}]);
    if(mode==='lost')tick([]);
    const p=mode==='withdraw'?plus(point,[0,0,.10]):point;
    tick([{...sample(p),controller:true,tips:[p]}],mode==='late'?180:32);
    assert.equal(body.grip?.part,mode==='curl'?'leftHand':undefined,mode);
  }
});

test('brushing hair without a button makes one real touch, never a grab or a distant touch',()=>{
  const {tick,body,session,points:[,,p]}=rig();
  const ray={origin:plus(p,[0,0,.6]),direction:[0,0,-1]};
  const hand=(dz,x=0)=>({...sample(plus(p,[x,0,dz+.12]),false),tips:[plus(p,[x,0,dz])],ray});
  const touches=list=>list.filter(([cmd])=>cmd==='touch');
  assert.deepEqual(touches(tick([hand(.24)])),[]);
  assert.deepEqual(touches(tick([hand(.07)])),[['touch','head']]);
  for(let i=1;i<=14;i++){
    assert.deepEqual(touches(tick([hand(.07,.004*i)])),[]);
    assert.equal(session.interaction.press?.touchOnly,true);
    assert.equal(body.grip,null);
  }
  assert.equal(session.interaction.press.moved,true);
  tick([hand(.26)]);
  assert.equal(session.interaction.press,null);
  assert.deepEqual(touches(tick([hand(.06)])),[['touch','head']]);
  tick([]);assert.equal(session.interaction.press,null);
});

test('a soft touch yields immediately to either hand deliberately grabbing a wrist',()=>{
  for(const key of ['a','b']){
    const {tick,body,session,points:[p,,h]}=rig();
    tick([sample(h,false)]);
    assert.equal(session.interaction.press?.touchOnly,true);
    tick([...(key==='a'?[]:[sample(h,false)]),sample(p,true,key)]);
    assert.equal(body.grip?.part,'leftHand');
  }
});

test('palm contact extends along the posed hand while an arm never becomes a remote target',()=>{
  const hand={part:'leftHand',zone:'palm',radius:.105,center:[0,1,0],end:[.14,1,0],width:.052};
  const arm={part:'leftElbow',zone:'forearm',center:[0,1.3,0],end:hand.center,radius:.049,nearOnly:true};
  const target=point=>chooseTarget({point,ray:{origin:point,direction:[0,0,-1]}},[arm,hand]);
  assert.equal(target([.147,1,.035])?.part,'leftHand');
  assert.equal(target([.141,1,.081]),null);
  assert.equal(target([0,1.17,.02])?.zone,'forearm');
  assert.equal(target([0,1.17,.65]),null);
  assert.equal(target([0,1.065,0])?.part,'leftHand');
});

test('touching a room button with an open finger is only a highlight, and a click can interrupt petting',()=>{
  const {input,session,points:[,,p]}=rig(),calls=[];
  const menu={center:[-.7,1.35,.2],radius:.075,action:'wave'};
  const hair={center:p,radius:.14,zone:'hair',part:'head'};
  const step=(n,list)=>input.step(1000+n*16,list,[menu,hair],session,key=>calls.push(key));
  const tool=pressed=>({...sample(plus(menu.center,[0,0,.13]),pressed,'tool'),tips:[menu.center]});
  const hovering=tool(false);
  step(0,[hovering]);assert.equal(hovering.hit.action,'wave');
  assert.equal(input.view.hit,null);
  step(1,[sample(p,false),tool(false)]);assert.equal(input.owner?.touch,true);
  assert.deepEqual(calls,[]);
  step(2,[sample(p,false),tool(true)]);
  assert.equal(session.interaction.press,null);
  assert.deepEqual(calls,['wave']);
});

test('a slightly early grip can catch the first wrist but cannot latch at a distance or after loss',()=>{
  for(const mode of ['near','far','late','lost','suspended','jump']){
    const {tick,input,session,body,points:[p]}=rig();
    const hand=q=>({...sample(q),controller:true});
    tick([hand(plus(p,[0,0,mode==='jump' ? .6 : .17]))]);
    if(mode==='lost')tick([]);
    if(mode==='suspended')input.cancel(session,1017);
    if(mode==='late')for(let i=0;i<6;i++)tick([hand(plus(p,[0,0,.17]))],60);
    const point=mode==='far'?plus(p,[0,0,.65]):p;
    tick([{...hand(point),ray:{origin:point,direction:[0,0,-1]}}],45);
    assert.equal(body.grip?.part,mode==='near'?'leftHand':undefined,mode);
  }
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

test('only a distant head ray carries projection metadata, even if a near hand also aims',()=>{
  for(const near of [true,false]){
    const {tick,points:[,,p],body}=rig();
    const origin=plus(p,[0,0,1]),ray={origin,direction:[0,0,-1]};
    const commands=tick([{...sample(near?p:origin),ray}]);
    const cmd=commands.find(([op])=>op==='touch');
    assert.deepEqual(cmd,near?['touch','head']:['touch','head',{projected:true}]);
    assert.equal(body.grip,null);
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
  const target={center:p,radius:.075,action:'wave'};
  for(const [i,down] of [true,true,true,false,true].entries()){
    input.step(1000+i*16,[sample(p,down)],[target],session,key=>calls.push(key));
  }
  assert.deepEqual(calls,['wave','wave']);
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

const finger=(key,p,tip)=>({...sample(p,false,key),controller:true,tips:[tip]});
const contacts=r=>r.result.details.interaction.touches??[];
const strokeAt=(r,key,i)=>{
  const h=r.body.pose.head;
  return finger(key,plus(h,[0,0,.21]),plus(h,[.041*Math.sin(i*.17),.05,.065]));
};

for(const side of [left,right])test('a wrist and a free '+side.handedness+' hand share a frame without changing the pull',()=>{
  const gripKey=side===left?right:left;
  const r=rig(),control=rig(),p=r.points[0];
  let pet=0,pitch=0;
  for(let i=0;i<=110;i++){
    const grip=()=>sample(plus(p,[Math.min(i,65)*.007,.035*Math.sin(i*.08),Math.min(i*.002,.115)]),i<105,gripKey);
    const moving=i>=6&&i<62;
    const inputs=[grip()];
    if(moving)inputs.push(strokeAt(r,side,i));
    const events=r.tick(i%2?inputs.reverse():inputs);
    assert.deepEqual(events,control.tick([grip()]));
    assert.deepEqual(r.body.grip,control.body.grip);
    assert.deepEqual(r.body.pose,control.body.pose);
    assert.equal(r.body.steps,control.body.steps);
    assert.equal(contacts(r).length,Number(moving));
    if(moving){
      assert.equal(contacts(r)[0].hand,side.handedness);
      assert.equal(contacts(r)[0].source,'index');
      assert.equal(r.session.interaction.press.part,L);
      pet=Math.max(pet,r.result.acted.status.pet);
      pitch=Math.max(pitch,Math.abs(r.result.acted.pose.headPitch-control.result.acted.pose.headPitch));
      close(r.result.acted.pose.leftHand,control.result.acted.pose.leftHand);
    }
  }
  assert.ok(pet>.5&&pitch>.04,JSON.stringify({pet,pitch}));
  assert.ok(r.result.acted.status.pet<.03);
});

test('stationary grab still lifts at 600 ms while the other hand strokes and releases',()=>{
  const r=rig(),p=r.points[0];
  for(let i=0;i<=42;i++){
    r.tick([sample(p,true,left),strokeAt(r,right,i)],20);
    assert.equal(r.body.grip?.rigid,i>=30);
    assert.ok(!r.body.anchors?.length);
    if(i>18)assert.ok(r.session.status.pet>.4);
  }
  r.tick([sample(p,false,left),strokeAt(r,right,43)],20);
  assert.equal(r.body.grip,null);
});

test('touch first, grab second, then release the wrist without restarting the other touch',()=>{
  const r=rig(),p=r.points[0];
  let since;
  for(let i=0;i<40;i++){
    const g=sample(plus(p,[Math.min(i*.004,.11),0,0]),i>=10&&i<24,left);
    const events=r.tick([strokeAt(r,right,i),g]);
    assert.equal(contacts(r).length,1);
    const t=contacts(r)[0];
    since??=t.since;
    assert.equal(t.since,since);
    assert.equal(r.body.grip?.part,i>=10&&i<24?L:undefined);
    assert.equal(events.filter(([k])=>k==='touch').length,i===0?1:0);
    if(i>=10)assert.ok(r.session.status.pet>.15);
  }
  r.tick([]);assert.deepEqual(contacts(r),[]);
});

test('two free hands retain separate contact histories through source removal and suspension',()=>{
  const r=rig(),shoulder='rightShoulder';
  r.targets.push({part:shoulder,zone:'shoulder',radius:.09});
  const arm=()=>sample(r.body.pose[shoulder],false,left);
  r.tick([arm(),strokeAt(r,right,0)]);
  assert.deepEqual(contacts(r).map(t=>t.zone),['shoulder','hair']);
  const start=contacts(r)[1].since;
  for(let i=1;i<=15;i++)r.tick([strokeAt(r,right,i),arm()]);
  assert.ok(r.session.status.pet>.4);
  r.input.remove(left,r.session,1244);
  r.tick([strokeAt(r,right,16)]);
  assert.equal(contacts(r)[0].since,start);
  assert.ok(r.session.status.pet>.4);
  r.input.cancel(r.session,1280);
  r.tick([]);assert.deepEqual(contacts(r),[]);
  assert.equal(r.session.status.pet,0);
});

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

test('release one of two wrists, pet with that hand, then rejoin the pair without moving the anchor',()=>{
  for(const side of [left,right]){
    const r=rig(),[a,b]=r.points;
    const keep=side===left?L:R,free=keep===L?R:L;
    const held=sample(keep===L?a:b,true,side===left?right:left);
    r.tick(hands(a,b));
    const target=pin(r.body,keep);
    r.tick([held,sample(r.input.view.point(free),false,side)]);
    assert.deepEqual(r.body.anchors.map(x=>x.part),[keep]);
    for(let n=0;n<36;n++){
      const cmds=r.tick([strokeAt(r,side,n),held]);
      assert.ok(!cmds.some(([k])=>['touch','pin','unpin','release','grab'].includes(k)));
      close(pin(r.body,keep),target);
      assert.equal(contacts(r)[0].hand,side.handedness);
    }
    assert.ok(r.session.status.pet>.5,JSON.stringify({pet:r.session.status.pet,state:r.body.state}));
    r.tick([held,sample(r.input.view.point(free),true,side)]);
    assert.equal(r.body.anchors.length,2);
    assert.deepEqual(contacts(r),[]);
    close(pin(r.body,keep),target);
  }
});

test('removing a grabbed controller leaves the other hand active without a second press',()=>{
  const r=rig();
  const grip=sample(r.points[0],true,left);
  for(let i=0;i<22;i++)r.tick([grip,strokeAt(r,right,i)]);
  const start=contacts(r)[0].since;
  r.input.remove(left,r.session,1353);
  for(let i=22;i<38;i++){
    const cmd=r.tick([strokeAt(r,right,i)]);
    assert.equal(r.body.grip,null);
    assert.equal(contacts(r)[0].since,start);
    assert.ok(!cmd.some(([k])=>k==='touch'||k==='grab'));
    assert.ok(r.session.status.pet>.35);
  }
  r.tick([strokeAt(r,right,38),{...grip,key:{handedness:'left'}}]);
  assert.equal(r.body.grip,null);
  assert.equal(contacts(r)[0].since,start);
});

test('a remote grip origin cannot tap through a clear palm, and two strokes cannot start a wave',()=>{
  const r=rig(),p=r.points[2],outside=plus(p,[0,0,.21]);
  const palm={a:outside,b:plus(outside,[.04,0,0]),radius:.022};
  for(let n=0;n<8;n++){
    const cmds=r.tick([{...finger(right,p,outside),palm}]);
    assert.deepEqual(contacts(r),[]);
    assert.equal(r.session.interaction.press,null);
    assert.ok(!cmds.some(([k])=>k==='touch'));
  }
  for(const order of [[left,right],[right,left]]){
    const s=rig(),actions=[];
    const hands=order.map(key=>({...strokeAt(s,key,0),wave:true}));
    s.input.step(1016,hands,s.targets,s.session,k=>actions.push(k),s.body);
    assert.deepEqual(actions,[]);
    assert.equal(s.input.owner.key,left);
    assert.deepEqual(s.input.view.touches.map(t=>t.hand),['left','right']);
  }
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

function pinPad(handedness='left'){
  const buttons=Array.from({length:6},()=>({pressed:false,value:0}));
  const key={handedness,gamepad:{buttons,mapping:'xr-standard'}};
  return (action='',point=[.8,1,1],pressed=false)=>{
    for(const [i,k] of [[4,'X'],[5,'Y']])buttons[i]={pressed:action.includes(k),value:+action.includes(k)};
    return {...sample(point,pressed,key),controller:true,gripping:pressed,squeeze:+pressed};
  };
}

test('X fixes a wrist in world space immediately or during lift, even if the grip opens on that frame',()=>{
  for(const lifted of [true,false])for(const opening of [false,true]){
    const r=rig({leftHand:[.008,.025,.02]});
    const key=pinPad(),a=r.points[0],hold=(p=a,push=true)=>sample(p,push,right);
    for(let n=0;n<(lifted?48:4);n++)r.tick([hold(),key()]);
    assert.equal(r.input.pinCandidate,L);
    const goal=plus(a,[.036,.07,-.041]);
    r.tick([hold(goal),key()]);
    const target=[...r.session.interaction.press.pinTarget];
    const cmds=r.tick([hold(goal,!opening),key('X')]);
    assert.equal(cmds.filter(c=>c[0]==='pin').length,1);
    assert.equal(r.body.grip,null);
    assert.equal(r.input.owner,null);
    assert.deepEqual([...r.input.pins.fixed],[L]);
    close(pin(r.body,L),target);
    for(let i=0;i<14;i++)r.tick([hold(a,!opening),key('X')]);
    r.tick([key()]);
    for(let n=0;n<40;n++)r.tick([key()],16,[.3,1.7,1]);
    close(pin(r.body,L),target);
    r.tick([key('Y')]);
    close(pin(r.body,L),target);
    r.tick([key()]);
    r.tick([key('Y',r.input.view.point(L))]);
    assert.deepEqual(r.body.anchors,[]);
    assert.equal(r.input.wristOffsets,undefined);
  }
});

test('temporary wrist pins and persistent anchors release independently, including a system menu',()=>{
  for(const exit of ['open','cancel','disconnect','secondPin']){
    const r=rig(),[a,b]=r.points,pad=pinPad(),grip=p=>sample(p,true,right);
    r.tick([grip(a),pad()]);
    r.tick([grip(a),pad('',b,true)]);
    assert.equal(r.input.pinCandidate,R);
    assert.equal(r.input.pins.fixed.size,0);
    // The wrists have already breathed for one tick when the pair starts.
    const dc=[.01,.06,.04],dd=[.034,.08,0];
    const c=plus(pin(r.body,R),dc),next=plus(pin(r.body,L),dd);
    r.tick([pad('X',plus(b,dc),true),grip(a)]);
    assert.deepEqual([...r.input.pins.fixed],[R]);
    close(pin(r.body,R),c);
    const d=plus(a,dd);
    for(let i=0;i<5;i++)r.tick([pad('X',b,true),grip(d)]);
    close(pin(r.body,R),c);close(pin(r.body,L),next);
    assert.equal(r.input.pinCandidate,L);
    assert.deepEqual(Object.keys(r.input.wristOffsets).sort(),[L,R]);
    r.tick([pad(),grip(d)]);
    if(exit==='cancel')r.input.cancel(r.session,1161);
    if(exit==='disconnect')r.input.remove(right,r.session,1161);
    if(exit==='secondPin'){
      r.tick([pad('X'),grip(d)]);
      assert.deepEqual([...r.input.pins.fixed],[R,L]);
      r.tick([pad()]);
      r.tick([pad('Y',r.input.view.point(L))]);
      assert.equal(r.input.pins.released,1);
    }
    r.tick([pad()]);
    assert.deepEqual([...r.input.pins.fixed],[R]);
    close(pin(r.body,R),c);
    assert.equal(r.body.anchors.length,1);
    assert.deepEqual(Object.keys(r.input.wristOffsets),[R]);
    r.tick([pad('Y',r.input.view.point(R))]);
    assert.deepEqual(r.body.anchors,[]);
  }
});

test('a fresh second wrist wins X on its acquisition frame, also after rejoining a pair',()=>{
  for(const mode of ['second','reverse','simultaneous','rejoin']){
    const r=rig(),[a,b]=r.points,pad=pinPad(),grip=pinPad('right');
    const reverse=mode==='reverse',first=reverse?R:L,second=reverse?L:R;
    r.tick([grip('',a,!reverse&&mode!=='simultaneous'),pad('',b,reverse)]);
    if(mode==='rejoin'){
      r.tick([pad('',b,true),grip('',a,true)]);
      r.tick([grip('',a,true),pad('',b,false)]);
    }
    r.tick([pad('X',b,true),grip('',a,true)]);
    assert.deepEqual([...r.input.pins.fixed],[second],mode);
    assert.equal(r.input.pinCandidate,first);
    const saved=pin(r.body,second),next=pin(r.body,first),delta=[.035,.06,-.04];
    r.tick([grip('',plus(a,delta),true),pad('X',plus(b,delta),true)]);
    close(pin(r.body,second),saved);close(pin(r.body,first),plus(next,delta));
    assert.equal(r.input.pins.added,1);
  }
});

test('editing a fixed wrist while pulling the other preserves both 3D targets and offsets',()=>{
  for(const mode of ['pair','fixedFirst','freeFirst']){
    const r=rig({[L]:[.02,.04,.01],[R]:[-.05,.08,.02]});
    const [a,b]=r.points,pad=pinPad(),grip=pinPad('right');
    const pull=(p=a)=>grip('',p,true);
    if(mode==='pair')r.tick([pull(),pad()]);
    r.tick([pad('',b,true),...(mode==='pair'?[pull()]:[])]);
    r.tick([pad('X',b,true),...(mode==='pair'?[pull()]:[])]);
    r.tick([pad(),...(mode==='pair'?[pull()]:[])]);
    const saved=pin(r.body,R),offset=[...r.input.wristOffsets[R]];
    let p=mode==='pair'?a:r.input.view.point(L),q=r.input.view.point(R),before;
    if(mode==='fixedFirst')r.tick([pad('',q,true)]);
    if(mode==='freeFirst'){
      r.tick([pull(p),pad()]);
      p=plus(p,[-.08,.07,-.06]);
      r.tick([pull(p),pad()]);
      before=[...r.body.grip.target];
    }
    r.tick([pull(p),pad('',q,true)]);
    assert.equal(r.input.pair.contacts.size,2,mode);
    assert.equal(r.input.pinCandidate,L);
    close(pin(r.body,R),saved);
    if(before)close(pin(r.body,L),before);
    const start=pin(r.body,L),u=[.035,.04,-.06],v=[.06,.07,.03];
    r.tick([pad('',plus(q,v),true),pull(plus(p,u))]);
    close(pin(r.body,L),plus(start,u));close(pin(r.body,R),plus(saved,v));
    r.tick([pull(plus(p,u)),pad('X',plus(q,v),true)]);
    assert.deepEqual([...r.input.pins.fixed],[R,L]);
    assert.equal(r.input.pinCandidate,undefined);
    r.tick([pad(),grip()]);
    close(pin(r.body,L),plus(start,u));close(pin(r.body,R),plus(saved,v));
    close(r.input.wristOffsets[R],offset);
    assert.equal(r.input.pair,null);
  }
});

test('Y cancels only the selected edit, including a new grip on the same frame',()=>{
  for(const mode of ['fresh','single','pair','pairFresh']){
    const r=rig(),[a,b]=r.points,pad=pinPad(),grip=pinPad('right');
    const paired=mode.startsWith('pair'),hold=()=>grip('',a,paired);
    if(paired)r.tick([hold(),pad()]);
    r.tick([hold(),pad('',b,true)]);
    r.tick([hold(),pad('X',b,true)]);
    r.tick([hold(),pad()]);
    if(mode==='single'||mode==='pair')r.tick([hold(),pad('',r.input.view.point(R),true)]);
    const q=r.input.view.point(R),start=pin(r.body,L);
    const commands=r.tick([hold(),pad('Y',q,true)]);
    assert.deepEqual(commands.filter(c=>c[0]==='unpin'),[['unpin',R]]);
    assert.equal(r.input.pins.fixed.size,0);
    assert.equal(r.input.holds(R),false);
    for(let i=1;i<=5;i++){
      const delta=[.01*i,.012*i,.01*i];
      const cmd=r.tick([grip('',plus(a,delta),paired),pad('',plus(q,delta),true)]);
      assert.ok(!cmd.some(([op,part])=>op==='pin'&&part===R));
      assert.equal(pin(r.body,R),undefined);
      if(paired)close(pin(r.body,L),plus(start,delta));
    }
  }
});

test('releasing, losing or cancelling paired re-grabs retains both adjusted locks',()=>{
  for(const mode of ['open','missing','cancel','remove','gap','Y']){
    const r=rig(),[a,b]=r.points,pad=pinPad(),grip=pinPad('right');
    r.tick([grip('',a,true),pad('',b,true)]);
    r.tick([grip('',a,true),pad('X',b,true)]);
    r.tick([grip('',a,true),pad()]);
    r.tick([grip('',a,true),pad('X')]);
    r.tick([grip(),pad()]);
    const p=r.input.view.point(L),q=r.input.view.point(R);
    const u=[.035,.06,-.04],v=[-.045,.03,.05],x=plus(pin(r.body,L),u),y=plus(pin(r.body,R),v);
    const key=grip('',p,true);
    r.tick([key,pad('',q,true)]);
    assert.equal(r.input.pinCandidate,undefined);
    r.tick([pad('X',plus(q,v),true),grip('',plus(p,u),true)]);
    close(pin(r.body,L),x);close(pin(r.body,R),y);
    assert.equal(r.input.pins.added,2);
    if(mode==='cancel')r.input.cancel(r.session,1113);
    if(mode==='remove')r.input.remove(key.key,r.session,1113);
    if(mode==='Y'){
      const t=r.input.view.point(L),hold=()=>pad('',plus(q,v),true);
      r.tick([grip('',t,true),hold()]);
      assert.equal(r.input.pins.hover,L);
      r.tick([grip('',r.input.view.point(L),true),pad('Y',plus(q,v),true)]);
      assert.deepEqual([...r.input.pins.fixed],[R]);
      assert.equal(pin(r.body,L),undefined);
      const d=[.03,.06,.01];
      r.tick([grip('',t,true),pad('',plus(plus(q,v),d),true)]);
      close(pin(r.body,R),plus(y,d));assert.equal(pin(r.body,L),undefined);
      continue;
    }
    if(mode==='gap')r.tick([key,pad('',q,true)],320);
    else r.tick(mode==='missing'?[]:[grip(),pad()]);
    assert.equal(r.input.pair,null);
    assert.deepEqual([...r.input.pins.fixed],[R,L]);
    close(pin(r.body,L),x);close(pin(r.body,R),y);
  }
});

test('an externally removed lock cannot be recreated by an ongoing edit',()=>{
  for(const paired of [true,false]){
    const r=rig(),[a,b]=r.points,pad=pinPad(),grip=pinPad('right');
    const hold=()=>grip('',a,paired);
    if(paired)r.tick([hold(),pad()]);
    r.tick([hold(),pad('',b,true)]);
    r.tick([hold(),pad('X',b,true)]);
    r.tick([hold(),pad()]);
    const q=r.input.view.point(R);
    r.tick([hold(),pad('',q,true)]);
    assert.ok(r.input.holds(R));
    r.body.queue('unpin',R);
    r.tick([hold(),pad('',q,true)]);
    for(let i=1;i<=4;i++){
      r.tick([hold(),pad('',plus(q,[i*.02,i*.01,i*.03]),true)]);
      assert.equal(r.input.pins.fixed.size,0);
      assert.equal(pin(r.body,R),undefined);
      assert.equal(r.input.holds(R),false);
      assert.equal(r.input.holds(L),paired);
    }
  }
});

test('a missing temporary anchor cannot be moved or promoted by a held grip',()=>{
  const r=rig(),[a,b]=r.points,pad=pinPad(),grip=pinPad('right');
  const hold=()=>grip('',a,true);
  r.tick([hold(),pad('',b,true)]);
  r.body.queue('unpin',R);
  r.tick([hold(),pad('',b,true)]);
  for(let i=1;i<=3;i++){
    r.tick([hold(),pad('X',plus(b,[i*.03,.03,.01]),true)]);
    assert.equal(r.input.pins.fixed.size,0);
    assert.deepEqual(r.body.anchors.map(t=>t.part),[L]);
    assert.equal(r.input.pinCandidate,L);
  }
  r.tick([hold(),pad()]);
  r.tick([hold(),pad('',r.input.view.point(R),true)]);
  assert.equal(r.input.pinCandidate,R);
});

test('nearby rings retain the highlight on ties, without changing the 12 cm cutoff',()=>{
  for(const controller of [true,false]){
    const pins=new RoomPins(),key=pinPad();
    pins.keep(R);pins.keep(L);
    const frame={anchors:[{part:R},{part:L}]},view={point:part=>[part===L?0:.018,1,0]};
    let now=1000;
    const hover=x=>{
      const p=[x,1,0],s=controller?key('',p):sample(p,false,left);
      pins.sample(now+=16,[s],frame,view);
      return pins.hover;
    };
    assert.equal(hover(0),L);
    assert.equal(hover(.009),L);
    assert.equal(hover(.0090002),L);
    assert.equal(hover(.0091),R);
    assert.equal(hover(.009),R);
    assert.equal(hover(-.1199999),L);
    assert.equal(hover(-.12),null);
    assert.equal(hover(-.1200001),null);
  }
});

for(const control of ['trigger','squeeze'])
test(control+' can pin a held arm, shoulder, hip or knee without a brush or automatic dwell',()=>{
  for(const zone of ['shoulder','upperArm','forearm','back','waist','thigh','shin']){
    const arm=['shoulder','upperArm','forearm'].includes(zone);
    const {r,pad,part,t}=arm?sleeve(zone):surfaceRig(zone);
    const joint=part??t.part,key=pinPad();
    const reach=held=>{
      const side=held&&control==='squeeze';
      const s=arm?pad(side):pad(.011,side ? .66 : 0);
      if(held&&!side){s.pressed=true;s.trigger=1;}
      return s;
    };
    r.tick([reach(false),key()]);
    r.tick([reach(false),key('X')]);
    assert.equal(r.input.pins.fixed.size,0);
    r.tick([reach(true),key()]);
    assert.equal(r.input.pinCandidate,joint,zone);
    for(let n=0;n<4;n++)r.tick([reach(true),key()]);
    const target=[...r.body.pose[joint]];
    r.tick([reach(true),key('X')]);
    r.tick([key()]);
    close(pin(r.body,joint),target);
    assert.equal(r.input.pins.fixed.size,1,zone);
    assert.equal(r.body.grip,null);
    for(let i=0;i<45;i++)r.tick([key()]);
    close(pin(r.body,joint),target);
    r.tick([key('Y',r.input.view.point(joint))]);
    assert.deepEqual(r.body.anchors,[]);
  }
});

test('unpin consumes a trigger on first contact without starting another pointer',()=>{
  for(const zone of ['shoulder','upperArm','forearm','waist','back','thigh','shin']){
    const arm=['shoulder','upperArm','forearm'].includes(zone);
    const {r,pad,t,part}=arm?sleeve(zone):surfaceRig(zone);
    const joint=part??t.part,key=pinPad();
    const touch=held=>arm?pad(held):pad(.011,held?.66:0);
    r.tick([touch(false),key()]);
    r.tick([touch(true),key()]);
    r.tick([touch(true),key('X')]);
    r.tick([key()]);
    assert.ok(pin(r.body,joint),zone);
    const away={...touch(false),point:[-.7,1.1,.7],tips:[[-.7,1.1,.6]]};
    r.tick([away,key()]);
    const trigger={...touch(false),pressed:true,trigger:.9};
    r.tick([trigger,key('Y',r.input.view.point(joint))]);
    assert.equal(r.input.pins.released,1);
    assert.equal(r.input.pins.fixed.size,0);
    // The selecting hand can still brush the sleeve or leg.
    assert.notEqual(r.input.owner?.key,trigger.key);
    assert.ok(!r.input.owner||r.input.owner.touch);
    for(let n=0;n<8;n++){
      r.tick([{...trigger},key()]);
      assert.equal(r.body.grip,null);
      assert.deepEqual(r.body.anchors,[]);
    }
  }
});

test('an anchored elbow and wrist retain separate avatar offsets in either order',()=>{
  for(const side of ['left','right'])for(const elbowFirst of [true,false])for(const releaseElbow of [true,false]){
    const wrist=side+'Hand',elbow=side+'Elbow',key=pinPad();
    const offsets={[wrist]:[.04,.075,-.02],[elbow]:[.036,.06,.015]};
    const {r,pad}=sleeve('forearm',side,offsets);
    for(const joint of elbowFirst?[elbow,wrist]:[wrist,elbow]){
      const p=r.input.view.point(wrist);
      const take=pressed=>joint===wrist?sample(p,pressed,right):pad(pressed);
      r.tick([take(false),key()]);
      r.tick([take(true),key()]);
      assert.equal(r.input.pinCandidate,joint);
      r.tick([take(true),key('X')]);
      r.tick([key()]);
      close(r.input.wristOffsets[joint],offsets[joint]);
    }
    for(const joint of [wrist,elbow])close(r.input.wristOffsets[joint],offsets[joint]);
    const kept=releaseElbow?wrist:elbow;
    const target=pin(r.body,kept);
    r.tick([key('Y',r.input.view.point(releaseElbow?elbow:wrist))]);
    r.tick([key()]);
    assert.deepEqual(Object.keys(r.input.wristOffsets),[kept]);
    close(r.input.wristOffsets[kept],offsets[kept]);
    close(pin(r.body,kept),target);
    r.tick([key('Y',r.input.view.point(kept))]);
    assert.equal(r.input.wristOffsets,undefined);
  }
});

test('a pinned leg and a wrist held later remain independently editable and releasable',()=>{
  for(const legFirst of [true,false]){
    const {r,pad,t}=surfaceRig('thigh');
    const key=pinPad();
    const locked=new Map();
    const sequence=legFirst?[t.part,L]:[L,t.part];
    for(const part of sequence){
      const hand=r.input.view.point(L);
      const take=pressed=>part===L?sample(hand,pressed,right):pad(.011,pressed ? .7 : 0);
      r.tick([take(false),key()]);
      r.tick([take(true),key()]);
      assert.equal(r.input.pinCandidate,part);
      r.tick([take(true),key('X')]);
      r.tick([take(false),key()]);
      r.tick([key()]);
      assert.ok(pin(r.body,part));
      locked.set(part,[...pin(r.body,part)]);
    }
    for(let i=0;i<25;i++)r.tick([key()]);
    for(const [part,target] of locked)close(pin(r.body,part),target);
    const wrist=r.input.view.point(L);
    r.tick([sample(wrist,true,right),key()]);
    assert.equal(r.input.pinCandidate,undefined);
    const step=[.04,.02,-.025];
    const moved=plus(wrist,step);
    r.tick([sample(moved,true,right),key()]);
    r.tick([sample(moved,false,right),key()]);
    close(pin(r.body,L),plus(locked.get(L),step));
    close(pin(r.body,t.part),locked.get(t.part));
    r.tick([key('Y',r.input.view.point(sequence[0]))]);
    assert.deepEqual([...r.input.pins.fixed],[sequence[1]]);
    assert.equal(r.body.anchors[0].part,sequence[1]);
    r.tick([key()]);
    r.tick([key('Y',r.input.view.point(sequence[1]))]);
    assert.deepEqual(r.body.anchors,[]);
  }
});

test('left X and Y must be fresh, separate, tracked presses on the same device',()=>{
  const r=rig(),a=r.points[0],hold=()=>sample(a,true,right);
  const key=pinPad(),other=pinPad(),wrong=pinPad('right');
  r.tick([key('X'),hold()]);
  r.tick([key('X'),hold()]);r.tick([key(),hold()]);
  r.tick([key('XY'),hold()]);r.tick([key('X'),hold()]);
  r.tick([wrong(),hold()]);r.tick([wrong('X'),hold()]);
  r.tick([key(),hold()]);r.tick([other('X'),hold()]);
  r.tick([key(),hold()]);r.tick([hold()]);r.tick([key('X'),hold()]);
  assert.equal(r.input.pins.fixed.size,0);
  assert.equal(r.body.grip.part,L);
  r.tick([key(),hold()]);r.tick([key('X'),hold()]);
  assert.equal(r.input.pins.fixed.size,1);
  r.input.cancel(r.session,1300);
  r.tick([key('Y',r.input.view.point(L))]);
  assert.equal(r.body.anchors.length,1);
  r.tick([key()]);r.tick([key('Y',r.input.view.point(L))]);
  assert.equal(r.body.anchors.length,0);
});

test('a controller without face buttons can confirm and remove a pin through the contextual tool',()=>{
  const centre=[.79,1.1,0],tool={action:'pin',center:centre,radius:.09};
  const r=rig({},()=>[tool]),a=r.points[0];
  const press=()=>sample(centre,true,left),hold=()=>sample(a,true,right);
  r.tick([hold()]);
  r.tick([hold(),press()]);
  assert.deepEqual([...r.input.pins.fixed],[L]);
  r.tick([sample(centre,false,left),sample(r.input.view.point(L),false,right)]);
  tool.action='unpin';
  r.tick([sample(r.input.view.point(L),false,right),press()]);
  assert.deepEqual(r.body.anchors,[]);
});

function sleeve(zone='forearm',side='right',offsets={}){
  const r=rig(offsets);
  const part=side+(zone==='shoulder'?'Shoulder':'Elbow');
  const center=r.input.view.point(part);
  const end=zone==='shoulder'?null:r.input.view.point(side+(zone==='upperArm'?'Shoulder':'Hand'));
  const p=end?center.map((v,i)=>v*.71+end[i]*.29):center;
  const target={zone,part,center,end,radius:zone==='shoulder'?.09:zone==='upperArm'?.057:.049,nearOnly:!!end};
  r.targets.push(target);
  const point=plus(p,[0,0,.145]),tip=plus(p,[0,0,.035]);
  const pad=(gripping=false,delta=[0,0,0],tipAt=tip,genericPress=false)=>({
    ...sample(plus(point,delta),gripping||genericPress,right),controller:true,gripping,tips:tipAt?[tipAt]:[]
  });
  return {r,part,p,point,pad,target};
}

function twoArms(){
  const {r,pad}=sleeve('upperArm','left');
  r.input.continuous=true;
  const other=sleeve('upperArm','right');
  r.targets.push(other.target);
  return {r,a:(v=true,d=[0,0,0])=>({...pad(false,d),pressed:v,trigger:v?1:0}),
    b:(v=true,d=[0,0,0])=>({...other.pad(v,d),key:left})};
}

test('XR controller grips promote two sleeves independently, even on one frame or in reverse order',()=>{
  for(const simultaneous of [false,true])for(const reverse of [false,true]){
    const {r,a,b}=twoArms();
    const tick=(u,v)=>r.tick(reverse?[v,u]:[u,v]);
    tick(a(false),b(false));
    if(!simultaneous)tick(a(),b(false));
    tick(a(),b());
    assert.equal(r.input.pair?.contacts.size,2);
    const parts=()=>r.body.anchors.map(c=>c.part).sort();
    assert.deepEqual(parts(),['leftElbow','rightElbow']);
    const start=r.body.anchors.map(c=>[c.part,c.target]);
    tick(a(true,[.034,.02,-.01]),b(true,[-.02,.048,.03]));
    for(const [part,base] of start){
      close(r.body.anchors.find(c=>c.part===part).target,
        plus(base,part==='leftElbow'?[.034,.02,-.01]:[-.02,.048,.03]));
    }
    tick(a(false),b());
    assert.deepEqual(parts(),['rightElbow']);
    tick(a(false),b(false));
    assert.deepEqual(parts(),[]);
    assert.equal(r.input.pins.fixed.size,0);
  }
});

test('dropping one tracked source leaves the other grip intact and return needs a fresh close',()=>{
  const {r,a,b}=twoArms();
  r.tick([a(),b()]);
  r.tick([a()]);
  assert.deepEqual(r.body.anchors.map(c=>c.part),['leftElbow']);
  r.tick([a(),b()]);
  assert.equal(r.body.anchors.length,1);
  r.input.cancel(r.session,1110);r.tick([]);
  assert.equal(r.body.anchors.length,0);
});

test('a squeeze takes the touched shoulder or sleeve, follows 3D motion and releases without a wrist lock',()=>{
  for(const side of ['left','right'])for(const zone of ['shoulder','upperArm','forearm']){
    const {r,part,pad}=sleeve(zone,side);
    const ready=r.tick([pad()]);
    assert.equal(contacts(r)[0]?.zone,zone);
    assert.equal(r.body.grip,null);
    assert.ok(ready.every(c=>c[0]!=='grab'));
    const press=r.tick([pad(true)]);
    assert.deepEqual(press.filter(c=>c[0]==='grab'),[['grab',part]]);
    assert.equal(r.body.grip?.part,part);
    assert.equal(r.input.owner.hit.directGrip,true);
    assert.equal(r.session.interaction.press.touchOnly,false);
    assert.deepEqual(contacts(r),[]);
    const base=r.session.interaction.press.origin;
    for(let n=0;n<46;n++)r.tick([pad(true,[0,0,0],null)]);
    assert.equal(r.session.interaction.press.locked,false);
    assert.equal(r.body.grip?.part,part);
    const delta=[.057,.038,.049];
    r.tick([pad(true,delta,null)]);
    close(r.body.grip.target,plus(base,delta));
    const up=r.tick([pad(false,delta,null,true)]);
    assert.equal(r.input.owner,null);
    assert.equal(r.body.grip,null);
    assert.ok(up.some(([op])=>op==='release'));
  }
});

test('a recent real sleeve contact survives finger curl, never tracking loss, stale data or a distant ray',()=>{
  for(const mode of ['close','late','jump','lost','suspend','moved','ray']){
    const {r,part,pad,p,target}=sleeve();
    if(mode!=='ray')r.tick([pad()]);
    if(mode==='lost')r.tick([]);
    if(mode==='suspend')r.input.cancel(r.session,1016);
    if(mode==='moved')r.body.pose[part]=plus(r.body.pose[part],[.21,0,0]);
    const pressed=pad(true,[0,0,mode==='jump'?.10:0],null);
    if(mode==='ray')pressed.ray={origin:plus(p,[0,0,.9]),direction:[0,0,-1]};
    r.tick([pressed],mode==='late'?155:16);
    assert.equal(r.body.grip?.part,mode==='close'?target.part:undefined,mode);
  }
});

test('the forearm wins over a grazing little finger, the cuff remains a wrist grip',()=>{
  for(const cuff of [false,true]){
    const {r,part,pad,p}=sleeve();
    const wrist=r.input.view.point('rightHand');
    const tip=cuff?plus(wrist,[0,.046,0]):plus(p,[0,0,.023]);
    const finger=plus(wrist,[0,0,.093]);
    const input=pressed=>({...pad(pressed),tips:[tip,finger]});
    r.tick([input(false)]);
    assert.equal(contacts(r)[0]?.zone,'forearm');
    r.tick([input(true)]);
    assert.equal(r.body.grip?.part,cuff?'rightHand':part);
  }
});

test('resting, a generic pressed bit, a missing pinch, an old squeeze and pointing alone never drag a sleeve',()=>{
  for(const mode of ['touch','generic','pinch','old','early','ray']){
    const {r,part,pad,point}=sleeve('upperArm');
    if(mode==='old'||mode==='early'){
      r.tick([pad(true,[0,0,.14],null)]);
      if(mode==='old')for(let i=0;i<6;i++)r.tick([pad(true,[0,0,.14],null)],50);
    }
    for(let i=0;i<48;i++){
      const s=pad(mode==='early'||mode==='old',[0,0,0],undefined,mode==='generic'||mode==='pinch');
      if(mode==='pinch')s.controller=false;
      if(mode==='ray'){
        s.tips=[];s.gripping=s.pressed=true;
        s.ray={origin:plus(point,[0,0,.7]),direction:[0,0,-1]};
      }
      r.tick([s]);
      assert.equal(r.body.grip?.part,mode==='early'?part:undefined,mode);
      if(mode!=='early'&&mode!=='ray')assert.equal(contacts(r)[0]?.zone,'upperArm',mode);
    }
  }
});

test('arm grip is cancelled on focus loss, disconnect or a tracking jump and held buttons stay blocked',()=>{
  for(const mode of ['focus','disconnect','jump','gap']){
    const {r,part,pad}=sleeve('shoulder');
    r.tick([pad(false)]);r.tick([pad(true)]);
    assert.equal(r.body.grip?.part,part);
    if(mode==='focus')r.input.cancel(r.session,1042);
    if(mode==='disconnect')r.input.remove(right,r.session,1042);
    r.tick([pad(true,mode==='jump'?[.5,0,0]:[0,0,0])],mode==='gap'?285:16);
    r.tick([pad(true)]);
    assert.equal(r.body.grip,null,mode);
    r.tick([pad(false)]);r.tick([pad(true)]);
    assert.equal(r.body.grip?.part,part,mode);
  }
});

test('a shoulder cannot steal a held wrist and a held arm cannot promote to a second wrist',()=>{
  for(const wristFirst of [true,false]){
    const {r,part,pad}=sleeve('shoulder');
    const wrist=sample(r.points[0],true,left);
    r.tick([wristFirst?wrist:pad(true)]);
    r.tick([wrist,pad(true)]);
    assert.equal(r.body.grip?.part,wristFirst?'leftHand':part);
    assert.equal(r.input.pair?.contacts.size,undefined);
    r.tick([]);
    assert.equal(r.body.grip,null);
  }
});

test('a projected head touch yields to a new physical wrist press on either hand',()=>{
  for(const mode of ['continuous','lost','early']){
    const r=rig(),origin=plus(r.points[2],[0,0,.7]);
    const ray=()=>({...sample(origin,true,left),controller:true,ray:{origin,direction:[0,0,-1]}});
    const wrist=at=>({...sample(at,true,right),controller:true,gripping:true});
    const commands=r.tick([ray()]);
    assert.deepEqual(commands.find(c=>c[0]==='touch'),['touch','head',{projected:true}]);
    if(mode==='early')r.tick([ray(),wrist(plus(r.points[1],[0,0,.128]))]);
    r.tick([...(mode==='lost'?[]:[ray()]),wrist(r.points[1])]);
    assert.equal(r.body.grip?.part,R,mode);
    assert.equal(r.input.owner.key,right);
    r.tick([ray(),wrist(r.points[1])]);
    assert.equal(r.body.grip?.part,R);
    assert.equal(r.body.anchors.length,0);
  }
});

for(const control of ['trigger','squeeze'])
test('analogue '+control+' cannot renew its early catch through tracking loss, reset or a replacement',()=>{
  for(const mode of ['gap','cancel','removed','replacement']){
    const {r,pad}=surfaceRig('thigh');
    const raised={...sample([.02,1.8,.5],false,right),controller:true,[control]:.65,tips:[]};
    for(let n=0;n<22;n++)r.tick([{...raised}]);
    if(mode==='gap')r.tick([]);
    if(mode==='removed')r.input.remove(right,r.session,1356);
    if(mode==='cancel')r.input.cancel(r.session,1356);
    const key=mode==='removed'||mode==='replacement'?{handedness:'right'}:right;
    const reach=value=>({...pad(.011,0,key),[control]:value});
    for(const value of [.65,.37,.92]){
      r.tick([reach(value)]);
      assert.ok(!r.input.owner&&!r.body.grip,mode);
    }
    r.tick([reach(.16)]);
    r.tick([reach(.65)]);
    assert.equal(r.input.owner?.hit.zone,'thigh',mode);
    assert.equal(r.body.grip.part,'leftKnee');
  }
});

test('a real pinch beats a remote room button, while a fingertip on the button still selects it',()=>{
  for(const near of [false,true]){
    const {r,t}=surfaceRig('thigh');
    const point=t.center.map((a,i)=>(a+t.end[i])*.5+(i===2?t.radius-.01:0));
    const center=near?point:plus(point,[0,0,-.9]);
    const button={center,radius:.079,action:'wave'};
    const targets=[button,...r.targets,...bodyTargets(r.input.view)];
    const s=trackedPinch(point);
    s.ray={origin:point,direction:[0,0,-1]};
    const actions=[];
    r.input.step(1016,[s],targets,r.session,a=>actions.push(a),r.body);
    if(near){
      assert.deepEqual(actions,['wave']);
      assert.ok(!r.input.owner);
    }else{
      assert.deepEqual(actions,[]);
      assert.equal(r.input.owner?.hit.part,t.part);
      assert.equal(r.input.owner.hit.pinch,true);
    }
  }
});

function trackedPinch(center,gap=.016){
  const index=plus(center,[-gap*.5,0,0]),thumb=plus(center,[gap*.5,0,0]);
  return {...sample(center,gap<.038,right),tips:[index,null,null,null,thumb],tracked:true,
    skeleton:{wrist:{point:plus(center,[.012,-.042,.099])},
      'index-finger-tip':{point:index},'thumb-tip':{point:thumb}}};
}

test('a genuine near pinch takes a sleeve or knee, follows the midpoint and releases smoothly',()=>{
  for(const zone of ['shoulder','forearm','upperArm','thigh','shin','waist','back']){
    const region=['shoulder','forearm','upperArm'].includes(zone)?sleeve(zone):surfaceRig(zone);
    const {r}=region;
    const t=region.t??region.target;
    const center=region.p?plus(region.p,[0,0,.032]):
      t.center.map((x,i)=>(x+t.end[i])*.5+(t.facing??[0,0,1])[i]*(t.radius-.01));
    r.tick([trackedPinch(center,.061)]);
    const commands=r.tick([trackedPinch(center)]);
    assert.deepEqual(commands.filter(c=>c[0]==='grab'),[['grab',t.part]],zone);
    assert.ok(r.input.owner.hit.pinch);
    const start=r.session.interaction.press.origin;
    const delta=[.042,.033,-.064],p=plus(center,delta);
    r.tick([trackedPinch(p,.030)]);
    close(r.body.grip.target,plus(start,delta));
    for(let j=0;j<44;j++)r.tick([trackedPinch(p)]);
    assert.ok(!r.body.grip.rigid);
    const up=r.tick([trackedPinch(p,.054)]);
    assert.ok(up.some(c=>c[0]==='release'));
    assert.equal(r.body.grip,null);
  }
});

test('a palm, an old pinch or an estimated or missing fingertip cannot pinch a sleeve',()=>{
  for(const reason of ['other finger','untracked','estimated','missing','wide','early']){
    const {r,p}=sleeve('upperArm');
    const near=plus(p,[0,0,.039]);
    const far=plus(p,[0,0,.23]);
    const s=trackedPinch(reason==='other finger'?far:near);
    if(reason==='other finger')s.tips[2]=near;
    if(reason==='untracked')s.tracked=false;
    if(reason==='estimated')s.skeleton['index-finger-tip'].estimated=true;
    if(reason==='missing')delete s.skeleton['thumb-tip'];
    if(reason==='wide')s.skeleton['thumb-tip'].point=far;
    if(reason==='early')r.tick([trackedPinch(far)]);
    r.tick([s]);
    assert.ok(!r.body.grip,reason);
    assert.ok(!r.input.owner?.hit.directGrip);
  }
});

test('only the hand that touched a sleeve can pinch it, with a fresh release required after suspension',()=>{
  const {p,r}=sleeve('upperArm');
  const center=plus(p,[0,0,.033]);
  r.tick([trackedPinch(center)]);
  assert.equal(r.body.grip.part,'rightElbow');
  r.input.cancel(r.session,1075);
  r.tick([trackedPinch(center)],72);
  assert.ok(!r.input.owner&&!r.body.grip);
  r.tick([trackedPinch(center,.08)]);
  r.tick([trackedPinch(center)]);
  assert.equal(r.body.grip.part,'rightElbow');
});

test('a thumb brushing the front while the index reaches for an arm cannot load a push',()=>{
  const r=rig({},true);
  const t=frontTargets(r.input.view).find(t=>t.zone==='chest');
  for(let n=0;n<17;n++){
    const p=plus(t.center,[-.091,0,.115-.005*n]);
    const s=trackedPinch(p,.12);
    s.tips[1]=plus(p,[.061,0,0]);
    r.tick([s]);
    assert.ok(contacts(r).length);
    assert.equal(r.input.push,undefined);
  }
  assert.equal(r.body.steps,0);
});

test('one swept tap cannot drag, push or survive a pause, tracking gap or source change',()=>{
  for(const mode of ['tap','jump','cancel','remove','lost','squeeze','change']){
    const {r,part}=sleeve('shoulder');
    const mid=r.input.view.point(part);
    const at=x=>finger(right,plus(mid,[x,.088,.108]),plus(mid,[x,.088,0]));
    r.tick([at(-.063)]);
    if(mode==='cancel')r.input.cancel(r.session,1017);
    if(mode==='remove')r.input.remove(right,r.session,1017);
    if(mode==='lost')r.tick([]);
    const next=at(.063);
    if(mode==='squeeze')next.squeeze=.65;
    if(mode==='change')next.key=left;
    r.tick([next],mode==='jump'?117:36);
    if(mode==='tap'){
      assert.equal(contacts(r)[0]?.zone,'shoulder');
      assert.equal(r.input.contacts.get(right).swept,true);
    }else assert.deepEqual(contacts(r),[],mode);
    assert.ok(!r.input.owner&&!r.body.grip&&!r.input.push);
    r.tick([{...at(.064),gripping:true,pressed:true}]);
    assert.deepEqual(contacts(r),[]);
    assert.ok(!r.body.grip&&!r.input.push);
  }
});

function cheekRig(){
  const r=rig();
  const target=r.targets.find(t=>t.part==='head');
  const data=({origin:p},margin)=>{
    const depth=.105-p[2];
    if(depth<-margin)return null;
    const side=Math.sign(p[0]);
    return {point:[p[0],p[1],.105],normal:[0,0,1],depth,...(side?{zone:'cheek',side}:{})};
  };
  target.touchSurface={center:target.center,radius:.16,contact:data};
  const tip=(key,x,z=.096)=>finger(key,[x,target.center[1],z+.098],[x,target.center[1],z]);
  return {r,tip};
}

test('the contact packet retains each cheek side and resets the stroke when crossing the face',()=>{
  const {r,tip}=cheekRig();
  r.tick([tip(right,-.05),tip(left,.05)]);
  const pair=contacts(r);
  assert.deepEqual(pair.map(t=>[t.hand,t.zone,t.side]),[['left','cheek',1],['right','cheek',-1]]);
  assert.equal(r.session.interaction.press,null);
  for(const c of pair)assert.deepEqual(Object.keys(c).sort(),
    ['depth','hand','normal','part','point','side','since','source','velocity','zone']);
  r.tick([tip(left,.054),tip(right,.031)]);
  const next=contacts(r);
  assert.equal(next[0].since,pair[0].since);
  assert.ok(next[1].since>pair[1].since);
  assert.equal(next[1].side,1);
  assert.deepEqual(next[1].velocity,[0,0,0]);
  assert.equal(r.input.owner,undefined);
  r.tick([tip(left,-.04,.116)]);
  assert.deepEqual(contacts(r),[],'the release margin cannot begin a new cheek');
  assert.equal(r.body.grip,null);
});

test('wrist lift and handoff remain available while the other hand strokes a cheek',()=>{
  const {r,tip}=cheekRig();
  for(let n=0;n<47;n++){
    const commands=r.tick([sample(r.points[0],true,right),tip(left,.035+.011*Math.sin(.12*n))]);
    assert.ok(commands.every(c=>!['touch','pin','offer'].includes(c[0])));
    assert.equal(r.input.owner.hit.part,L);
    assert.equal(contacts(r)[0].side,1);
    assert.equal(r.input.push,undefined);
  }
  assert.ok(r.body.grip.rigid);
  const last=contacts(r)[0].since;
  r.tick([tip(left,.039)]);
  assert.equal(contacts(r)[0].since,last);
  assert.equal(r.body.grip,null);
});

for(const control of ['trigger','squeeze'])
test('collar, chest and belly react to either hand, never acquire a grip via '+control,()=>{
  for(const zone of ['chest','collar','belly']){
    const r=rig({},true);
    const target=frontTargets(r.input.view).find(t=>t.zone===zone);
    const mid=target.center.map((x,i)=>(x+target.end[i])*.5+target.facing[i]*target.radius);
    const reach=(key,x,pressed=false)=>{
      const tip=plus(mid,[x,0,-.008]);
      return {...finger(key,plus(tip,[0,0,.105]),tip),pressed,gripping:pressed&&control==='squeeze',[control]:+pressed};
    };
    for(let n=0;n<48;n++){
      const commands=r.tick([reach(right,.016+.02*Math.sin(n*.11),n>12),reach(left,-.036)]);
      assert.deepEqual(contacts(r).map(t=>t.zone),[zone,zone]);
      assert.equal(r.input.push,undefined);
      assert.ok(!r.input.owner&&!r.session.interaction.press&&!r.body.grip);
      assert.ok(!commands.some(c=>['grab','touch','pin','offer'].includes(c[0])));
    }
    assert.equal(r.body.steps,0);
  }
});

test('a malformed passive target cannot start a pressure stroke on either path',()=>{
  const p=[0,1.3,.086],target={center:[-.05,1.3,0],end:[.05,1.3,0],radius:.1,passive:true};
  const sample={controller:true,point:p,tips:[p],back:[0,0,1]};
  const data={part:'chest',zone:'chest',source:'index',normal:[0,0,1],depth:.02,point:p};
  for(const facing of [null,undefined,[0,0,Infinity]])
    assert.equal(handPressure(sample,{data,target:{...target,facing}},undefined,12,true),undefined);
});

test('measured palms can push past a leading thumb without replacing the touch or counting travel twice',()=>{
  const target={part:'chest',zone:'chest',center:[-.052,1.30,.05],end:[.052,1.30,.05],
    radius:.101,facing:[0,0,1],nearOnly:true,surfaceOnly:true,passive:true};
  const keys=[{handedness:'left'},{handedness:'right'}];
  for(const measured of ['absent','duplicate','broken','invalid','valid']){
    const r=rig({},()=>[target]);
    r.input.continuous=true;
    function step(mm){
      const hands=keys.map((key,i)=>{
        const d=i?1:-1,z=.166-mm*.001,p=x=>[x*d,1.30,z];
        return {key,controller:true,point:p(.09),back:[0,0,1],
          palm:{a:p(.068),b:p(.112),radius:.022},
          tips:[[.06*d,1.42,z],null,null,null,[.035*d,1.30,z-.055]],
          contacts:measured==='absent'?undefined:[2,3].map(link=>({
            link:measured==='duplicate'?2:link,face:'palm',site:'chest',depth:.004+mm*.001,
            normal:measured==='broken'?null:[0,0,1],point:p(.08),
            velocity:[0,0,measured==='invalid'?-Infinity:-.7]}))};
      });
      r.tick(hands,14);
      assert.equal(r.body.grip,null);
      return r.input.push;
    }
    for(const mm of [0,10,20,30,40])assert.equal(step(mm),undefined);
    const push=step(50);
    assert.deepEqual(r.input.view.touches.map(t=>t.source),['thumb','thumb']);
    if(measured!=='valid'){assert.equal(push,undefined);continue;}
    assert.ok(push?.[2]<0&&Math.hypot(...push)<=9.4+1e-9);
    assert.ok(step(70)?.[2]<0);
    assert.deepEqual(r.input.view.touches.map(t=>t.source),['palm','palm']);
    assert.equal(step(70),undefined);
    assert.equal(step(55),undefined);
    assert.equal(step(70),undefined);
  }
});

test('an unknown reach bound keeps the squeeze protected without another iterator pass',()=>{
  const target={part:'hips',zone:'waist',surfaceOnly:true,radius:.06,end:[0,1.3,0]};
  const wall={...target,center:[0,1.2,0],normal:[0,0,1]};
  for(const targets of [[target],[wall],new Set(),[][Symbol.iterator]()]){
    const input=new SpatialInput({}),session={interaction:{},handle(){}};
    input.continuous=true;
    const peer={key:left,controller:true,ready:true,point:[-1,1.3,.8],trigger:1,pressed:true};
    input.step(1000,[peer],targets,session,()=>{},{pose:{}});
    assert.equal(input.push,undefined);
    assert.equal(input.owner??null,null);
  }
});

test('an empty off-hand squeeze leaves a measured palm live until a real surface grip wins',()=>{
  const chest={part:'chest',zone:'chest',center:[-.052,1.30,.05],end:[.052,1.30,.05],
    radius:.101,facing:[0,0,1],nearOnly:true,surfaceOnly:true,passive:true};
  const waist={part:'hips',zone:'waist',center:[-.41,1.30,.28],end:[-.41,1.43,.28],
    radius:.06,nearOnly:true,surfaceOnly:true};
  for(const reversed of [false,true])for(const button of ['trigger','squeeze'])for(const mode of ['contact','approach','empty']){
    const r=rig({},()=>[chest,waist]);
    r.input.continuous=true;
    for(const mm of [0,10,20,30,40,50]){
      const z=.166-mm*.001,p=x=>[x,1.30,z],on=mm===50;
      const hand={key:right,controller:true,ready:true,point:p(.09),back:[0,0,1],
        palm:{a:p(.068),b:p(.112),radius:.022},
        tips:[[.06,1.42,z],null,null,null,[.035,1.30,z-.055]],
        contacts:[2,3].map(link=>({link,face:'palm',site:'chest',depth:.004+mm*.001,
          normal:[0,0,1],point:p(.08),velocity:[0,0,-.7]}))};
      const at=mode==='approach'?[-.41,1.35,.58]:on&&mode==='contact'?[-.41,1.35,.31]:[-1.21,1.32,.85];
      const other={key:left,controller:true,ready:true,point:at,tips:[at],pressed:on,
        [button]:on?1:(mm>=20 ? .32 : 0)};
      r.tick(reversed?[other,hand]:[hand,other],14);
      if(!on||mode!=='empty')assert.equal(r.input.push,undefined);
      else assert.ok(r.input.push?.[2]<0);
    }
    assert.equal(r.body.grip?.part,mode==='contact'?'hips':undefined);
  }
});

test('a deliberate open press on the front moves the feet, face contact never produces a push',()=>{
  const {r,tip}=cheekRig();
  for(let n=0;n<=12;n++){
    r.tick([tip(left,.053,.105-.007*n)]);
    assert.equal(r.input.push,undefined);
  }
  for(const zone of ['chest','belly']){
    const front=rig({},true);
    const t=frontTargets(front.input.view).find(t=>t.zone===zone);
    const start=t.center.map((x,i)=>(x+t.end[i])*.5+t.facing[i]*(t.radius+.004));
    let pushes=0;
    for(let n=0;n<=38;n++){
      const end=plus(start,[0,0,-.004*n]);
      front.tick([finger(left,plus(end,[0,0,.12]),end)]);
      if(n<10)assert.equal(front.input.push,undefined);
      if(front.input.push){pushes++;assert.ok(front.input.push[2]<0);}
      assert.ok(!front.body.grip);
    }
    assert.ok(pushes>=5,zone);
    front.tick([]);assert.equal(front.input.push,undefined);
  }
});

test('tapping a palm gives priority to its wrist and opening the same grip is silent',()=>{
  const r=rig({},v=>{
    const center=v.point(L);
    return [palmTarget({part:L,center,end:plus(center,[0,-.13,0])})];
  });
  const reach=pressed=>{
    const p=plus(r.input.view.point(L),[0,-.086,.023]);
    return {...finger(left,plus(p,[0,0,.10]),p),pressed,gripping:pressed};
  };
  r.tick([reach(false)]);
  assert.equal(contacts(r)[0].zone,'palm');
  assert.ok(!r.input.owner);
  r.tick([reach(true)]);
  assert.equal(r.body.grip.part,L);
  assert.deepEqual(contacts(r),[]);
  for(let n=0;n<21;n++){r.tick([reach(false)]);assert.deepEqual(contacts(r),[]);}
  r.tick([sample([1,1,1],false,left)]);
  r.tick([reach(false)]);
  assert.equal(contacts(r)[0].zone,'palm');
});

test('the wrist can be acquired by a real palm edge and keeps the uncorrected grip origin',()=>{
  const r=rig(),t=r.targets[0],point=plus(t.center,[.16,0,.14]);
  t.end=plus(t.center,[.14,0,0]);t.width=.052;
  const box={origin:plus(t.center,[.14,-.03,.048]),axis:[0,.06,0],radius:.022,source:'palm',segment:2};
  const open={controller:true,...sample(point,false,left),tips:[point],surface:[box]};
  r.tick([open]);
  assert.equal(open.hit?.part,t.part);
  assert.equal(r.body.grip,null);
  const down={controller:true,gripping:true,...sample(point,true,left),tips:[point]};
  r.tick([down]);
  assert.equal(r.body.grip?.part,t.part);
  const base=[...r.session.interaction.press.origin],delta=[.07,.04,.06];
  r.tick([{...down,point:plus(point,delta)}]);
  close(r.body.grip.target,plus(base,delta));
});

test('one hand can stroke hair while the other holds an arm with no extra solver command',()=>{
  const {r,pad,part}=sleeve('shoulder');
  r.tick([pad(true)]);
  for(let j=0;j<14;j++){
    const events=r.tick([pad(true),sample(plus(r.input.view.point('head'),[.006*j,0,.03]),false,left)]);
    assert.equal(r.body.grip?.part,part);
    assert.equal(contacts(r)[0]?.zone,'hair');
    assert.equal(contacts(r)[0]?.hand,'left');
    assert.ok(!events.some(([name])=>['pin','unpin','release','grab','lift'].includes(name)));
  }
});

test('a pointing pose cannot consume an approaching squeeze before the real shoulder contact',()=>{
  const {r,part,pad,p}=sleeve('shoulder');
  const ray={origin:plus(p,[0,0,.47]),direction:[0,0,-1]};
  r.tick([{...pad(true,[0,0,.10],null),ray}]);
  assert.equal(r.body.grip,null);
  r.tick([{...pad(true),ray}],65);
  assert.equal(r.body.grip?.part,part);
  assert.equal(r.input.owner.hit.directGrip,true);
  r.tick([pad(false)]);
  assert.equal(r.body.grip,null);
});

test('a released wrist and its own forearm cap never create a fresh touch or extra vibration',()=>{
  for(const side of ['left','right']){
    const r=rig(),wrist=side+'Hand',elbow=side+'Elbow';
    const t={zone:'forearm',part:elbow,nearOnly:true,radius:.049,center:r.input.view.point(elbow)};
    r.targets.push(t);
    const tick=pressed=>{
      const joint=t.end=r.input.view.point(wrist);
      const p=plus(joint,[0,0,.043]);
      return r.tick([{controller:true,gripping:pressed,...sample(p,pressed,right),tips:[p]}]);
    };
    tick(false);assert.deepEqual(contacts(r),[]);
    tick(true);assert.equal(r.body.grip?.part,wrist);
    tick(true);tick(false);tick(false);tick(false);
    assert.equal(r.body.grip,null);assert.deepEqual(contacts(r),[]);
    assert.equal(r.session.interaction.press,null);
  }
});

test('closing over the sleeve keeps a wrist already touched at the joint',()=>{
  const {r,pad,target}=sleeve(),part='rightHand';
  target.end=r.input.view.point(part);
  const poised=pad(false,[0,0,0],plus(target.end,[0,0,.042]));
  r.tick([poised]);
  assert.equal(poised.hit?.part,part);
  assert.deepEqual(contacts(r),[]);
  r.tick([pad(true)]);
  assert.equal(r.body.grip?.part,part);
});

test('opening fingers on release cannot tap the cuff again, but a new stroke is accepted',()=>{
  const {r,pad,target}=sleeve(),part='rightHand';
  const reach=(pressed,cm)=>{
    const joint=target.end=r.input.view.point(part);
    const elbow=r.input.view.point('rightElbow');
    const axis=elbow.map((v,i)=>v-joint[i]);
    const t=cm*.01/Math.hypot(...axis);
    const tip=plus(joint,axis.map(v=>v*t));
    return pad(pressed,[0,0,0],plus(tip,[0,0,.024]));
  };
  r.tick([reach(false,0)]);r.tick([reach(true,0)]);
  assert.equal(r.body.grip?.part,part);
  r.tick([reach(false,0)]);
  for(let i=0;i<10;i++)r.tick([reach(false,7)]);
  assert.deepEqual(contacts(r),[]);
  r.tick([reach(false,7)],96);
  assert.equal(contacts(r)[0]?.zone,'forearm');
  assert.equal(r.body.grip,null);
});

test('sleeve contact survives missed frames as the fingers close, never a jump or tracking gap',()=>{
  for(const mode of ['close','squeeze','lost','stale','jump','release']){
    const {r,pad,part}=sleeve('upperArm');
    r.tick([pad()]);
    const soft=value=>({...pad(false,[0,0,0],null),squeeze:value});
    if(mode==='lost')r.tick([]);
    if(mode==='release')r.input.cancel(r.session,1016);
    r.tick([soft(.14)],24);r.tick([soft(.32)],24);
    const grip=mode==='squeeze'?soft(.63):pad(true,[0,0,mode==='jump'?.14:0],null);
    r.tick([grip],mode==='stale'?285:20);
    const taken=mode==='close'||mode==='squeeze';
    assert.equal(r.body.grip?.part,taken?part:undefined,mode);
    if(taken){
      r.tick([soft(.48)]);assert.equal(r.body.grip?.part,part);
      r.tick([soft(.15)]);assert.equal(r.body.grip,null);
    }
  }
});

test('a soft squeeze cannot turn an unpressed wrist hover, a stroke or an old hold into a pull',()=>{
  const {r,pad}=sleeve('shoulder');
  const wrist=r.input.view.point('rightHand');
  for(let i=0;i<24;i++)r.tick([{...pad(),squeeze:.31}]);
  assert.equal(r.body.grip,null);
  for(let i=0;i<24;i++)r.tick([{...sample(wrist,false,right),controller:true,squeeze:.65}]);
  assert.equal(r.body.grip,null);
  r.tick([{...pad(),squeeze:.65}]);
  assert.equal(r.body.grip,null);
});

function surfaceRig(zone,index=0){
  const r=rig({},true);
  const t=bodyTargets(r.input.view).filter(t=>t.zone===zone)[index];
  const base=t.center.map((v,i)=>(v+t.end[i])/2);
  const normal=t.facing??[0,0,1];
  const pad=(travel,squeeze=0,key=right,slide=0)=>{
    const tip=plus(plus(base,normal.map(n=>n*(t.radius+.003-travel))),[0,slide,0]);
    return {...finger(key,plus(tip,normal.map(n=>n*.10)),tip),squeeze};
  };
  return {r,t,pad};
}

for(const zone of ['shoulder','upperArm','forearm','waist','back','thigh','shin']){
  test('index trigger alone holds '+zone+' after finger curl and releases once',()=>{
    for(const i of [0,1]){
      const arm=['shoulder','upperArm','forearm'].includes(zone);
      const {r,t,pad,part}=arm?sleeve(zone,i?'right':'left'):surfaceRig(zone,zone==='back'?0:i);
      const touch=()=>arm?pad():pad(.011);
      const joint=part??t.part;
      const press=(trigger,delta=[0,0,0])=>{
        const c=touch();
        return {...c,point:plus(c.point,delta),tips:[],trigger,pressed:trigger>=.9};
      };
      r.tick([touch()]);
      assert.equal(contacts(r)[0]?.zone,zone);
      r.tick([press(.22)]);
      assert.equal(r.body.grip,null);
      const cmd=r.tick([press(i?1:.64)]);
      assert.deepEqual(cmd.filter(c=>c[0]==='grab'),[['grab',joint]]);
      assert.equal(r.input.owner.hit.zone,zone);
      const base=[...r.session.interaction.press.origin];
      const delta=[.04,.05,.055];
      for(let n=0;n<48;n++){
        const events=r.tick([press(n%2?.78:.4,delta)]);
        assert.equal(r.body.grip?.part,joint);
        assert.ok(!events.some(([op])=>['lift','release','pin','grab'].includes(op)));
        assert.equal(r.input.push,undefined);
      }
      close(r.body.grip.target,plus(base,delta));
      const up=r.tick([press(.12,delta)]);
      assert.equal(r.body.grip,null);
      assert.equal(up.filter(c=>c[0]==='release').length,1);
    }
  });
}

test('each digit, knuckle, palm and heel can start a trigger hold away from the grip origin',()=>{
  const digits=['index','middle','ring','little','thumb'];
  for(const area of [...digits,'knuckle','palm','heel']){
    const {r,pad,part,p}=sleeve('upperArm');
    const c=pad(false,[0,0,0],null);
    const point=plus(p,[0,0,.04]);
    if(digits.includes(area))c.tips[digits.indexOf(area)]=point;
    if(area==='knuckle')c.surface=[{origin:point,axis:[.019,0,0],radius:.011,source:'index',segment:5}];
    if(area==='palm')c.palm={a:plus(point,[-.02,0,0]),b:plus(point,[.02,0,0]),radius:.02};
    if(area==='heel')c.palm={a:c.point,b:plus(c.point,[.04,0,0]),heel:point,radius:.02};
    r.tick([c]);
    const name=area==='knuckle'?'index':area==='heel'?'palm':area;
    assert.equal(contacts(r)[0]?.source,name,area);
    assert.equal(r.body.grip,null);
    // No probe remains on the sleeve once the finger curls.
    const closed={...pad(false,[0,0,0],null),trigger:1,pressed:true};
    r.tick([closed]);
    assert.equal(r.body.grip?.part,part,area);
    const base=r.session.interaction.press.origin,delta=[.03,.09,.05];
    r.tick([{...closed,point:plus(closed.point,delta)}]);
    close(r.body.grip.target,plus(base,delta));
  }
});

test('a second button holds the same arm until both controls are released',()=>{
  for(const sideFirst of [false,true]){
    const {r,part,pad}=sleeve('upperArm');
    const key=(side,index)=>({...pad(side,[0,0,0],null),pressed:side||index,trigger:+index});
    r.tick([pad()]);
    r.tick([key(sideFirst,!sideFirst)]);
    for(const next of [key(true,true),key(!sideFirst,sideFirst)]){
      r.tick([next]);
      assert.equal(r.body.grip?.part,part);
    }
    r.tick([key(false,false)]);
    assert.equal(r.body.grip,null);
  }
});

test('no trigger drag from feathering, a stale press, a remote ray or an interrupted input',()=>{
  for(const scenario of ['soft','stale','ray','missing','disarm','early']){
    const {r,pad,p,part}=sleeve('upperArm');
    const sample=(trigger,near)=>({...pad(false,[0,0,near?0:.20],near?undefined:null),trigger,
      pressed:trigger>=.9,ray:{origin:plus(p,[0,0,.7]),direction:[0,0,-1]}});
    r.tick([sample(0,false)]);
    r.tick([sample(.64,false)]);
    if(scenario==='disarm')r.input.cancel(r.session,1033);
    if(scenario==='missing')r.tick([]);
    if(scenario==='stale')for(let n=0;n<8;n++)r.tick([sample(.65,false)],40);
    for(let n=0;n<18;n++){
      r.tick([sample(scenario==='soft'?.27:1,scenario!=='ray')]);
      assert.equal(r.body.grip?.part,scenario==='early'?part:undefined,scenario);
    }
  }
});

test('both flanks, back and legs are touch-only until a real grip, with no ray pick or lift',()=>{
  for(const zone of ['back','waist','thigh','shin'])for(const i of zone==='back'?[0]:[0,1]){
    const {r,t,pad}=surfaceRig(zone,i);
    assert.equal(chooseTarget({point:t.center,ray:{origin:plus(t.center,[0,0,.5]),direction:[0,0,-1]}},[t]),null);
    for(let n=0;n<9;n++){
      r.tick([pad(.011,.11)]);
      assert.equal(contacts(r)[0]?.zone,zone);
      assert.equal(r.input.owner?.touch,true);
      assert.equal(r.body.grip,null);
    }
    r.tick([pad(.011,.62)]);
    assert.equal(r.body.grip?.part,t.part);
    assert.equal(r.input.owner?.hit.zone,zone);
    const base=[...r.session.interaction.press.origin];
    for(let n=1;n<=50;n++)r.tick([pad(.011,.47,right,Math.min(n,10)*.007)]);
    close(r.body.grip.target,plus(base,[0,.07,0]));
    assert.ok(!r.body.grip.rigid);
    r.tick([pad(.011,.12)]);
    assert.equal(r.body.grip,null);
    assert.equal(r.input.push,undefined);
  }
});

test('an open stroke remains a touch, deliberate travel moves the feet without a grab or a pull on withdrawal',()=>{
  for(const hz of [45,72,90,120]){
    const {r,pad}=surfaceRig('back');
    const dt=1000/hz;
    let pushes=0;
    for(let k=0;k<=hz;k++){
      const travel=.21*k/hz;
      const cmd=r.tick([pad(travel)],dt);
      assert.equal(contacts(r)[0]?.zone,'back');
      assert.equal(r.body.grip,null);
      assert.ok(!cmd.some(([op])=>['grab','lift','move','pin'].includes(op)));
      if(travel<=.04)assert.equal(r.input.push,undefined);
      if(r.input.push){
        assert.ok(r.input.push[2]>0&&r.input.push[1]===0);
        pushes++;
      }
    }
    assert.ok(pushes>hz*.55);
    for(let n=0;n<hz;n++){
      r.tick([pad(n<15?.21:.21-.006*(n-14))],dt);
      assert.equal(r.input.push,undefined);
    }
    assert.ok(r.body.steps>=1);
    assert.ok(r.body.position[2]>.18&&r.body.position[2]<.23,JSON.stringify([hz,r.body.position]));
    assert.ok(Math.hypot(...r.body.velocity)<.002);
  }
});

test('light strokes, held wrists, missing hands and focus loss cannot bank a push',()=>{
  for(const kind of ['rub','wrist','lost','focus','removed','gap','jump']){
    const {r,pad}=surfaceRig('back');
    const wrist=()=>sample(r.input.view.point('leftHand'),true,left);
    for(let n=0;n<=16;n++){
      const c=kind==='rub'?pad(.024,0,right,.045*Math.sin(n*.4)):pad(.0024*n);
      r.tick(kind==='wrist'?[wrist(),c]:[c]);assert.equal(r.input.push,undefined);
    }
    if(kind==='lost')r.tick([]);
    if(kind==='focus')r.input.cancel(r.session,1272);
    if(kind==='removed')r.input.remove(right,r.session,1272);
    const c=kind==='rub'?pad(.024):pad(kind==='jump'?.112:.055);
    r.tick(kind==='wrist'?[wrist(),c]:[c],kind==='gap'?190:16);
    assert.equal(r.input.push,undefined,kind);
    assert.equal(r.body.grip?.part,kind==='wrist'?'leftHand':undefined);
  }
});

test('surface hosts can load the free hand while a wrist is held, and release cannot pull backwards',()=>{
  const {r,pad}=surfaceRig('back');
  r.input.continuous=true;
  const p=r.input.view.point('leftHand'),wrist=()=>sample(p,true,left);
  let pushes=0;
  for(let i=0;i<28;i++){
    r.tick([wrist(),pad(i*.003)]);
    assert.equal(r.body.grip?.part,'leftHand');
    if(i<14)assert.equal(r.input.push,undefined);
    if(r.input.push){assert.ok(r.input.push[2]>0);pushes++;}
  }
  assert.ok(pushes>3);
  for(let i=0;i<22;i++){
    r.tick([wrist(),pad(.081-i*.004)]);
    assert.equal(r.input.push,undefined);
  }
});

test('a measured sleeve beyond the generic arm radius can start a grip, a sweep there cannot',()=>{
  for(const swept of [false,true]){
    const {r,part,pad,p}=sleeve('upperArm');
    r.input.continuous=true;
    const s=pad(true,[0,0,0],null);
    s.contacts=[{site:'rightUpperArm',link:6,depth:.008,normal:[0,0,1],point:plus(p,[0,0,.08]),swept}];
    r.tick([s]);
    assert.equal(r.body.grip?.part,swept?undefined:part);
  }
});

test('a rolling fingertip inside wrist hover cannot swallow an active sleeve squeeze',()=>{
  for(const mode of ['analogue','digital','joint']){
    const {r,pad,part}=sleeve();
    const wrist=r.input.view.point('rightHand');
    const onSleeve=pad(false);
    r.tick([onSleeve]);
    // Curl changes the probed point without an intentional grip movement.
    const aim=r.input.view.point('rightElbow').map((x,i)=>x-wrist[i]);
    const near=plus(wrist,aim.map(x=>x*.070/Math.hypot(...aim)));
    const roll=(squeeze,joint=false)=>({...pad(squeeze>=.9,[0,0,0],near),squeeze,
      surface:joint?[{origin:wrist,axis:[0,0,0],radius:.013}]:[]});
    r.tick([roll(.29)]);
    r.tick([roll(.43)]);
    r.tick([roll(mode==='analogue'?.64:1,mode==='joint')]);
    assert.equal(r.body.grip?.part,mode==='joint'?'rightHand':part,mode);
  }
});

test('a grazing pass over a rounded shoulder is still a stroke at 3 cm depth',()=>{
  const {r,p}=sleeve('shoulder');
  let touches=0;
  for(let n=0;n<=90;n++){
    const tip=plus(p,[.18-n*.004,0,.069]);
    r.tick([finger(right,plus(tip,[0,0,.11]),tip)]);
    if(contacts(r)[0]?.zone==='shoulder')touches++;
    assert.equal(r.input.push,undefined);
  }
  assert.ok(touches>20);
  close(r.body.position,[0,0,0]);
});

test('release margin alone cannot keep an old surface grabbable or restart a held squeeze',()=>{
  for(const stale of [true,false]){
    const {r,pad}=surfaceRig('back');
    if(stale){
      r.tick([pad(.012)]);
      for(let i=0;i<15;i++)r.tick([pad(-.017)]);
      assert.equal(contacts(r)[0]?.depth,0);
      r.tick([pad(-.017,.72)]);
    }else{
      for(let i=0;i<18;i++)r.tick([pad(-.17,.65)]);
      r.tick([pad(-.06,.52)]);
      r.tick([pad(.01,.67)]);
    }
    assert.equal(r.body.grip,null);
  }
});
