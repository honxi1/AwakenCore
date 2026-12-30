import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene,createSolver} from '../src/index.mjs';
import {createInteractionSession} from '../src/interaction/public.mjs';

const init={v:1,op:'init',trial:true,idleSeed:42,hoverReach:false};
const position=a=>[3.6*Math.sin(a),1.32,3.6*Math.cos(a)];
const orbit=(n,bearing)=>bearing*Math.max(0,Math.min(1,n/20,(66-n)/20));
const step=(n,a,commands=[])=>({v:1,op:'step',dt:n?1/60:0,commands,observer:position(a),restYaw:a,
  partner:{enabled:false,busy:false,take:false,pauseIdle:true}});

function screen(side,zone='hair',near=false,options={}){
  const scene=createScene(),commands=[];
  let response=scene(init);
  const body={...response.frame,queue:(...c)=>commands.push(c)};
  const view={scale:500,bearing:0,right:[1,0,0],up:[0,1,0],
    point:k=>body.pose[k],pick:()=>({part:'head',zone,near,side}),
    projectPoint:([x,y,z])=>[640+500*(x*view.right[0]+z*view.right[2]),980-500*y],
    project:k=>view.projectPoint(body.pose[k]),eyeCenter:()=>view.project('head')};
  const session=createInteractionSession(body,view,{proactive:false,...options});
  let contact,origin,watch;
  for(let n=0;n<=546;n++){
    const now=n*1000/60,a=orbit(n,side*.92);
    view.bearing=a;view.right=[Math.cos(a),0,-Math.sin(a)];
    if(n===30)origin=view.project('head');
    if(n===30||n===36)session.handle({type:n===30?'down':'up',now,x:origin[0],y:origin[1]});
    if(n===37)session.handle({type:'leave',now});
    session.tick(now);
    const input=step(n,a,commands.splice(0));
    session.prepare(input,response);
    response=scene(JSON.parse(JSON.stringify(input)));
    assert.equal(response.error,undefined);
    const layer=session.present(response,input);
    Object.assign(body,response.frame);
    assert.equal(body.grip,null);
    if(n===30){
      assert.equal(response.attention.event?.part,'head','preserve contact feedback');
      contact=input.commands.find(c=>c[0]==='touch');
    }
    if(n===44)watch=body.pose.headYaw;
    if(n===546)assert.equal(layer.acted.portrait.fx,null);
  }
  return {contact,watch,yaw:body.pose.yaw,head:body.pose.headYaw,steps:body.steps};
}

for(const side of [1,-1])test(`screen head contact tracks a moving viewer without turning the feet (${side})`,()=>{
  const r=screen(side);
  assert.equal(r.steps,0);
  assert.ok(side*r.watch>.55,'keep following the viewer during contact');
  assert.ok(Math.abs(r.yaw)<.02 && Math.abs(r.head-r.yaw)<.08);
  assert.deepEqual(r.contact,['touch','head',{projected:true}]);
});

test('head points picked through the cheek and chin use the same screen space',()=>{
  for(const zone of ['cheek','chin']){
    const r=screen(1,zone);
    assert.equal(r.steps,0,zone);
    assert.ok(Math.abs(r.yaw)<.02 && Math.abs(r.head-r.yaw)<.08);
  }
});

test('direct near contact still uses the physical scene command and may turn',()=>{
  const r=screen(1,'hair',true);
  assert.deepEqual(r.contact,['touch','head']);
  assert.ok(r.steps>0 && r.yaw>.6);
  assert.deepEqual(screen(1,'hair',false,{projectedHeadTouch:false}),r,'legacy transport');
});

test('ordinary camera tracking and a sustained large standing turn are preserved',()=>{
  const scene=createScene();
  scene(init);
  let pose,steps;
  for(let n=0;n<=180;n++){
    ({pose,steps}=scene(step(n,n<=60?.8:1.3)).frame);
    if(n===60)assert.ok(steps===0 && pose.headYaw>.5);
  }
  assert.ok(steps>=2 && pose.yaw>.85);
});

test('a real head grab immediately supersedes a screen touch',()=>{
  const withTouch=createScene(),plain=createScene();
  withTouch(init);plain(init);
  for(let n=0;n<=120;n++){
    const a=orbit(n,.92),commands=n===30?[['grab','head']]:n===94?[['release',false]]:[];
    const b=plain(step(n,a,commands));
    const mixed=n===30?[['touch','head',{projected:true}],...commands]:commands;
    const r=withTouch(step(n,a,mixed));
    assert.equal(r.error,undefined);
    if(n===30)assert.equal(r.frame.grip?.part,'head');
    assert.deepEqual(r.frame,b.frame,`frame ${n}`);
  }
});

test('malformed projection metadata rejects the complete step before any command runs',()=>{
  const scene=createScene(),control=createScene();
  scene(init);control(init);
  assert.deepEqual(scene(step(1,0,[['touch','hips',{projected:true}]])),{v:1,error:'invalid_request'});
  for(const suffix of [[null],[true],[{}],[{projected:'yes'}],[{projected:true,other:0}],[{projected:true},0]]){
    const packet=step(1,.92,[['grab','leftHand'],['touch','head',...suffix]]);
    assert.deepEqual(scene(packet),{v:1,error:'invalid_request'});
  }
  assert.deepEqual(scene(step(1,0)),control(step(1,0)));
});

for(const side of [-1,1])test(`desktop head touches keep following a side camera (${side})`,()=>{
  const solver=createSolver({includePoints:true});
  for(let n=0;n<=180;n++){
    const [x,,z]=position(orbit(n,side*.92));
    const f=solver.step({t:n/60,observer:[x,.39,z],desktop:{looking:true,touch:n===30?'head':null}});
    if(n===44)assert.equal(f.focus,'face');
    if(n===180){
      // The desktop root can be identity even with the shoulders turned.
      const [,,left,right]=f.points;
      const yaw=Math.atan2(right[2]-left[2],left[0]-right[0]);
      assert.ok(Math.abs(yaw)<.02,'stance should not retain a camera pivot');
      assert.equal(f.held,null);
    }
  }
  solver.close();
});
