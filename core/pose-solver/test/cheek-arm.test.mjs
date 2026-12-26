import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion,Vector3} from 'three';
import {createScene} from '../src/scene/index.mjs';
import {createInteractionSession,cheekArmPose} from '@awaken-core/pose-solver/interaction';
import {bones,parents,encodePose,shoulderBasis} from '../src/output/pose-encoder.mjs';

const vec=p=>new Vector3(...p);
const distance=(a,b)=>vec(a).distanceTo(vec(b));
const shoulders=shoulderBasis(.125);

function world(rot,bone){
  const q=new Quaternion();
  for(let i=bones.indexOf(bone);i>=0;i=parents[i])q.premultiply(new Quaternion(...rot[i]));
  return q;
}

// Exercise the same plain contact -> portrait -> IK -> local rotations path
// used by hosts with a joint picker and no renderer-side hand controller.
for(const side of [-1,1])test(`cheek pull on side ${side} lifts, rubs and releases only that arm`,()=>{
  const prefix=side>0?'left':'right',other=side>0?'right':'left';
  const hand=prefix+'Hand',elbow=prefix+'Elbow',shoulder=prefix+'Shoulder';
  const scene=createScene(),dt=1/60,commands=[];
  let result=scene({v:1,op:'init',trial:true}),previous;
  const body={...result.frame,queue:(...cmd)=>commands.push(cmd)};
  const view={
    right:[1,0,0],up:[0,1,0],scale:160,bearing:0,
    point:key=>body.pose[key],pick:()=>({part:'head',zone:'cheek',side}),
    project(key){const [x,y]=this.point(key);return [x*this.scale,-y*this.scale];}
  };
  const ui=createInteractionSession(body,view,{invite:false,proactive:false});
  const heights=[];
  for(let i=0;i<210;i++){
    const now=i*1000*dt;
    if(i===0)ui.handle({type:'down',now,x:side*9,y:-256});
    if(i===4)ui.handle({type:'move',now,x:side*25,y:-256});
    if(i===7)ui.handle({type:'up',now,x:side*25,y:-256});
    ui.tick(now);
    const input={v:1,op:'step',dt,commands:commands.splice(0)};
    ui.prepare(input,result);
    result=scene(input);
    Object.assign(body,result.frame);
    const {acted,arm}=ui.present(result,input);
    const base={...result.frame.pose,...acted.pose};
    const upper=distance(base[elbow],base[shoulder]),lower=distance(base[hand],base[elbow]);
    const pose=cheekArmPose(base,arm);
    const encoded=encodePose(pose,base.hips,previous,shoulders,5);
    if(i<=7 || i>=190){
      assert.equal(pose,base);
      assert.deepEqual(encoded.rot[bones.indexOf(hand)],[0,0,0,1]);
    }
    assert.equal(pose[other+'Hand'],base[other+'Hand']);
    assert.equal(pose[other+'Elbow'],base[other+'Elbow']);
    assert.deepEqual(encoded.rot[bones.indexOf(other+'Hand')],[0,0,0,1]);
    assert.ok(Math.abs(distance(pose[elbow],pose[shoulder])-upper)<1e-8);
    assert.ok(Math.abs(distance(pose[hand],pose[elbow])-lower)<1e-8);
    if(previous)for(const bone of [prefix+'UpperArm',prefix+'LowerArm',hand]){
      const j=bones.indexOf(bone);
      const angle=new Quaternion(...previous.rot[j]).angleTo(new Quaternion(...encoded.rot[j]));
      assert.ok(angle<.36,`${bone} jumped at frame ${i}`);
    }
    // Reconstruct the fingertips from the exported wrist, not the IK goal.
    const q=world(encoded.rot,hand);
    const pad=new Vector3(side*.14,-.023,0).applyQuaternion(q)
      .add(vec(pose[hand])).sub(vec(pose.head));
    assert.ok(pad.length()>.105 && distance(pose[hand],pose.head)>.16);
    if(arm?.rub>.25){
      const inverse=world(encoded.rot,'head').invert();
      const palm=new Vector3(0,-1,0).applyQuaternion(q).applyQuaternion(inverse);
      pad.applyQuaternion(inverse);
      assert.ok(palm.x*side<-.3 && palm.z<-.3);
      assert.ok(pad.x*side>.04 && pad.x*side<.09 && pad.z>.075 && pad.z<.12);
      heights.push(pad.y);
    }
    previous=encoded;
  }
  assert.ok(heights.length>20 && Math.max(...heights)-Math.min(...heights)>.012);
});

test('inactive or constrained arms pass through and existing wrist support survives',()=>{
  const {frame:{pose}}=createScene()({v:1,op:'init'});
  const arm={side:1,reach:1};
  for(const action of [null,{...arm,reach:0},{...arm,side:0},{...arm,reach:NaN}])
    assert.equal(cheekArmPose(pose,action),pose);
  for(const flag of ['leftBrace','leftSupport','held','ragdoll','rigid','seated']){
    const blocked={...pose,[flag]:1};
    assert.equal(cheekArmPose(blocked,arm),blocked);
  }
  const base={...pose,rightBrace:.6},saved=structuredClone(base);
  const encode=p=>encodePose(p,p.hips,null,shoulders,5).rot[bones.indexOf('rightHand')];
  const moved=cheekArmPose(base,arm);
  assert.deepEqual(base,saved);
  assert.notEqual(moved.leftHand,base.leftHand);
  assert.notDeepEqual(encode(base),[0,0,0,1]);
  assert.deepEqual(encode(moved),encode(base));
});
