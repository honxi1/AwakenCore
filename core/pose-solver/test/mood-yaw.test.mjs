import test from 'node:test';
import assert from 'node:assert/strict';
import {Mood} from '../src/performance/mood.mjs';
import {createPerformance} from '../src/performance/index.mjs';
import {standingFrame} from '../../examples/performance/frame.mjs';

const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const near=(a,b,where)=>assert.ok(Math.abs(a-b)<1e-9,`${where}: ${a} vs ${b}`);

function apply(yaw,headYaw,sign,frame={state:'idle'},shy=1){
  const mood=new Mood();
  mood.shy=shy;
  const out={pose:{yaw,headYaw},weights:{}};
  // Sample the positive or negative peak of the additive yaw.
  mood.apply(out,{frame,t:(sign>0?.5:1.5)*Math.PI/.65});
  return out.pose.headYaw;
}

test('shy motion adds only available local yaw, including across the world angle seam',()=>{
  for(const yaw of [0,1.5,-1.5,Math.PI-.02,-Math.PI+.02,4*Math.PI+.5]){
    for(const sign of [-1,1]){
      const head=wrap(yaw+sign*.82);
      near(apply(yaw,head,sign),head+sign*.03,'outward room');
      near(apply(yaw,head,-sign),head-sign*.075,'inward motion');
      const turn=wrap(yaw+sign*1.12);
      near(apply(yaw,turn,sign),turn,'do not snap a wider camera turn');
      near(apply(yaw,turn,-sign),turn-sign*.075,'inward motion beyond limit');
      near(apply(yaw,turn,sign,undefined,.220001),turn,'shy threshold');
    }
  }
});

test('mood leaves held, recovering and non-idle head tracking alone',()=>{
  for(const frame of [{state:'idle',grip:{}},{state:'idle',recovery:{}},{state:'walk'}]){
    near(apply(1.5,1.7,1,frame),1.7,'tracking');
  }
});

function cheek(yaw,side){
  const play=createPerformance();
  assert.ok(play({v:1,op:'reset',seed:173}).ok);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const rotate=([x,y,z])=>[c*x+s*z,y,c*z-s*x];
  const hit=(type,m)=>({type,zone:'cheek',side,delta:rotate([side*m,0,0])});
  return n=>{
    const frame=standingFrame(n/60),p=frame.pose;
    for(const k of Object.keys(p))if(Array.isArray(p[k]))p[k]=rotate(p[k]);
    p.yaw=p.headYaw=yaw;
    const events=n===0?[hit('down',0),hit('move',.05)]:n===54?[hit('up',.05)]:[];
    const r=play({v:1,op:'step',frame,dt:1/60,view:{bearing:yaw,right:rotate([1,0,0]),up:[0,1,0],scale:500},contact:{events}});
    assert.equal(r.error,undefined);
    const {leftShoulder:l,rightShoulder:b,headYaw}=r.pose;
    return {neck:wrap(headYaw-Math.atan2(b[2]-l[2],l[0]-b[0])),shy:r.status.mood.shy,fx:r.portrait.fx};
  };
}

for(const side of [1,-1])test(`cheek release follows the same head-to-shoulder trace after rotating the scene (${side})`,()=>{
  const front=cheek(0,side),rotated=cheek(side*1.5,side);
  let active=false,settled=false;
  for(let n=0;n<=800;n++){
    const a=front(n),b=rotated(n);
    near(b.neck,a.neck,`frame ${n}`);
    if(b.shy>.22)active=true;
    else if(active)settled=true;
    if(n===534){
      assert.equal(b.fx,null);
      assert.ok(b.shy>.22 && Math.abs(b.neck)<.01);
    }
  }
  assert.ok(active&&settled,'exercise both crossings of the shy threshold');
});
