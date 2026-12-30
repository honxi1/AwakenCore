// SPDX-License-Identifier: AGPL-3.0-only
// node --test core/examples/playground/test-xr.mjs (Node 22.15+)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';

// Use the solver's existing Three dependency in place of the page's import map.
const require=createRequire(new URL('../../pose-solver/package.json',import.meta.url));
const {Scene,Matrix4,Group}=require('three');
const three=pathToFileURL(require.resolve('three')).href;
const hook=registerHooks({resolve(id,context,next){
  return id==='three'?{url:three,shortCircuit:true}:next(id,context);
}});
const {setupXR}=await import('./xr.mjs');
const {jointNames,readInput}=await import('./xr-hands.mjs');
const {directDisplay,xrProfile,compactCanvas}=await import('./xr-direct.mjs');
hook.deregister();

function device(t,{floor=true,compatibility=true,trial=false,input='auto',wrists,direct=false}={}){
  const controls={xr:{dataset:{}},xrNote:{},xrReport:{},xrHaptics:{checked:true}};
  const body={dataset:{},removeAttribute(){delete this.dataset.immersive;}};
  const labels=[],actions=[];
  const ctx={beginPath(){},rect(){},fill(){},fillText(text){labels.push(text);}};
  const ref=new EventTarget(),events=[];
  const session=Object.assign(new EventTarget(),{
    visibilityState:'visible',inputSources:[],
    updateRenderState(){},requestAnimationFrame(){},
    async requestReferenceSpace(type){
      if(!floor&&type==='local-floor')throw Error('no floor');
      return ref;
    },
    async end(){this.dispatchEvent(new Event('end'));}
  });
  const manager={
    setFramebufferScaleFactor(n){this.scale=n;},
    setReferenceSpaceType(type){this.space=type;},
    async setSession(){},getReferenceSpace(){return this.defaultRef??ref;}
  };
  const globals={
    window:{isSecureContext:true,location:{search:'?input='+input}},XRWebGLLayer:class {},
    navigator:{xr:{isSessionSupported:async()=>true,requestSession:async(type,features)=>{
      session.requested=features;return session;
    }}},
    document:{body,getElementById:id=>controls[id],createElement:()=>({getContext:()=>ctx})}
  };
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
  }
  let check,now=0;
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setInterval',fn=>{check=fn;return 1;});
  t.mock.method(globalThis,'clearInterval',()=>{check=null;});
  const renderer=direct?surface().renderer:{};
  renderer.xr=manager;
  const stage={world:new Scene(),renderer,trial,direct,
    compatibility,view:{point:name=>wrists?.[name]??[0,1,0]},resize(){}};
  const depth=[],commands=[];
  const bodyFrame=wrists?{pose:wrists,queue:(...c)=>commands.push(c)}:{};
  const interaction={interaction:{},depth:delta=>depth.push(delta),handle(e){
    events.push(e.type);
    if(e.type==='down')this.interaction.press={grabbed:!!wrists};
    if(['up','cancel','suspend'].includes(e.type))this.interaction.press=null;
  }};
  const xr=setupXR(stage,{restart(){},session:()=>interaction,frame:()=>bodyFrame,action:k=>actions.push(k)});
  function frame({estimated=false,x=0,y=1.6,z=0,yaw=0,visibility='visible',valid=true,getPose,getJointPose}={}){
    session.visibilityState=visibility;
    const pose={views:[{},{}],emulatedPosition:estimated,
      transform:{position:{x,y,z},orientation:{x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}}};
    const result=xr.frame(now,{session,getViewerPose:()=>valid?pose:null,
      predictedDisplayTime:now,getPose,getJointPose});
    if(result)xr.drawn();
    return result;
  }
  return {session,manager,events,controls,xr,frame,ref,depth,commands,labels,actions,enter:()=>controls.xr.onclick(),
    object:name=>stage.world.getObjectByName('xr-'+name),
    advance:ms=>{now+=ms;check?.();}};
}

function pad(handedness){
  const x=handedness==='left'?-.2:.2;
  return {handedness,targetRayMode:'tracked-pointer',gripSpace:{x,grip:true},targetRaySpace:{x},
    gamepad:{mapping:'xr-standard',buttons:[{pressed:false,value:0},{pressed:false,value:0}]}};
}
function at(x,y=1,z=-1.22,emulatedPosition=false){
  return {transform:{position:{x,y,z},orientation:{x:0,y:0,z:0,w:1}},emulatedPosition};
}
const bare=handedness=>({handedness,hand:new Map(jointNames.map(name=>[name,{name}]))});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
const samePoint=(a,b)=>a.forEach((v,i)=>close(v,b[i]));
function sticks(d){
  const left=pad('left'),right=pad('right');
  const l=left.gamepad.axes=[0,0,0,0],r=right.gamepad.axes=[0,0,0,0];
  d.session.inputSources=[right,left];
  return {left,right,l,r};
}

test('room menu has three controls, with no button action at either ankle',async t=>{
  const pose={leftAnkle:[-.1,.15,0],rightAnkle:[.1,.15,0]};
  const d=device(t,{input:'pad',wrists:pose}),left=pad('left');
  await d.enter();d.session.inputSources=[left];
  assert.deepEqual(d.labels.slice(1),['复位','挥手','退出 VR']);
  const press=(x,y,z)=>{
    for(const down of [false,true,true,false]){
      left.gamepad.buttons[1].pressed=down;
      d.advance(16);d.frame({getPose:()=>at(x,y,z-1.22)});
    }
  };
  for(const x of [-.1,.1])press(x,.095,.035);
  assert.deepEqual(d.actions,[]);
  assert.ok(!d.events.includes('down'));
  press(-.66,1.42,.12);
  assert.deepEqual(d.actions,['wave']);
  await d.session.end();
});

test('room-scale walking moves the eye centre and hand together once, even without sticks',async t=>{
  const d=device(t);
  await d.enter();
  const left=pad('left');
  d.session.inputSources=[left];
  const start={x:2,z:3,yaw:Math.PI/2};
  d.frame(start);
  const head=d.frame({...start,x:1.7,z:3.2,y:1.55,getPose:()=>at(1.45,1.4,3.2)});
  samePoint(head.observer,[-.2,1.55,.92]);
  samePoint(d.object('hand-left').children[0].position.toArray(),[-.2,1.4,.67]);
  close(head.view[0],0);
  samePoint(d.frame({...start,x:1.7,z:3.2,y:1.55}).observer,head.observer);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/头显平移 36 cm/);
});

test('left stick uses horizontal head bearing, ignores the touchpad and has a radial dead zone',async t=>{
  const d=device(t);
  await d.enter();const {l}=sticks(d);
  const start=d.frame().observer;
  l.splice(0,4,1,1,.08,-.08);
  d.advance(40);samePoint(d.frame().observer,start);
  l[2]=0;l[3]=-1;
  let head;
  for(let i=0;i<25;i++){d.advance(40);head=d.frame({yaw:Math.PI/2});}
  samePoint(head.observer,[-1.05,1.6,1.22]);
  l[2]=1;d.advance(40);
  const next=d.frame().observer;
  close(Math.hypot(next[0]-head.observer[0],next[2]-head.observer[2]),1.05*.04);
  l[2]=l[3]=0;d.advance(40);samePoint(d.frame().observer,next);
  await d.session.end();
});

test('right stick turns in place after a physical step and rotates subsequent walking and the virtual hand',async t=>{
  const d=device(t);
  await d.enter();const {l,r}=sticks(d);d.frame();
  const args={x:.63,z:-.19,getPose:()=>at(.63,1.38,-.59)};
  const before=d.frame(args);
  r[2]=1;
  let head;
  for(let i=0;i<30;i++){d.advance(50);head=d.frame(args);}
  samePoint(head.observer,before.observer);
  close(head.view[0],-Math.PI/2);
  samePoint(d.object('hand-right').children[0].position.toArray(),[1.03,1.38,1.03]);
  r[2]=0;l[3]=-1;d.advance(40);
  samePoint(d.frame(args).observer,[.672,1.6,1.03]);
  l[3]=0;d.advance(40);
  samePoint(d.frame({...args,z:-.39}).observer,[.872,1.6,1.03]);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/摇杆轴 4\/4 · 行走 0.04 m · 转向 90°/);
});

test('two-axis fallback can walk on estimated head tracking, retaining the position through recovery and reset',async t=>{
  const d=device(t);
  await d.enter();const {left}=sticks(d);
  left.gamepad.axes=[0,0];
  d.frame({estimated:true,y:0});
  left.gamepad.axes[1]=-1;
  for(let i=0;i<10;i++){d.advance(50);d.frame({estimated:true,y:0});}
  left.gamepad.axes[1]=0;
  const head=d.frame({x:3,y:1.69,z:4});
  samePoint(head.observer,[0,1.69,.695]);
  d.ref.dispatchEvent(new Event('reset'));
  const next=d.frame({x:-5,y:1.69,z:6,yaw:Math.PI/2});
  samePoint(next.observer,head.observer);close(next.view[0],head.view[0]);
  samePoint(d.frame({x:-5.1,y:1.69,z:6,yaw:Math.PI/2}).observer,[0,1.69,.595]);
  await d.session.end();
});

test('blur, missing poses, disconnect and stalls require centred sticks, with no catch-up motion',async t=>{
  const d=device(t);
  await d.enter();const {l,r,left,right}=sticks(d);const first=d.frame();
  const centred=()=>{l[3]=r[2]=0;d.advance(15);d.frame();l[3]=-1;r[2]=1;};
  const frozen=()=>{d.advance(30);const view=d.frame();samePoint(view.observer,first.observer);close(view.view[0],0);};
  centred();d.advance(40);d.frame({visibility:'visible-blurred'});frozen();
  centred();d.frame({valid:false});frozen();
  centred();d.advance(500);frozen();frozen();
  centred();d.session.inputSources=[];frozen();d.session.inputSources=[left,right];frozen();
  centred();d.advance(40);assert.ok(d.frame().observer[2]<first.observer[2]);
  await d.session.end();
});

test('window blur without an XR visibility event requires each stick to centre again',async t=>{
  const d=device(t);
  await d.enter();
  const {l,r}=sticks(d);
  const tick=()=>{d.advance(20);return d.frame();};
  tick();l[3]=-1;r[2]=1;
  const before=tick();
  close(before.view[0],-Math.PI/150);
  d.xr.cancel();
  for(let i=0;i<2;i++){
    const paused=tick();
    samePoint(paused.observer,before.observer);
    close(paused.view[0],before.view[0]);
  }
  l[3]=0;tick();l[3]=-1;
  const walk=tick();
  close(Math.hypot(...walk.observer.map((v,i)=>v-before.observer[i])),.021);
  close(walk.view[0],before.view[0]);
  l[3]=r[2]=0;tick();r[2]=1;
  const turn=tick();
  samePoint(turn.observer,walk.observer);
  close(turn.view[0],before.view[0]-Math.PI/150);
  await d.session.end();
});

test('thumbstick motion alone cannot grab and a held wrist travels with the user',async t=>{
  const d=device(t);
  await d.enter();const {l,left}=sticks(d);
  const options={getPose:k=>k.x<0?at(0):null};
  d.frame(options);l[3]=-1;d.advance(20);d.frame(options);
  assert.ok(!d.events.includes('down'));
  left.gamepad.buttons[0].pressed=true;d.frame(options);
  for(let i=0;i<6;i++){d.advance(20);d.frame(options);}
  assert.equal(d.events.filter(s=>s==='down').length,1);
  assert.ok(!d.events.includes('cancel'));close(d.depth.reduce((a,b)=>a+b,0),.126);
  left.gamepad.buttons[0].pressed=false;d.frame(options);assert.equal(d.events.at(-1),'up');
  await d.session.end();
});

test('hands-only ignores gamepad axes but allows physical walking',async t=>{
  const d=device(t,{input:'hands'});
  await d.enter();const {l,r}=sticks(d);d.frame();
  l[3]=-1;r[2]=1;d.advance(40);
  const head=d.frame({x:.35,z:-.1});
  samePoint(head.observer,[.35,1.6,1.12]);close(head.view[0],0);
  await d.session.end();
});

test('two independently animated hands follow their own side, also with a provisional head pose',async t=>{
  const d=device(t),left=pad('left'),right=pad('right');
  await d.enter();
  assert.deepEqual(d.session.requested,{optionalFeatures:['local-floor','hand-tracking']});
  const getPose=k=>at(k.x);
  d.session.inputSources=[right,left];
  d.frame({getPose,estimated:true});
  for(const side of ['left','right']){
    assert.equal(d.object('hand-'+side).visible,true);
    assert.ok(!d.object('ray-'+side));
    assert.ok(!d.object('tip-'+side));
    assert.equal(d.object('hand-'+side).children[0].position.x,side==='left'?-.2:.2);
  }
  d.session.inputSources=[left];
  d.frame({getPose});
  assert.equal(d.object('hand-right').visible,false);
  assert.ok(!d.object('ray-right'));
  assert.equal(d.object('hand-left').visible,true);
  d.frame({getPose,visibility:'visible-blurred'});
  assert.equal(d.object('hand-left').visible,false);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/虚拟手 2 · 关节追踪 0 · 握把 2 · 指向 2/);
});

for(const button of [0,1])test('after a stick approach the visible fingertip can grab with button '+button,async t=>{
  const wrists={leftHand:[-.2,1,0],rightHand:[.2,1,0]};
  const d=device(t,{wrists,input:'pad'});
  await d.enter();
  const {left,l}=sticks(d);
  // The grip is still 16 cm in front of the wrist. Only an extended finger
  // contacts it, and the pointing pose is deliberately aimed elsewhere.
  const tick=()=>{d.advance(20);d.frame({getPose:k=>k===left.gripSpace?at(-.2,1,-.64):k===left.targetRaySpace?at(-.9):null});};
  tick();l[3]=-1;
  for(let i=0;i<20;i++)tick();
  l[3]=0;tick();
  assert.equal(d.xr.view.hit?.part,'leftHand');
  assert.equal(d.xr.view.hit?.near,true);
  assert.ok(!d.events.includes('down'));
  left.gamepad.buttons[button].pressed=true;tick();tick();
  assert.equal(d.events.filter(e=>e==='down').length,1);
  left.gamepad.buttons[button].pressed=false;tick();
  assert.equal(d.events.at(-1),'up');
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/有效手 1 · 近触 1 · 轻触 0 · 抓腕 1/);
});

test('an open controller fingertip can reach hair, shoulder and forearm without pressing',async t=>{
  const pose={leftHand:[-.31,.93,0],rightHand:[.31,.93,0],head:[0,1.5,0],
    leftShoulder:[-.16,1.42,0],leftElbow:[-.27,1.19,0],rightShoulder:[.16,1.42,0],rightElbow:[.27,1.19,0]};
  const d=device(t,{wrists:pose,input:'pad'}),left=pad('left');
  await d.enter();d.session.inputSources=[left];
  const tick=(x,y,z)=>{d.advance(20);d.frame({getPose:k=>k.grip?at(x,y,z-1.22):null});};
  for(const [x,y,z,zone] of [[0,1.56,.20,'hair'],[-.16,1.42,.15,'shoulder'],[-.29,1.06,.13,'forearm']]){
    tick(x,y,z);assert.equal(d.xr.view.hit?.zone,zone);
    assert.equal(d.events.at(-1),'down');
    tick(x,y,z);assert.equal(d.events.at(-1),'move');
    tick(x,y,z+.19);assert.equal(d.events.at(-1),'up');
  }
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/近触 1 · 轻触 1 · 抓腕 0/);
});

for(const enabled of [false,true])test('pad vibration '+(enabled?'on':'off')+' never changes the XR grip or a second hand',async t=>{
  const pose={leftHand:[-.31,.93,0],rightHand:[.31,.93,0],head:[0,1.5,0],
    leftShoulder:[-.16,1.36,0],leftElbow:[-.27,1.19,0],rightShoulder:[.16,1.36,0],rightElbow:[.27,1.19,0]};
  const d=device(t,{wrists:pose,input:'pad'}),left=pad('left'),right=pad('right');
  const log=[];
  for(const k of [left,right])k.gamepad.hapticActuators=[{pulse:(p,ms)=>log.push([k.handedness,ms])}];
  d.controls.xrHaptics.checked=enabled;
  await d.enter();d.session.inputSources=[left,right];
  const getPose=k=>k===left.gripSpace?at(-.31,.93):k===right.gripSpace?at(0,1.565,.20-1.22):null;
  const tick=()=>{d.advance(14);d.frame({getPose});d.xr.fitHands();};
  tick();left.gamepad.buttons[1].pressed=true;tick();tick();
  for(let i=0;i<50;i++)tick();
  assert.equal(d.xr.view.hit.part,'leftHand');
  assert.equal(d.xr.view.touches[0].hand,'right');
  assert.equal(d.xr.view.touches[0].zone,'hair');
  assert.deepEqual(log,enabled?[['right',20],['left',34]]:[]);
  d.session.dispatchEvent(new Event('visibilitychange'));
  d.frame({getPose,visibility:'visible-blurred'});
  assert.equal(d.xr.touching,false);
  await d.session.end();
  assert.ok(d.controls.xrReport.textContent.includes('牵手摸头'));
  assert.ok(d.controls.xrReport.textContent.includes(enabled?'振动请求 2 次':'振动已关闭'));
});

test('controller palms can pet with both hands while one side loses tracking and returns',async t=>{
  const pose={leftHand:[-.31,.93,0],rightHand:[.31,.93,0],head:[0,1.5,0],
    leftShoulder:[-.16,1.36,0],leftElbow:[-.27,1.19,0],rightShoulder:[.16,1.36,0],rightElbow:[.27,1.19,0]};
  const d=device(t,{wrists:pose,input:'pad'}),left=pad('left'),right=pad('right');
  await d.enter();
  d.session.inputSources=[right,left];
  function poseAt(k){
    if(!k.grip)return null;
    const p=at(k.x*.14,1.565,.155-1.22);
    p.transform.orientation={x:0,y:1,z:0,w:0}; // open fingers point away
    return p;
  }
  const tick=getPose=>{d.advance(16);d.frame({getPose});return d.xr.view.touches;};
  const both=tick(poseAt);
  assert.deepEqual(both.map(t=>[t.hand,t.source]),[['left','palm'],['right','palm']]);
  assert.equal(d.xr.touching,true);
  const [only]=tick(k=>k===left.gripSpace?null:poseAt(k));
  assert.equal(only.since,both[1].since);
  assert.equal(only.hand,'right');
  d.session.inputSources.reverse();
  const next=tick(poseAt);
  assert.equal(next[1].since,only.since);assert.ok(next[0].since>only.since);
  d.frame({getPose:poseAt,visibility:'visible-blurred'});
  assert.equal(d.xr.touching,false);assert.deepEqual(d.xr.view.touches,[]);
  assert.deepEqual(d.commands,[]);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/轻触 2 · 抓腕 0/);
});

test('native hands keep finger slots and trust only tracked joint radii and knuckles',()=>{
  const key=bare('left');
  const points={wrist:[0,1,.1],'thumb-tip':[-.08,1,-.1],
    'index-finger-tip':[.03,1,-.08],'ring-finger-tip':[-.02,1,-.09],
    'index-finger-phalanx-proximal':[.035,1,.01],'pinky-finger-phalanx-proximal':[-.035,1,.01]};
  let estimate='';
  const frame={getJointPose:k=>points[k.name]?{...at(...points[k.name],k.name===estimate),radius:.013}:null};
  const space={point:p=>[p.x,p.y,p.z],orientation:q=>q,ray:()=>null};
  const state={gesture:{update:()=>({point:[0,1,-.09],pressed:false})}};
  const full=readInput(frame,null,space,key,state);
  assert.equal(full.tips.length,5);
  assert.deepEqual(full.tips[2],points['ring-finger-tip']);
  assert.equal(full.tipRadii[2],.013);assert.equal(full.tips[1],undefined);
  close(full.palm.radius,.0231);
  estimate='pinky-finger-phalanx-proximal';
  assert.equal(readInput(frame,null,space,key,state).palm,null);
  estimate='ring-finger-tip';
  const hidden=readInput(frame,null,space,key,state);
  assert.equal(hidden.tips[2],undefined);assert.equal(hidden.tipRadii[2],undefined);
  assert.deepEqual(hidden.tips[4],points['thumb-tip']);
});

test('grip pressure and trigger pressure animate different fingers without moving the input point',()=>{
  const key=pad('right');
  const frame={getPose:k=>at(k.grip ? .2 : .4)};
  const space={point:p=>[p.x,p.y,p.z],orientation:q=>q,ray:t=>t.position.x};
  key.gamepad.buttons[0].value=.36;
  key.gamepad.buttons[1].value=.8;
  const a=readInput(frame,null,space,key,{});
  assert.deepEqual([a.trigger,a.squeeze,a.pressed,a.ray],[.36,.8,false,.4]);
  assert.deepEqual(a.point,[.2,1,-1.22]);
  key.gamepad=null;
  const b=readInput(frame,null,space,key,{squeeze:true,pulse:true});
  assert.deepEqual([b.trigger,b.squeeze,b.pressed],[0,1,true]);
});

test('unlabelled tracked pads accept a full analogue squeeze but not a stick click or partial travel',()=>{
  const key=pad('right'),buttons=key.gamepad.buttons;
  const frame={getPose:()=>at(.2)},space={point:p=>[p.x,p.y,p.z],orientation:q=>q,ray:()=>null};
  key.gamepad.mapping='';
  const read=()=>readInput(frame,null,space,key,{}).pressed;
  buttons.push({pressed:true,value:1});
  buttons[1].value=.78;assert.equal(read(),false);
  buttons[1].value=1;assert.equal(read(),true);
  key.gamepad.connected=false;assert.equal(read(),false);
  key.gamepad.connected=true;key.gamepad.mapping='standard';assert.equal(read(),false);
});

for(const kind of ['select','squeeze'])test('a controller can hold and release through '+kind+' events alone',async t=>{
  const d=device(t,{input:'pad'}),left=pad('left');
  left.gamepad=null;
  d.session.inputSources=[left];await d.enter();
  const tick=()=>{d.advance(16);d.frame({getPose:()=>at(0)});};
  const event=edge=>d.session.dispatchEvent(Object.assign(new Event(kind+edge),{inputSource:left}));
  tick();event('start');tick();tick();event('end');tick();
  assert.deepEqual(d.events.slice(-3),['down','move','up']);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/按键有 .*抓腕 1/);
});

test('lost grip retains an aim hand but cancels contact until a release and new press',async t=>{
  const d=device(t,{input:'pad'}),left=pad('left'),trigger=left.gamepad.buttons[0];
  await d.enter();
  assert.deepEqual(d.session.requested,{optionalFeatures:['local-floor']});
  d.session.inputSources=[left,bare('right')];
  let lost=false,estimated=false;
  const tick=()=>d.frame({getPose:k=>k.grip&&lost?null:at(0,1,-1.22,estimated),getJointPose:()=>at(.2)});
  tick();trigger.pressed=true;tick();
  assert.equal(d.events.at(-1),'down');
  assert.equal(d.object('hand-right').visible,false);
  lost=true;tick();
  assert.equal(d.events.at(-1),'cancel');
  assert.equal(d.object('hand-left').visible,true);
  assert.ok(!d.object('ray-left'));
  lost=false;tick();estimated=true;tick();estimated=false;tick();
  assert.equal(d.events.filter(n=>n==='down').length,1);
  trigger.pressed=false;tick();trigger.pressed=true;tick();
  assert.equal(d.events.filter(n=>n==='down').length,2);
  await d.session.end();
});

test('hands-only requests joints and waits for an actual hand before showing one',async t=>{
  const d=device(t,{input:'hands'});
  await d.enter();
  assert.deepEqual(d.session.requested.requiredFeatures,['hand-tracking']);
  d.session.inputSources=[pad('left')];
  d.frame({getPose:()=>at(.2)});
  d.advance(1600);d.frame({getPose:()=>at(.2)});
  assert.equal(d.object('hand-left').visible,false);
  assert.equal(d.object('hand-hint').visible,true);
  const right=bare('right');
  d.session.inputSources.push(right);
  let gap=.08,missing=false,emulated=false;
  const tick=()=>d.frame({getJointPose:({name})=>missing&&name==='thumb-tip'?null:
    at(name==='thumb-tip'?gap:0,1,-1.22,emulated)});
  tick();
  assert.equal(d.object('hand-hint').visible,false);
  assert.equal(d.object('hand-right').visible,true);
  assert.ok(!d.object('ray-right'));
  gap=.01;tick();assert.equal(d.events.at(-1),'down');
  missing=true;tick();assert.equal(d.events.at(-1),'cancel');
  missing=false;tick();assert.equal(d.events.filter(n=>n==='down').length,1);
  gap=.08;tick();emulated=true;gap=.01;tick();emulated=false;tick();
  assert.equal(d.events.filter(n=>n==='down').length,1);
  gap=.08;tick();gap=.01;tick();
  assert.equal(d.events.filter(n=>n==='down').length,2);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/虚拟手 1 · 关节追踪 1 · 握把 0/);
});

for(const loss of ['occlusion','estimated tips','reset'])test('pinch hysteresis survives '+loss+' until a tracked release',async t=>{
  const d=device(t),hand=bare('left');
  await d.enter();
  d.session.inputSources=[hand];
  const tick=(gap,estimated=false)=>{
    d.advance(16);
    d.frame({getJointPose:({name})=>name==='thumb-tip'&&gap===null?null:
      at(name==='thumb-tip'?gap:0,1,-1.22,estimated)});
  };
  const grabs=()=>d.events.filter(e=>e==='down').length;
  tick(.06);tick(.012);
  assert.equal(grabs(),1);
  if(loss==='reset')d.ref.dispatchEvent(new Event('reset'));
  else if(loss==='occlusion')tick(null);
  else tick(.06,true);
  // 30 mm is in the hysteresis band: it is not a release of a closed pinch.
  tick(.030);tick(.012);
  assert.equal(grabs(),1);
  tick(.045);tick(.012);
  assert.equal(grabs(),2);
  await d.session.end();
});

test('duplicate sources share a single hand, keep a held contact and prefer joints after release',async t=>{
  const d=device(t),left=pad('left'),trigger=left.gamepad.buttons[0];
  await d.enter();
  d.session.inputSources=[left];
  const tick=()=>d.frame({getPose:()=>at(0),getJointPose:({name})=>at(name==='thumb-tip' ? .5 : .4)});
  tick();trigger.pressed=true;tick();
  d.session.inputSources.unshift(bare('left'));
  tick();
  assert.equal(d.events.at(-1),'move');
  assert.ok(!d.object('tip-left'));
  trigger.pressed=false;tick();assert.equal(d.events.at(-1),'up');
  tick();assert.ok(!d.object('tip-left'));
  samePoint(d.object('hand-left').children[0].position.toArray(),[.45,1,0]);
  assert.equal(d.object('hand-left').visible,true);
  assert.equal(d.object('hand-right').visible,false);
  trigger.pressed=true;tick();
  d.session.inputSources=[left];tick();
  assert.equal(d.events.filter(n=>n==='down').length,1);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/虚拟手 1 · 关节追踪 1 · 握把 1/);
});

for(const loss of ['tracking loss','reset'])test('a held controller cannot take over a pinch after '+loss,async t=>{
  const d=device(t),hand=bare('right'),controller=pad('right');
  await d.enter();
  d.session.inputSources=[hand,controller];
  let gap=.08,missing=false,aim=false;
  const tick=()=>{
    d.advance(16);
    d.frame({getPose:()=>aim?at(0):null,
      getJointPose:({name})=>missing?null:at(name==='thumb-tip'?gap:0)});
  };
  tick();gap=.01;tick();
  assert.equal(d.events.at(-1),'down');
  if(loss==='reset')d.ref.dispatchEvent(new Event('reset'));
  missing=true;tick();
  assert.equal(d.events.at(-1),loss==='reset'?'suspend':'cancel');
  aim=true;controller.gamepad.buttons[0].pressed=true;
  tick();tick();
  assert.equal(d.object('hand-right').visible,true);
  assert.equal(d.events.filter(e=>e==='down').length,1);
  controller.gamepad.buttons[0].pressed=false;tick();
  controller.gamepad.buttons[0].pressed=true;tick();
  assert.equal(d.events.filter(e=>e==='down').length,2);
  await d.session.end();
});

for(const side of ['left','right'])test('losing the '+side+' grip cannot transfer a pin to an already closed hand',async t=>{
  const wrists={leftHand:[-.2,1,0],rightHand:[.2,1,0]};
  const d=device(t,{wrists}),{left,right}=sticks(d);
  const lost=side==='left'?left:right,other=lost===left?right:left;
  const x=lost.gripSpace.x;
  let gap=.01,missing=false,dy=0;
  const tick=()=>{
    d.advance(16);
    d.frame({getPose:k=>missing&&k===lost.gripSpace?null:at(k.x,k.x===x?1:1+dy),
      getJointPose:({name})=>missing?at(name==='thumb-tip'?x+gap:x):null});
    return d.commands.splice(0);
  };
  d.session.inputSources.unshift(bare(side));
  await d.enter();tick();
  left.gamepad.buttons[0].pressed=right.gamepad.buttons[0].pressed=true;
  assert.equal(tick().filter(([op])=>op==='pin').length,2);
  // Both sources stay registered. The first usable pinch coincides with loss of grip.
  missing=true;dy=.03;
  const drop=tick();
  assert.deepEqual(drop.filter(([op])=>op==='unpin'),[['unpin',side+'Hand']]);
  assert.deepEqual(drop.filter(([op])=>op==='pin'),[['pin',other.handedness+'Hand',[other.gripSpace.x,1.03,0]]]);
  assert.equal(d.object('hand-'+side).visible,true);
  assert.ok(!d.object('ray-'+side));
  assert.deepEqual(tick(),[]);
  gap=.08;tick();gap=.01;
  assert.deepEqual(tick(),[['pin',side+'Hand',wrists[side+'Hand']]]);
  await d.session.end();
});

test('valid views keep drawing through estimated tracking and overlays, without ghost grabs',async t=>{
  const d=device(t);
  await d.enter();
  assert.equal(d.manager.preferWebGLLayer,true);
  assert.equal(d.manager.space,'local-floor');
  assert.equal(d.manager.scale,.72);
  assert.deepEqual(d.frame({estimated:true,y:0}).observer,[0,1.58,1.22]);
  assert.deepEqual(d.frame().observer,[0,1.6,1.22]);
  d.session.inputSources=[{targetRaySpace:{}}];
  for(let i=0;i<72;i++)assert.ok(d.frame({estimated:true}));
  assert.ok(d.frame({visibility:'visible-blurred'}));
  assert.deepEqual(d.events,['suspend']);
  assert.equal(d.frame({visibility:'hidden'}),null);
  d.advance(9000);
  assert.equal(d.xr.active,true);
  d.session.inputSources=[];
  assert.ok(d.frame());
  await d.session.end();
  assert.equal(d.xr.active,false);
  assert.match(d.controls.xrReport.textContent,/2 眼 · 网页提交 76 帧 · 估算定位 73 帧/);
});

test('missing first view exits, reports the failure and permits another session',async t=>{
  const d=device(t,{floor:false,compatibility:false});
  await d.enter();
  assert.equal(d.manager.preferWebGLLayer,false);
  assert.equal(d.manager.space,'local');
  assert.equal(d.frame({valid:false}),null);
  d.advance(9000);
  await Promise.resolve();
  assert.equal(d.xr.active,false);
  assert.equal(d.manager.enabled,false);
  assert.equal(d.controls.xr.disabled,false);
  assert.match(d.controls.xrNote.textContent,/首帧/);
  await d.enter();
  assert.equal(d.controls.xrNote.hidden,true);
  assert.deepEqual(d.frame({y:0}).observer,[0,1.58,1.22]);
  d.advance(9000);
  await Promise.resolve();
  assert.equal(d.xr.active,false);
  assert.match(d.controls.xrNote.textContent,/中断/);
});

for(const direct of [true,false])test('a late reference cannot replace the next '+(direct?'direct':'managed')+' session',async t=>{
  const d=device(t,{direct});
  const gate=Promise.withResolvers(),waiting=Promise.withResolvers();
  let firstFloor=true;
  const previous=Object.assign(new EventTarget(),d.session,{
    async requestReferenceSpace(type){
      if(direct&&type==='local-floor')throw Error('no floor');
      if(!direct&&firstFloor){firstFloor=false;return new EventTarget();}
      waiting.resolve();
      return gate.promise;
    }
  });
  // Three shares one layer and one default reference across sessions.
  let pending=0,peak=0;
  d.manager.setSession=async session=>{
    peak=Math.max(peak,++pending);
    d.manager.defaultRef=await session.requestReferenceSpace(d.manager.space);
    pending--;
  };
  const sessions=[previous,d.session];
  navigator.xr.requestSession=async()=>sessions.shift();
  const first=d.enter();
  await waiting.promise;
  await previous.end();
  const next=d.enter();
  if(direct)await next;
  else await new Promise(resolve=>setImmediate(resolve));
  gate.resolve(new EventTarget());
  await Promise.all([first,next]);
  assert.equal(d.xr.active,true);
  assert.equal(peak,direct?0:1);
  let used;
  d.xr.frame(1,{session:d.session,getViewerPose(ref){used=ref;return null;}});
  assert.equal(used,d.ref);
  if(!direct)assert.equal(d.manager.getReferenceSpace(),d.ref);
  await d.session.end();
});

test('ending during setup cannot unlock another pending VR request',async t=>{
  const d=device(t),pending=Promise.withResolvers(),permission=Promise.withResolvers();
  const waiting=Promise.withResolvers();
  const previous=Object.assign(new EventTarget(),d.session,{
    requestReferenceSpace(){waiting.resolve();return pending.promise;}
  });
  let requests=0;
  navigator.xr.requestSession=async()=>++requests===1?previous:permission.promise;
  const first=d.enter();
  await waiting.promise;
  await previous.end();
  const next=d.enter();
  pending.resolve(new EventTarget());
  await first;
  assert.equal(d.xr.starting,true);
  assert.equal(d.controls.xr.disabled,true);
  d.enter();
  assert.equal(requests,2);
  permission.resolve(d.session);
  await next;
  assert.equal(d.xr.active,true);
  await d.session.end();
});

test('a delayed end after startup timeout cannot admit a second session',async t=>{
  const d=device(t),floor=Promise.withResolvers(),waiting=Promise.withResolvers();
  let requests=0,ends=0;
  navigator.xr.requestSession=async()=>{requests++;return d.session;};
  d.session.requestReferenceSpace=()=>{waiting.resolve();return floor.promise;};
  d.session.end=async()=>{ends++;};
  const first=d.enter();
  await waiting.promise;
  d.advance(9000);
  assert.equal(ends,1);
  floor.resolve(d.ref);
  await first;
  assert.equal(d.xr.active,false);
  await d.enter();
  assert.equal(requests,1);
  assert.equal(ends,1);
  assert.equal(d.controls.xr.disabled,true);
  d.session.dispatchEvent(new Event('end'));
  await Promise.resolve();
  assert.equal(d.controls.xr.disabled,false);
});

test('a rejected exit can be retried without requesting another session',async t=>{
  const d=device(t);
  await d.enter();
  const end=d.session.end.bind(d.session);
  d.session.end=async()=>{throw Error('exit rejected');};
  d.xr.end();
  await Promise.resolve();
  assert.equal(d.xr.active,true);
  assert.equal(d.controls.xr.disabled,false);
  d.session.end=end;
  await d.enter();
  assert.equal(d.xr.active,false);
});

test('only the first session is timed, including when frames arrive normally',async t=>{
  const d=device(t,{trial:true});
  await d.enter();
  assert.ok(d.frame());
  d.advance(4000);assert.ok(d.frame());
  d.advance(4000);await Promise.resolve();
  assert.equal(d.xr.active,false);
  assert.match(d.controls.xrNote.textContent,/再次进入不限时/);
  await d.enter();
  for(let i=0;i<4;i++){d.advance(3000);assert.ok(d.frame());}
  assert.equal(d.xr.active,true);
  await d.session.end();
});

test('home and timed VR select the native path even with a desktop user agent',async()=>{
  const yes={isSessionSupported:async type=>type==='immersive-vr'};
  const no={isSessionSupported:async()=>false};
  for(const search of ['','?xr=direct','?xr=try','?xr=try&aa=1','?xr=compat']){
    const profile=xrProfile(search,true);
    assert.equal(profile.direct,true);
    assert.equal(await compactCanvas(profile,yes,'Desktop Browser'),true);
    assert.equal(await compactCanvas(profile,yes,'PICO 4'),true);
    assert.equal(profile.smooth,!['?xr=try','?xr=compat'].includes(search));
  }
  assert.equal(await compactCanvas(xrProfile('',true),no,'Desktop Browser'),false);
  assert.equal(await compactCanvas(xrProfile('',false),null,'Desktop Browser'),false);
  assert.equal(xrProfile('?xr=legacy',true).direct,false);
  assert.equal(xrProfile('?xr=standard',true).direct,false);
});

function surface(samples=0){
  const fb={},draws=[];
  let bound=null,port,clears=0,reads=0;
  const gl={
    SAMPLES:4,getContextAttributes:()=>({xrCompatible:true}),
    FRAMEBUFFER:1,FRAMEBUFFER_COMPLETE:2,FRAMEBUFFER_BINDING:3,NO_ERROR:0,
    bindFramebuffer(type,target){bound=target;},
    getParameter(type){return type===this.SAMPLES?samples:bound;},checkFramebufferStatus(){return 2;},getError(){return 0;},
    clear(){assert.equal(bound,fb);clears++;},
    readPixels(x,y,w,h,fmt,type,pixel){assert.equal(bound,fb);reads++;pixel.set([255,163,79,255]);},
    clearColor(){},colorMask(){},depthMask(){},disable(){},enable(){},scissor(){},flush(){}
  };
  const renderer={autoClear:true,getContext:()=>gl,getPixelRatio:()=>1.75,getClearColor(){},
    getClearAlpha:()=>0,getViewport(){},getScissor(){},getScissorTest:()=>false,setRenderTarget(){},
    setScissor(){},setScissorTest(){},resetState(){},setClearColor(){},setAnimationLoop(){},
    setViewport(...v){port=v.map(n=>Math.round(n*1.75));},
    render(world,eye){
      assert.equal(bound,fb);assert.equal(this.autoClear,false);
      eye.updateMatrixWorld();
      draws.push({port,position:eye.matrixWorld.elements.slice(12,15),projection:eye.projectionMatrix.elements[8]});
    }};
  return {renderer,gl,fb,draws,counts:()=>({clears,reads,bound})};
}

function directFixture(t,{smooth=false,samples=0,rejectAA=false,subject}={}){
  const {renderer,gl,fb,draws,counts}=surface(samples);
  const frames=[],rig=new Group();
  rig.position.set(1,2,3);rig.rotation.y=Math.PI/2;
  const session={requests:[],requestAnimationFrame(cb){frames.push(cb);},updateRenderState(s){this.layer=s.baseLayer;}};
  const old=Object.getOwnPropertyDescriptor(globalThis,'XRWebGLLayer');
  globalThis.XRWebGLLayer=class{
    constructor(s,g,options){
      assert.equal(s,session);assert.equal(g,gl);assert.equal(options.alpha,false);
      session.requests.push(options.antialias);
      if(options.antialias&&rejectAA)throw new Error('no multisampling');
      this.antialias=options.antialias;
      this.framebuffer=fb;this.framebufferWidth=928;this.framebufferHeight=416;
    }
    getViewport(v){return v.port;}
  };
  t.after(()=>old?Object.defineProperty(globalThis,'XRWebGLLayer',old):delete globalThis.XRWebGLLayer);
  const display=directDisplay(renderer,session,rig,{smooth,subject}),world=new Scene();
  const viewer={views:[1,-1].map((sign,i)=>{
    const proj=new Matrix4().toArray();proj[8]=sign*.05;
    return {projectionMatrix:proj,transform:{matrix:new Matrix4().makeTranslation(sign*.03,0,0).toArray()},
      port:{x:i?12:488,y:8,width:400,height:400}};
  })};
  let ticks=0;
  display.start(now=>{if(display.prepare(now,viewer)){ticks++;display.renderEyes(world);}});
  return {display,gl,renderer,session,draws,step:time=>frames.shift()(time,{session}),
    counts:()=>({ticks,...counts()})};
}

test('native output follows asymmetric eye ports in physical pixels and does one scene step',t=>{
  const d=directFixture(t);
  d.step(0);
  assert.deepEqual(d.counts(),{ticks:0,clears:3,reads:2,bound:null});
  d.step(700);
  assert.deepEqual(d.counts(),{ticks:1,clears:4,reads:4,bound:null});
  assert.deepEqual(d.draws,[
    {port:[488,8,400,400],position:[1,2,2.97],projection:.05},
    {port:[12,8,400,400],position:[1,2,3.03],projection:-.05}
  ]);
  assert.match(d.display.report(),/色带 2\/2 · 场景亮点 2\/2/);
  d.step(720);
  assert.equal(d.counts().reads,4);
  d.display.dispose();d.step(740);
  assert.equal(d.counts().ticks,2);
  assert.equal(d.renderer.autoClear,true);
});

test('two views and a colour cue are not a scene, nor is a failed second eye',t=>{
  const d=directFixture(t);
  let flushes=0;
  d.gl.flush=()=>{flushes++;};
  d.step(25);d.step(674);
  assert.equal(d.counts().ticks,0);
  assert.equal(flushes,2);
  assert.equal(d.draws.length,0);
  assert.match(d.display.report(),/色带 2\/2 · 场景亮点 未测/);
  const render=d.renderer.render.bind(d.renderer);
  d.renderer.render=(world,eye)=>{
    if(d.draws.length)throw Error('second eye lost');
    render(world,eye);
  };
  assert.throws(()=>d.step(675),/second eye lost/);
  assert.equal(d.counts().ticks,1);
  assert.equal(d.draws.length,1);
  assert.equal(flushes,2);
  assert.equal(d.counts().bound,null);
  assert.match(d.display.report(),/场景亮点 未测/);
  d.display.dispose();
  assert.equal(d.renderer.autoClear,true);
});

test('a missing second viewport rejects the whole frame before painting the first eye',t=>{
  const d=directFixture(t);
  d.step(0);
  d.session.layer.getViewport=v=>v.port.x===12?{...v.port,width:0}:v.port;
  assert.throws(()=>d.step(650),/无有效眼区/);
  assert.equal(d.draws.length,0);
  assert.equal(d.counts().bound,null);
  assert.match(d.display.report(),/无有效眼区/);
  d.display.dispose();
});

test('failure to read an opaque surface does not prevent either eye from rendering',t=>{
  const d=directFixture(t);
  d.gl.readPixels=()=>{throw Error('readback not supported');};
  d.step(0);d.step(700);
  assert.equal(d.draws.length,2);
  assert.match(d.display.report(),/色带 不可读 · 场景亮点 不可读/);
  d.display.dispose();
});

test('an invalid or missing headset framebuffer cannot count as a rendered scene',t=>{
  const d=directFixture(t);
  d.step(0);
  d.gl.checkFramebufferStatus=()=>0;
  assert.throws(()=>d.step(700),/缓冲区未就绪/);
  assert.equal(d.counts().bound,null);
  d.session.layer.framebuffer=null;
  assert.throws(()=>d.step(720),/无头显缓冲区/);
  assert.equal(d.draws.length,0);
  d.display.dispose();
});

test('headset AA uses coverage only for cutouts and restores the original desktop materials',t=>{
  const mask={isMToonMaterial:true,alphaTest:.5,map:{},transparent:false,alphaToCoverage:false};
  const blend={...mask,transparent:true};
  const ink={isMToonMaterial:true,isOutline:true,outlineWidthMode:'worldCoordinates',outlineWidthFactor:.00075};
  const subject={group:{traverse(fn){fn({isMesh:true,material:[ink,mask,blend,mask]});}},point:()=>[0,2,3]};
  const d=directFixture(t,{smooth:true,samples:4,subject});
  d.step(0);d.step(700);
  assert.deepEqual(d.session.requests,[true]);
  assert.equal(d.counts().reads,0);
  assert.equal(d.draws.length,2);
  assert.equal(mask.alphaToCoverage,true);
  assert.equal(blend.alphaToCoverage,false);
  assert.equal(ink.outlineWidthFactor,.00075*2.4);
  assert.match(d.display.report(),/MSAA ×4/);
  subject.point=()=>[.93,2,3];
  d.step(720);
  assert.equal(ink.outlineWidthFactor,.00075);
  d.display.dispose();
  assert.equal(mask.alphaToCoverage,false);
  assert.equal(ink.outlineWidthFactor,.00075);
});

test('an unsupported AA request retries the original opaque layer without losing a scene step',t=>{
  const d=directFixture(t,{smooth:true,rejectAA:true});
  d.step(0);d.step(700);
  assert.deepEqual(d.session.requests,[true,false]);
  assert.equal(d.counts().ticks,1);
  assert.equal(d.draws.length,2);
  assert.match(d.display.report(),/单采样/);
  d.display.dispose();
});

test('write-only XR layer keeps both eyes if the optional GPU copy fails',t=>{
  const d=directFixture(t,{smooth:true,rejectAA:true});
  let attempts=0;
  d.renderer.copyFramebufferToTexture=()=>{attempts++;throw new Error('write only');};
  d.step(0);d.step(700);d.step(720);
  assert.equal(attempts,1);
  assert.equal(d.draws.length,4);
  assert.equal(d.counts().bound,null);
  assert.match(d.display.report(),/单采样/);
  d.display.dispose();
});

for(const failAt of [2,3])test('copy '+failAt+' failing silently cannot overlay an earlier eye',t=>{
  const d=directFixture(t,{smooth:true,rejectAA:true});
  const render=d.renderer.render.bind(d.renderer),overlays=[];
  let error=0,copies=0,scene=0,texture;
  d.gl.getError=()=>{const code=error;error=0;return code;};
  d.renderer.copyFramebufferToTexture=()=>{
    if(++copies===failAt)error=0x502; // INVALID_OPERATION leaves the previous texture intact.
    else texture=scene;
  };
  d.renderer.render=(object,camera)=>{
    render(object,camera);
    if(object.isScene)scene++;
    else overlays.push([scene,texture]);
  };
  d.step(0);d.step(650);d.step(664);
  assert.equal(scene,4);
  assert.deepEqual(overlays,failAt===2?[[1,1]]:[[1,1],[2,2]]);
  assert.equal(copies,failAt);
  assert.match(d.display.report(),/单采样.*GL 0x502/);
  assert.equal(d.counts().bound,null);
  d.display.dispose();
});

test('filter fallback does not swallow a fatal WebGL error',t=>{
  const d=directFixture(t,{smooth:true,rejectAA:true});
  d.gl.OUT_OF_MEMORY=0x505;
  let error=0;
  d.gl.getError=()=>{const code=error;error=0;return code;};
  d.renderer.copyFramebufferToTexture=()=>{error=d.gl.OUT_OF_MEMORY;};
  d.step(0);
  assert.throws(()=>d.step(650),/GL 0x505/);
  assert.equal(d.counts().bound,null);
  d.display.dispose();
});

const sleeveBones={
  leftHand:[-.28,.95,0],rightHand:[.28,.95,0],leftShoulder:[-.23,1.4,0],rightShoulder:[.23,1.4,0],
  leftElbow:[-.26,1.18,0],rightElbow:[.26,1.18,0]
};
for(const slot of [0,1])for(const route of ['event','button','analog'])
test('controller shoulder grip and release via '+(slot?'squeeze':'index trigger')+' '+route,async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones}),key=pad('right');
  if(route==='event')key.gamepad=null;
  if(route==='analog')key.gamepad.mapping='';
  const set=on=>{
    if(route==='event')d.session.dispatchEvent(Object.assign(new Event((slot?'squeeze':'select')+(on?'start':'end')),{inputSource:key}));
    else key.gamepad.buttons[slot]={pressed:route==='button'&&on,value:on?(route==='button'?.2:.64):0};
  };
  d.session.inputSources=[key];await d.enter();
  const band=d.object('contact-right');
  const tick=z=>{
    d.advance(16);
    d.frame({getPose:k=>k.grip?at(.23,1.4,z-1.22):at(1)});
    d.xr.fitHands();
  };
  tick(.36);assert.ok(!band.visible);
  tick(.075);assert.ok(band.visible);
  assert.equal(band.material.color.getHex(),0x34dbc6);
  set(true);tick(.074);
  assert.equal(d.xr.view.hit?.part,'rightShoulder');
  assert.equal(d.xr.view.hit?.directGrip,true);
  assert.equal(band.material.color.getHex(),0xffb343);
  tick(.24);assert.ok(band.visible);
  if(route==='analog'){
    key.gamepad.buttons[slot].value=.38;
    tick(.25);assert.ok(band.visible);
  }
  set(false);tick(.24);
  assert.ok(!band.visible);
  assert.equal(d.events.at(-1),'up');
  await d.session.end();
  const report=d.controls.xrReport.textContent;
  assert.match(report,/有效手 1 · 近触 1 · 轻触 1 · 抓腕 0/);
  assert.match(report,slot?/握键有 · 肩臂已抓住/:/握键无 · 肩臂已抓住/);
  if(!slot)assert.match(report,/扳机已抓住肩臂/);
  assert.doesNotMatch(report,/离肩臂最近/);
});

test('two working controllers out of reach report clearance and no interaction',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones});
  const a=pad('right'),b=pad('left');d.session.inputSources=[a,b];
  await d.enter();
  for(let i=0;i<5;i++){
    d.advance(16);a.gamepad.buttons[1].pressed=i===2;
    d.frame({getPose:k=>k.grip?at(k.x,1.4,.46-1.22):at(1)});
    d.xr.fitHands();
    assert.ok(!d.object('contact-left').visible&&!d.object('contact-right').visible);
  }
  assert.ok(!d.events.includes('down'));
  await d.session.end();
  const report=d.controls.xrReport.textContent;
  assert.match(report,/有效手 2 · 近触 0 · 轻触 0 · 抓腕 0/);
  assert.match(report,/握键有 · 肩臂未接触 · 离肩臂最近约 [1-9][0-9] cm/);
});

test('a second, distant controller cannot report a miss while the first holds a wrist',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones}),a=pad('right'),b=pad('left');
  d.session.inputSources=[a,b];await d.enter();
  for(let i=0;i<4;i++){
    a.gamepad.buttons[1].pressed=i>0;
    d.advance(16);
    d.frame({getPose:k=>k===a.gripSpace?at(.28,.95,-1.22):at(-.8,.84,-.62)});
    d.xr.fitHands();
  }
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/近触 1 · 轻触 0 · 抓腕 1/);
  assert.doesNotMatch(d.controls.xrReport.textContent,/离肩臂最近/);
});

// Some browsers mark the viewer and both controller poses as emulated for
// the entire session. The visible hands must still reach the interaction.
for(const input of ['pad','auto'])test('estimated viewer and grips use both visible hands after walking and turning in '+input,async t=>{
  const d=device(t,{input,wrists:sleeveBones});
  await d.enter();
  const {l,r,right}=sticks(d);
  let point=[.65,1,-.17];
  const tick=(ms=16)=>{
    d.advance(ms);
    d.frame({estimated:true,y:0,getPose:k=>k===right.gripSpace?at(...point,true):at(k.x<0?-.68:.68,-.4,-.17,true)});
    d.xr.fitHands();
  };
  tick();tick();
  for(const direction of [1,-1]){
    l[3]=direction;
    for(let i=0;i<22;i++)tick(50);
    tick(1000*.02125/1.05);l[3]=0;
  }
  for(const direction of [1,-1]){
    r[2]=direction;
    for(let i=0;i<4;i++)tick(50);
    tick(1000/60);r[2]=0;
  }
  l[3]=-1;for(let i=0;i<11;i++)tick(50);l[3]=0;
  point=[.23,1.4-1.58,.075-1.22+.5775];tick();
  const band=d.object('contact-right');
  assert.equal(d.xr.view.hit?.zone,'shoulder');
  assert.ok(band.visible);assert.equal(band.material.color.getHex(),0x34dbc6);
  right.gamepad.buttons[1].pressed=true;tick();
  assert.equal(d.xr.view.hit?.directGrip,true);
  assert.equal(band.material.color.getHex(),0xffb343);
  point[2]+=.12;tick();
  assert.equal(d.events.at(-1),'move');
  close(d.depth.at(-1),-.12);
  right.gamepad.buttons[1].pressed=false;tick();
  assert.equal(d.events.at(-1),'up');
  await d.session.end();
  const report=d.controls.xrReport.textContent;
  assert.match(report,/虚拟手 2 · 关节追踪 0 · 握把 2 · 指向 2 · 输入源 2 · 按键有 · 有效手 2 · 近触 1 · 轻触 1 · 抓腕 0/);
  assert.match(report,/握键有 · 肩臂已抓住/);
  assert.match(report,/振动无接口 · 头显仅估算定位 · 摇杆轴 4\/4 · 行走 2\.93 m · 转向 26°/);
  assert.match(report,/估算握把启用 2/);
});

test('an estimated controller can hold one wrist and touch hair with the other, but never grab by pointing',async t=>{
  const pose={...sleeveBones,head:[0,1.5,0]};
  const d=device(t,{input:'pad',wrists:pose});
  await d.enter();
  const {left,right}=sticks(d);
  const button=left.gamepad.buttons[1];
  let reach=false;
  const tick=()=>{
    d.advance(16);
    d.frame({estimated:true,y:1.58,getPose:k=>{
      if(!k.grip)return at(-.28,.95,-.12,true);
      if(!reach)return at(k.x<0?-.7:.7,.85,-.22,true);
      return k===left.gripSpace?at(-.28,.95,-1.22,true):at(0,1.56,.2-1.22,true);
    }});
    d.xr.fitHands();
  };
  tick();button.pressed=true;tick();tick();
  assert.ok(!d.events.includes('down'));
  button.pressed=false;tick();reach=true;tick();
  button.pressed=true;tick();tick();
  assert.equal(d.xr.view.hit?.part,'leftHand');
  assert.equal(d.xr.view.touches[0]?.hand,'right');
  assert.equal(d.xr.view.touches[0]?.zone,'hair');
  assert.equal(d.object('contact-left').material.color.getHex(),0xffb343);
  assert.ok(d.object('contact-right').visible);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/有效手 2 · 近触 2 · 轻触 1 · 抓腕 1 · 牵手摸头/);
});

test('estimated grips stay disarmed through loss, overlay and return to measured tracking until release',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones});
  await d.enter();
  const {left}=sticks(d),button=left.gamepad.buttons[1];
  let estimated=true,gripEstimated=true,missing=false;
  const tick=(visibility='visible')=>{
    d.advance(16);
    d.frame({estimated,y:1.58,visibility,getPose:k=>k.x>0||k.grip&&missing?null:at(-.28,.95,-1.22,gripEstimated)});
    d.xr.fitHands();
  };
  const count=()=>d.events.filter(e=>e==='down').length;
  const press=()=>{button.pressed=false;tick();button.pressed=true;tick();};
  tick();press();assert.equal(count(),1);
  missing=true;tick();assert.ok(!d.object('contact-left').visible);
  missing=false;tick();tick();assert.equal(count(),1);
  press();assert.equal(count(),2);
  tick('visible-blurred');tick();tick();assert.equal(count(),2);
  press();assert.equal(count(),3);
  gripEstimated=false;tick();tick();assert.equal(count(),3);
  assert.ok(!d.object('contact-left').visible);
  press();assert.equal(count(),4);
  gripEstimated=true;tick();tick();assert.equal(count(),4);
  press();assert.equal(count(),5);
  estimated=gripEstimated=false;tick();tick();assert.equal(count(),5);
  press();assert.equal(count(),6);
  await d.session.end();
});

test('two estimated wrist holds lose only the side that changes tracking mode',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones});
  await d.enter();
  const {left,right}=sticks(d);
  let leftEstimated=true,dy=0;
  const tick=()=>{
    d.advance(16);
    d.frame({estimated:true,y:1.58,getPose:k=>k.grip?at(k.x<0?-.28:.28,.95+dy,-1.22,k.x<0?leftEstimated:true):null});
    return d.commands.splice(0);
  };
  tick();left.gamepad.buttons[1].pressed=right.gamepad.buttons[1].pressed=true;
  assert.equal(tick().filter(([op])=>op==='pin').length,2);
  leftEstimated=false;dy=.04;
  const next=tick();
  assert.deepEqual(next.filter(([op])=>op==='unpin'),[['unpin','leftHand']]);
  assert.deepEqual(next.filter(([op])=>op==='pin').map(c=>c[1]),['rightHand']);
  assert.deepEqual(tick(),[]);
  left.gamepad.buttons[1].pressed=false;tick();left.gamepad.buttons[1].pressed=true;
  assert.equal(tick()[0]?.[1],'leftHand');
  await d.session.end();
});

test('missing grip, emulated ray, invalid pose and estimated bare joints cannot enable controller contact',async t=>{
  const d=device(t,{wrists:sleeveBones});
  await d.enter();
  const left=pad('left'),right=bare('right');
  d.session.inputSources=[left,right];
  let grip=null;
  const tick=(estimated=true)=>{
    d.advance(16);
    d.frame({estimated,y:1.58,getPose:k=>k.grip?grip:at(-.28,.95,-1.22,true),
      getJointPose:()=>at(.28,.95,-1.22,true)});
    d.xr.fitHands();
  };
  for(const invalid of [null,{emulatedPosition:true},at(NaN,.95,-1.22,true),at(-.28,.95,Infinity,true),
      {emulatedPosition:true,transform:{...at(-.28).transform,orientation:{x:0,y:0,z:0,w:0}}}]){
    grip=invalid;left.gamepad.buttons[1].pressed=false;tick();
    left.gamepad.buttons[1].pressed=true;tick();
  }
  grip=at(-.28,.95,-1.22,true);left.gamepad.connected=false;tick();tick();
  left.gamepad.connected=true;left.gamepad.buttons[1].pressed=false;tick(false);
  left.gamepad.buttons[1].pressed=true;tick(false);
  assert.ok(!d.events.includes('down'));
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/有效手 0 · 近触 0 · 轻触 0 · 抓腕 0/);
  assert.doesNotMatch(d.controls.xrReport.textContent,/估算握把启用/);
  assert.match(d.controls.xrReport.textContent,/振动未检测.*手柄连接已断开/);
});

test('estimated grips leave the room menu usable and accept squeeze events without gamepad data',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones}),right=pad('right');
  right.gamepad=null;d.session.inputSources=[right];await d.enter();
  let menu=true;
  const tick=()=>{
    d.advance(16);
    d.frame({estimated:true,y:1.58,getPose:k=>k.grip?
      (menu?at(.75,1,-.15,true):at(.23,1.4,.075-1.22,true)):
      (menu?at(-.66,1.42,-.2,true):null)});
  };
  const squeeze=edge=>d.session.dispatchEvent(Object.assign(new Event('squeeze'+edge),{inputSource:right}));
  tick();squeeze('start');tick();squeeze('end');tick();
  assert.deepEqual(d.actions,['wave']);
  menu=false;tick();squeeze('start');tick();
  assert.equal(d.xr.view.hit?.directGrip,true);
  squeeze('end');tick();
  assert.equal(d.events.at(-1),'up');
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/握键有 · 肩臂已抓住.*估算握把启用 1/);
});

test('empty estimated input releases like measured input without suspending the entire scene',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones}),key=pad('left');
  await d.enter();
  const tick=(visible=true)=>{
    d.session.inputSources=visible?[key]:[];
    d.advance(16);d.frame({estimated:true,y:1.58,getPose:()=>at(-.28,.95,-1.22,true)});
    d.xr.fitHands();
  };
  const press=on=>{key.gamepad.buttons[1].pressed=on;tick();};
  tick();press(true);press(false);
  assert.equal(d.events.at(-1),'up');
  tick(false);tick(false);
  assert.equal(d.events.filter(e=>e==='suspend').length,0);
  press(true);assert.equal(d.events.filter(e=>e==='down').length,1);
  press(false);press(true);assert.equal(d.events.at(-1),'down');
  tick(false);tick(false);
  assert.equal(d.events.at(-1),'cancel');
  assert.equal(d.events.filter(e=>e==='cancel').length,1);
  tick();tick();assert.equal(d.events.filter(e=>e==='down').length,2);
  press(false);press(true);assert.equal(d.events.filter(e=>e==='down').length,3);
  d.ref.dispatchEvent(new Event('reset'));
  assert.equal(d.events.at(-1),'suspend');
  await d.session.end();
});

test('open shoulder pressure sends a single step vector and flashes the pushing hand blue',async t=>{
  const d=device(t,{input:'pad',wrists:sleeveBones}),key=pad('right');
  d.session.inputSources=[key];await d.enter();
  const band=d.object('contact-right');
  const tick=z=>{
    d.advance(16);
    const observer=d.frame({getPose:k=>k.grip?at(.23,1.4,z-1.22):at(1)});
    d.xr.fitHands();
    return observer.push;
  };
  tick(.36);
  for(let n=0;n<4;n++)assert.equal(tick(.16-n*.01),undefined);
  assert.equal(band.material.color.getHex(),0x34dbc6);
  let count=0;
  for(let n=4;n<=13;n++){
    const force=tick(.16-n*.01);
    if(!force)continue;
    count++;
    assert.ok(force[2]<0&&force[1]===0&&Math.hypot(...force)<=9.5);
    assert.equal(band.material.color.getHex(),0x4294ff);
    assert.equal(d.xr.pushing,true);
  }
  assert.ok(count>=3);
  for(let i=0;i<8;i++)assert.equal(tick(.03),undefined);
  assert.equal(d.xr.pushing,false);
  assert.equal(band.material.color.getHex(),0x34dbc6);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/已推动/);
  assert.doesNotMatch(d.controls.xrReport.textContent,/已抓住/);
});

function heightKeys(d){
  const {right,left,r,l}=sticks(d);
  for(const key of [left,right])for(const i of [4,5])key.gamepad.buttons[i]={pressed:false,value:0};
  const tick=(args={},dt=50)=>{d.advance(dt);return d.frame(args);};
  return {left,right,r,l,down:right.gamepad.buttons[4],up:right.gamepad.buttons[5],tick};
}

test('right B raises and A lowers the eyes and visible hands together without pressing a grip',async t=>{
  const d=device(t,{input:'pad'});await d.enter();
  const {left,up,down,tick,r,l}=heightKeys(d);
  const args={getPose:()=>at(.64,1.19,-.45)};
  const start=tick(args);
  left.gamepad.buttons[4].pressed=true;
  samePoint(tick(args).observer,start.observer);
  up.pressed=true;
  for(let n=1;n<=10;n++){
    const current=tick(args);
    samePoint(current.observer,[0,1.6+n*.03,1.22]);
    samePoint(d.object('hand-right').children[0].position.toArray(),[.64,1.19+n*.03,.77]);
    samePoint(current.view,start.view);
  }
  up.pressed=false;
  samePoint(tick(args).observer,[0,1.9,1.22]);
  down.value=1;r[2]=1;l[3]=-1;
  const moving=tick(args);
  close(moving.observer[1],1.87);close(moving.view[0],-Math.PI/60);
  close(Math.hypot(moving.observer[0],moving.observer[2]-1.22),.0525);
  down.value=r[2]=l[3]=0;
  close(tick({...args,y:1.43}).observer[1],1.70);
  d.ref.dispatchEvent(new Event('reset'));
  close(tick({...args,y:1.43}).observer[1],1.70);
  assert.ok(!d.events.includes('down'));
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/视角升降 A\/B · 高度偏移 \+27 cm/);
});

test('height adjustment is bounded, respects floor recovery and requires release after interruptions',async t=>{
  const d=device(t,{input:'pad'});await d.enter();
  const {right,up,down,tick}=heightKeys(d);
  const args={estimated:true,y:0};
  const y=(dt=50)=>tick(args,dt).observer[1];
  up.pressed=true;close(y(),1.58);close(y(),1.58);
  up.pressed=false;y();up.pressed=true;close(y(),1.61);
  tick({...args,visibility:'visible-blurred'});close(y(),1.61);close(y(),1.61);
  up.pressed=false;y();up.pressed=true;close(y(),1.64);close(y(420),1.64);close(y(),1.64);
  up.pressed=false;y();right.gamepad.connected=false;
  up.pressed=true;y();right.gamepad.connected=true;y();close(y(),1.64);
  up.pressed=false;y();up.pressed=true;
  for(let i=0;i<58;i++)y();
  close(y(),2.70);
  up.pressed=false;down.pressed=true;
  for(let i=0;i<100;i++)y();
  close(y(),.25);
  down.pressed=false;y();up.pressed=true;
  for(let i=0;i<40;i++)y();
  up.pressed=false;close(y(),1.45);
  close(tick({estimated:false,y:1.72}).observer[1],1.59);
  await d.session.end();
});

test('vertical right-stick fallback ignores drift, turns, touchpads and face-button controllers',async t=>{
  const d=device(t,{input:'pad'});await d.enter();
  const {right,r}=sticks(d);
  const tick=()=>{d.advance(50);return d.frame().observer[1];};
  tick();r[1]=-1;r[3]=-.24;close(tick(),1.6);
  r[3]=-1;r[2]=.65;close(tick(),1.6);
  r[2]=0;close(tick(),1.63);
  r[3]=1;close(tick(),1.60);
  for(const i of [4,5])right.gamepad.buttons[i]={pressed:false,value:0};
  r[3]=-1;close(tick(),1.60);close(tick(),1.60);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/视角升降 右摇杆/);
});

test('hands-only mode ignores height keys and stick axes',async t=>{
  const d=device(t,{input:'hands'});await d.enter();
  const {tick,up,r}=heightKeys(d);
  tick();up.pressed=true;r[3]=-1;
  for(let i=0;i<5;i++)samePoint(tick().observer,[0,1.6,1.22]);
  await d.session.end();
});

test('using B and A during a left wrist hold moves the rig without taking over or releasing',async t=>{
  const d=device(t,{input:'pad'});await d.enter();
  const {left,up,down,tick}=heightKeys(d);
  const opts={getPose:k=>k.x<0?at(0):null};
  tick(opts);left.gamepad.buttons[1].pressed=true;tick(opts);
  up.pressed=true;for(let n=0;n<4;n++)tick(opts);
  up.pressed=false;down.pressed=true;for(let n=0;n<4;n++)tick(opts);
  down.pressed=false;
  samePoint(tick(opts).observer,[0,1.6,1.22]);
  assert.equal(d.events.filter(op=>op==='down').length,1);
  assert.ok(!d.events.includes('up')&&!d.events.includes('cancel'));
  left.gamepad.buttons[1].pressed=false;tick(opts);
  assert.equal(d.events.at(-1),'up');
  await d.session.end();
});

test('raised controller hands can wave once, without a ray, a second input event or a grab',async t=>{
  const d=device(t,{input:'pad'}),key=pad('right');
  await d.enter();d.session.inputSources=[key];
  const step=(x,open=true,yaw=0)=>{
    d.advance(80);
    d.frame({estimated:true,yaw,getPose:k=>{
      if(!k.grip)return null;
      const p=at(.32+x,1.51,-.24,true);
      if(open)p.transform.orientation={x:Math.SQRT1_2,y:0,z:0,w:Math.SQRT1_2};
      return p;
    }});
  };
  const wave=[0,.125,-.07,.095,-.114,.061];
  for(const x of wave)step(x,false);
  for(const x of wave)step(0,true,x*7);
  assert.deepEqual(d.actions,[],'turning the head or moving with lowered fingers');
  key.gamepad.buttons[1].pressed=true;
  for(const x of wave)step(x);
  key.gamepad.buttons[1].pressed=false;
  for(let n=0;n<6;n++)step(0);
  assert.deepEqual(d.actions,[],'closing a hand must not wave');
  for(const x of wave)step(x);
  for(const x of wave)step(x);
  assert.deepEqual(d.actions,['wave']);
  assert.ok(!d.events.includes('down'));
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/已识别挥手/);
});

test('a tracked pinch on a sleeve is distinct from a controller squeeze and is lost with the tips',async t=>{
  const rig={leftHand:[.22,1,0],leftShoulder:[.13,1.4,0],leftElbow:[.23,1.12,0],
    rightHand:[-.22,1,0],rightShoulder:[-.13,1.4,0],rightElbow:[-.23,1.12,0],head:[0,1.55,0]};
  const d=device(t,{wrists:rig,input:'hands'}),key=bare('right');
  await d.enter();d.session.inputSources=[key];
  const tick=(gap,lost=false)=>{
    d.advance(17);
    d.frame({getJointPose:({name})=>{
      if(name==='wrist')return at(.20,1.18,-1.03);
      if(name==='index-finger-tip')return at(.18,1.26,-1.18);
      if(name==='thumb-tip')return at(.18+gap,1.26,-1.18,lost);
      return null;
    }});
  };
  tick(.055);tick(.012);
  assert.equal(d.xr.view.hit?.directGrip,true);
  assert.equal(d.xr.view.hit.pinch,true);
  assert.equal(d.xr.view.hit.zone,'upperArm');
  tick(.033);assert.notEqual(d.events.at(-1),'up');
  tick(.015,true);assert.equal(d.events.at(-1),'cancel');
  tick(.015);assert.ok(!d.xr.view.hit?.directGrip);
  tick(.065);tick(.014);assert.equal(d.xr.view.hit?.directGrip,true);
  tick(.065);assert.equal(d.events.at(-1),'up');
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/裸手捏合已抓住肩臂/);
  assert.doesNotMatch(d.controls.xrReport.textContent,/握键有|按键有/);
});

for(const control of ['trigger','squeeze','pinch'])for(const loss of ['late arrival','occlusion','overlay','replacement','stall'])
  test(control+' requires a release before selecting Exit VR after '+loss,async t=>{
    const hand=control==='pinch',make=()=>hand?bare('left'):pad('left');
    const d=device(t,{input:hand?'hands':'pad'});
    let key=make();
    await d.enter();
    const tick=(held,tracked=true,dt=16)=>{
      if(!hand)key.gamepad.buttons[control==='trigger'?0:1].pressed=!!held;
      d.advance(dt);
      // Aim from 75 cm in front of Exit VR, or pinch its surface directly.
      const gap=held==='partial' ? .030 : held ? .012 : .065;
      d.frame({getPose:()=>tracked?at(-.66,1.27,-.35):null,
        getJointPose:({name})=>tracked?at(-.66+(name==='thumb-tip'?gap:0),1.27,-1.10):null});
    };
    if(loss==='late arrival')d.frame();
    d.session.inputSources=[key];
    if(loss!=='late arrival')tick(false);
    if(loss==='overlay')d.frame({visibility:'visible-blurred'});
    if(loss==='overlay'||loss==='occlusion')tick(true,false);
    if(loss==='replacement'){
      const previous=key;
      key=make();d.session.inputSources=[key];
      d.session.dispatchEvent(Object.assign(new Event('inputsourceschange'),{removed:[previous],added:[key]}));
    }
    // A 30 mm gap is still a closed pinch until a tracked release at 38 mm.
    tick(hand?'partial':true,true,loss==='stall'?350:16);tick(true);
    await Promise.resolve();assert.ok(d.xr.active);
    tick(false);tick(true);
    await Promise.resolve();assert.equal(d.xr.active,false);
  });

test('a reconnected pad cannot grab on its first held frame while the other wrist stays active',async t=>{
  const wrists={leftHand:[-.2,1,0],rightHand:[.2,1,0]};
  const d=device(t,{input:'pad',wrists}),{left,right}=sticks(d);
  await d.enter();
  const tick=()=>{d.advance(16);d.frame({getPose:k=>at(k.x)});};
  tick();right.gamepad.buttons[0].pressed=true;tick();
  left.gamepad.connected=false;tick();
  left.gamepad.buttons[1].value=1;left.gamepad.connected=true;tick();tick();
  assert.equal(d.xr.view.hit.part,'rightHand');
  assert.deepEqual(d.commands,[]);
  left.gamepad.buttons[1].value=0;tick();left.gamepad.buttons[1].value=1;tick();
  assert.equal(d.commands.filter(([op])=>op==='pin').length,2);
  await d.session.end();
});
