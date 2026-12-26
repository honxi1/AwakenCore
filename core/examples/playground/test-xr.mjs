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

function device(t,{floor=true,compatibility=true,trial=false,input='auto'}={}){
  const controls={xr:{dataset:{}},xrNote:{},xrReport:{}};
  const body={dataset:{},removeAttribute(){delete this.dataset.immersive;}};
  const ctx={beginPath(){},rect(){},fill(){},fillText(){}};
  const ref=new EventTarget(),events=[];
  const session=Object.assign(new EventTarget(),{
    visibilityState:'visible',inputSources:[],
    async requestReferenceSpace(type){
      if(!floor&&type==='local-floor')throw Error('no floor');
      return ref;
    },
    async end(){this.dispatchEvent(new Event('end'));}
  });
  const manager={
    setFramebufferScaleFactor(n){this.scale=n;},
    setReferenceSpaceType(type){this.space=type;},
    async setSession(){},getReferenceSpace:()=>ref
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
  const stage={world:new Scene(),renderer:{xr:manager},trial,
    compatibility,view:{point:()=>[0,1,0]},shoes:{available:false},resize(){}};
  const depth=[];
  const interaction={interaction:{},depth:delta=>depth.push(delta),handle(e){
    events.push(e.type);
    if(e.type==='down')this.interaction.press={};
    if(['up','cancel','suspend'].includes(e.type))this.interaction.press=null;
  }};
  const xr=setupXR(stage,{restart(){},session:()=>interaction,frame:()=>({})});
  function frame({estimated=false,x=0,y=1.6,z=0,yaw=0,visibility='visible',valid=true,getPose,getJointPose}={}){
    session.visibilityState=visibility;
    const pose={views:[{},{}],emulatedPosition:estimated,
      transform:{position:{x,y,z},orientation:{x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}}};
    const result=xr.frame(now,{session,getViewerPose:()=>valid?pose:null,
      predictedDisplayTime:now,getPose,getJointPose});
    if(result)xr.drawn();
    return result;
  }
  return {session,manager,events,controls,xr,frame,ref,depth,enter:()=>controls.xr.onclick(),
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

test('room-scale walking moves the eye centre, ray and hand together once, even without sticks',async t=>{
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
    assert.equal(d.object('ray-'+side).visible,true);
    assert.equal(d.object('hand-'+side).children[0].position.x,side==='left'?-.2:.2);
  }
  d.session.inputSources=[left];
  d.frame({getPose});
  assert.equal(d.object('hand-right').visible,false);
  assert.equal(d.object('ray-right').visible,false);
  assert.equal(d.object('hand-left').visible,true);
  d.frame({getPose,visibility:'visible-blurred'});
  assert.equal(d.object('hand-left').visible,false);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/虚拟手 2 · 关节追踪 0 · 握把 2 · 射线 2/);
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
  assert.equal(d.object('ray-left').visible,true);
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
  assert.equal(d.object('ray-right').visible,false);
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

test('duplicate sources share a single hand, keep a held contact and prefer joints after release',async t=>{
  const d=device(t),left=pad('left'),trigger=left.gamepad.buttons[0];
  await d.enter();
  d.session.inputSources=[left];
  const tick=()=>d.frame({getPose:()=>at(0),getJointPose:({name})=>at(name==='thumb-tip' ? .5 : .4)});
  tick();trigger.pressed=true;tick();
  d.session.inputSources.unshift(bare('left'));
  tick();
  assert.equal(d.events.at(-1),'move');
  assert.equal(d.object('tip-left').visible,true);
  trigger.pressed=false;tick();assert.equal(d.events.at(-1),'up');
  tick();assert.equal(d.object('tip-left').visible,false);
  assert.equal(d.object('hand-left').visible,true);
  assert.equal(d.object('hand-right').visible,false);
  trigger.pressed=true;tick();
  d.session.inputSources=[left];tick();
  assert.equal(d.events.filter(n=>n==='down').length,1);
  await d.session.end();
  assert.match(d.controls.xrReport.textContent,/虚拟手 1 · 关节追踪 1 · 握把 1/);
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

function directFixture(t,{smooth=false,samples=0,rejectAA=false,subject}={}){
  const fb={},frames=[],draws=[],rig=new Group();
  rig.position.set(1,2,3);rig.rotation.y=Math.PI/2;
  let bound=null,port,clears=0,reads=0;
  const gl={
    SAMPLES:4,
    FRAMEBUFFER:1,FRAMEBUFFER_COMPLETE:2,FRAMEBUFFER_BINDING:3,NO_ERROR:0,
    bindFramebuffer(type,target){bound=target;},
    getParameter(type){return type===this.SAMPLES?samples:bound;},checkFramebufferStatus(){return 2;},getError(){return 0;},
    clear(){assert.equal(bound,fb);clears++;},
    readPixels(x,y,w,h,fmt,type,pixel){assert.equal(bound,fb);reads++;pixel.set([255,163,79,255]);},
    clearColor(){},colorMask(){},depthMask(){},disable(){},enable(){},scissor(){},flush(){}
  };
  const renderer={autoClear:true,getContext:()=>gl,getPixelRatio:()=>1.75,getClearColor(){},
    getClearAlpha:()=>0,getViewport(){},getScissor(){},getScissorTest:()=>false,setRenderTarget(){},
    setScissor(){},setScissorTest(){},resetState(){},setClearColor(){},
    setViewport(...v){port=v.map(n=>Math.round(n*1.75));},
    render(world,eye){
      assert.equal(bound,fb);assert.equal(this.autoClear,false);
      eye.updateMatrixWorld();
      draws.push({port,position:eye.matrixWorld.elements.slice(12,15),projection:eye.projectionMatrix.elements[8]});
    }};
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
    counts:()=>({ticks,clears,reads,bound})};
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
