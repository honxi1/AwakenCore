import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {length,sub} from '../src/model/math.mjs';

const init={v:1,op:'init',trial:true};
const step={v:1,op:'step',dt:1/60};
const hand=(site='leftForearm',normal=[0,0,1],point=[.3,.96,.078],depth=.027)=>
  ({link:2,site,normal,point,depth});
const distance=(a,b)=>length(sub(a,b));
function fixture(){
  const solve=createScene();
  const first=solve(init).frame;
  function tick(surfaces,extra={},count=1){
    let r;
    for(let i=0;i<count;i++){
      r=solve({...step,surfaces,...extra});
      assert.equal(r.error,undefined);
    }
    return r;
  }
  return {solve,first,tick};
}

test('surface packets reject bad geometry atomically, including sparse lists and duplicate links',()=>{
  const {solve,tick}=fixture(),control=fixture(),c=hand();
  assert.equal(solve({...init,surfaces:{left:[c]}}).error,'invalid_request');
  const invalid=[null,[],{other:[]},{left:null},{left:new Array(1)},{left:[c,c]},
    ...[{link:-1},{link:19},{link:1.5},{depth:Infinity},{depth:-.1},{depth:0},{depth:.081},
      {point:[0,0,NaN]},{normal:[0,0,.95]},{normal:[0,,1]},{site:'foo'},{velocity:[0,0,6]}]
      .map(o=>({right:[{...c,...o}]}))];
  for(const surfaces of invalid)
    assert.deepEqual(solve({...step,commands:[['grab','leftHand']],surfaces}),{v:1,error:'invalid_request'});
  assert.deepEqual(tick(),control.tick());
});

test('a contact report tracks the current sample even between two body ticks',()=>{
  const {tick}=fixture();
  const a=tick({left:[hand()]});
  const b=tick({right:[{...hand(),face:'back'}]},{dt:1/240});
  assert.equal(b.clock,a.clock);
  assert.deepEqual(Object.keys(b.surfaces),['right']);
  assert.deepEqual(b.surfaces.right.faces,['back']);
  assert.equal(a.surfaces.left.count,1);
  assert.equal(tick(undefined,{dt:0}).surfaces,undefined);
  const hit={...hand(),velocity:[0,0,-2.4],impact:2.4};
  const held=fixture(),reference=fixture();
  held.tick({left:[hit]},{dt:0});
  reference.tick({left:[structuredClone(hit)]},{dt:0});
  hit.normal[0]=1;hit.point[0]=9;
  assert.deepEqual(held.tick(),reference.tick());
  assert.notDeepEqual(held.tick().frame.pose.leftHand,fixture().tick(undefined,{},2).frame.pose.leftHand);
});

test('two free hands load independent arms without selecting a joint or translating the root',()=>{
  const {tick,first}=fixture(),idle=fixture().tick(undefined,{},24).frame;
  const both={left:[hand()],right:[hand('rightForearm',[0,0,-1],[-.3,.96,-.06])]};
  const {frame:f,surfaces}=tick(both,{},24);
  assert.ok(!f.grip);
  assert.deepEqual(f.position,idle.position);
  assert.equal(surfaces.left.count,1);assert.equal(surfaces.right.count,1);
  assert.ok(idle.pose.leftHand[2]-f.pose.leftHand[2]>.035);
  assert.ok(f.pose.rightHand[2]-idle.pose.rightHand[2]>.035);
  for(const side of ['left','right'])for(const [a,b] of [['Shoulder','Elbow'],['Elbow','Hand'],['Hip','Knee'],['Knee','Ankle']]){
    const span=p=>distance(p[side+a],p[side+b]);
    assert.ok(Math.abs(span(f.pose)-span(first.pose))<1e-7);
  }
  const released=tick({right:both.right},{},32);
  assert.ok(!released.surfaces.left&&released.surfaces.right);
  const other=fixture().tick({right:both.right},{},56);
  assert.ok(distance(released.frame.pose.leftHand,other.frame.pose.leftHand)<.001);
});

test('opposing forces cancel translation, twists remain, nineteen links cannot multiply a push',()=>{
  const a=hand('shoulders',[0,0,1],[.17,1.34,.07]);
  const b=hand('shoulders',[0,0,-1],[-.17,1.34,-.07]);
  const solve=left=>fixture().tick({left,right:[b]},{},36).frame;
  const idle=fixture().tick(undefined,{},36).frame;
  const f=solve([a]);
  assert.ok(distance(f.pose.hips,idle.pose.hips)<1e-8);
  assert.ok(distance(f.pose.leftShoulder,idle.pose.leftShoulder)>.004);
  const many=Array.from({length:19},(_,link)=>({...a,link}));
  assert.ok(distance(solve(many).pose.leftShoulder,f.pose.leftShoulder)<1e-8);
  assert.deepEqual(solve(many),solve([...many].reverse()));
});

test('release decays, head tracking returns, reset and suspension discard the field',()=>{
  const {solve,tick}=fixture(),idle=fixture();
  const touch={left:[hand('head',[1,0,0],[.10,1.62,.08])]};
  const held=tick(touch,{},22);
  const neutral=idle.tick(undefined,{},22);
  assert.ok(Math.abs(held.frame.pose.headYaw-neutral.frame.pose.headYaw)>.01);
  assert.equal(tick().surfaces,undefined);
  const after=tick(undefined,{},100),other=idle.tick(undefined,{},101);
  assert.ok(distance(after.frame.pose.head,other.frame.pose.head)<1e-6);
  assert.ok(Math.abs(after.frame.pose.headYaw-other.frame.pose.headYaw)<1e-6);
  tick(touch);
  assert.ok(!tick(touch,{commands:[['suspend']]}).surfaces);
  assert.deepEqual(solve(init),createScene()(init));
});

test('pressing with the other hand can move a held body without overwriting the original grip',()=>{
  const {tick,first}=fixture();
  const p=first.pose.rightHand;
  tick(undefined,{commands:[['grab','rightHand'],['move',p]]});
  const push=[0,0,-6];
  const surfaces={left:[hand('trunk')]};
  const f=tick(surfaces,{push},8).frame;
  assert.equal(f.grip.part,'rightHand');
  assert.deepEqual(f.grip.target,p);
  assert.ok(f.velocity[2]<-.1);
  const fixed=tick(surfaces,{commands:[['pin','rightHand',p]]});
  assert.equal(fixed.surfaces.left.count,1);
  assert.deepEqual(fixed.frame.anchors[0].target,p);
});

test('continuous force is integrated on a fixed clock and does not depend on display rate',()=>{
  const solve=hz=>fixture().tick({left:[hand()]},{dt:1/hz},hz/2).frame;
  const reference=solve(120);
  for(const hz of [30,60,72,90,120]){
    const f=solve(hz);
    for(const joint of ['leftShoulder','leftElbow','leftHand','hips','head'])
      assert.ok(distance(f.pose[joint],reference.pose[joint])<1e-10);
    assert.ok(Math.abs(f.time-reference.time)<1e-10);
  }
});

test('one short normal impact is independent of render cadence and produces a larger transient than a brush',()=>{
  const solve=(hz,impact)=>{
    const {tick}=fixture();
    const c={...hand('leftForearm',[0,0,1],undefined,.0005),face:'palm',velocity:[0,0,-2.6],impact};
    const packet={left:[c]};
    tick(packet,{dt:1/hz});
    return tick(undefined,{dt:1/15-1/hz}).frame;
  };
  const control=solve(60),hit=solve(60,2.6);
  assert.ok(control.pose.leftHand[2]-hit.pose.leftHand[2]>.02);
  for(const hz of [30,72,90,120]){
    const f=solve(hz,2.6);
    assert.ok(distance(f.pose.leftHand,hit.pose.leftHand)<.001);
    assert.deepEqual(f.position,control.position);
    assert.equal(f.grip,null);
  }
});

test('a strike without approach, repeated impact links and invalid contact classifications are rejected',()=>{
  const {solve}=fixture();
  const a={...hand(),impact:2,velocity:[0,0,-2]};
  for(const list of [[{...a,impact:Infinity}],[{...a,velocity:[0,0,2]}],[a,{...a,link:3}],
    [{...a,face:'unknown'}],[{...a,swept:1}]]){
    assert.equal(solve({...step,surfaces:{right:list}}).error,'invalid_request');
  }
});

test('one hand may deform a free limb while other joints are fixed, without unpinning or translating the targets',()=>{
  for(const pins of [['rightHand'],['rightHand','rightElbow']]){
    const play=surfaces=>{
      const {tick,first}=fixture();
      tick(undefined,{commands:pins.map(p=>['pin',p,first.pose[p]])});
      const f=tick(surfaces,{},18).frame;
      for(const pin of f.anchors)assert.deepEqual(pin.target,first.pose[pin.part]);
      return f;
    };
    const a=play(),b=play({left:[hand()]});
    assert.ok(distance(a.pose.leftHand,b.pose.leftHand)>.002);
  }
});

test('crossed shoulder and knee requests keep their anatomical order and release from the visible pose',()=>{
  for(const kind of ['Shoulder','Knee'])for(const release of ['left','right']){
    const {first,tick}=fixture(),parts=['left'+kind,'right'+kind];
    let previous=first.pose;
    const observe=frame=>{
      for(const k of parts){
        const actual=frame.pose[k];
        assert.ok(distance(actual,previous[k])<.073,kind+' jump');
      }
      previous=frame.pose;
    };
    for(let i=0;i<=32;i++){
      const pins=parts.map((part,k)=>{
        const goal=[...first.pose[part]];
        goal[0]+=(k===0?-1:1)*.62*i/32;
        goal[2]+=.08*i/32;
        return ['pin',part,goal];
      });
      const {frame}=tick(undefined,{commands:pins,dt:1/72});
      observe(frame);
      assert.ok(frame.pose[parts[0]][0]-frame.pose[parts[1]][0]>.12,kind);
      assert.equal(frame.anchors.length,2);
      for(const [,part,p] of pins)assert.deepEqual(frame.anchors.find(a=>a.part===part).target,p);
    }
    const {frame}=tick(undefined,{commands:[['unpin',release+kind]],dt:1/72});
    observe(frame);
    assert.equal(frame.anchors.length,1);
    assert.notEqual(frame.anchors[0].part,release+kind);
  }
});
