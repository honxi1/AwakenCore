// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {initial,contacts,supportInputs} from '../../examples/research/support-cases.mjs';

const pulse=x=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,x)));
const deg=p=>{
  const d=p.head.map((v,i)=>v-p.hips[i]);
  return Math.atan2(Math.hypot(d[0],d[2]),d[1])*180/Math.PI;
};

function observe(){
  const scene=createScene(),base=scene(initial).frame.pose;
  const log={peak:0,landed:false,tail:[],base};
  log.step=(input,check,tail)=>{
    const result=scene(input);
    assert.equal(result.error,undefined);
    const {pose,support,grip,anchors}=result.frame;
    assert.ok(!grip&&!anchors?.length&&!support?.balance);
    const hands=Object.values(support?.hands??{});
    for(const h of hands){
      assert.ok(h.normal>=0&&h.normal<=support.weight*.84+1e-6);
      assert.ok(h.friction<=h.normal*.86+1e-6);
    }
    if(!check)return;
    log.peak=Math.max(log.peak,deg(pose));
    if(!pose.rigid?.airborne)log.landed=true;
    if(tail)log.tail.push({tilt:deg(pose),hands:hands.length,hip:pose.hips});
  };
  return log;
}
function expectSettled({landed,tail,base},label){
  assert.ok(!landed,label+' reached the floor');
  assert.ok(tail.length>=20);
  assert.ok(tail.every(s=>s.hands===2&&s.tilt<20&&s.hip[1]>base.hips[1]+.16),label+' lost support');
  const end=tail.at(-1).hip;
  assert.ok(Math.hypot(...end.map((x,k)=>x-tail[0].hip[k]))<.01,label+' kept drifting');
}

// Same world motion sampled on fixed clocks and a changing render clock.
// Stop exactly at the lift and hold boundaries so timing errors cannot
// be hidden by a shorter reversal.
function reversal(segment,hz,carry=false){
  const result=observe();
  let t=0,frame=0;
  for(const until of [.2,1,1.6,6.1])while(t<until-1e-8){
    let dt=1/(hz||[72,120,90,60,90,72][frame++%6]);
    if(until-t-dt<.002)dt=until-t;
    t+=dt;
    const u=t-1.6,check=u>1e-7;
    const q={v:1,op:'step',dt,...contacts(result.base,.305*pulse((t-.2)/.8),{segment})};
    if(check)for(const [i,key] of ['left','right'].entries()){
      const p=q.palms[key].point;
      if(segment==='Foot'&&!carry){
        const s=u-i*.51,down=pulse(s/.37)*(1-pulse((s-.37)/.23));
        p[1]-=.026*down;
        for(const h of q.surfaces[key])h.depth=Math.max(.002,.034*(1-.95*down));
      }else{
        const sign=i?-1:1,w=Math.sin(Math.PI*2*Math.min(1,Math.max(0,(u-i*.04)/.96)));
        p[0]+=.07*pulse(u/.49)*pulse((1-u)/.51);
        p[1]+=sign*.018*w;
        p[2]+=.018*w;
        for(const h of q.surfaces[key])h.normal=[sign*Math.sin(.24*w),-Math.cos(.24*w),0];
      }
    }
    result.step(q,check,t>5.6);
  }
  return result;
}

test('a returning thin patch should not make the high knee fold while the opposite foot unloads',()=>{
  for(const rate of [60,72,90,120,0])expectSettled(reversal('Foot',rate),'foot '+(rate||'variable'));
});

test('both shins can ride a lateral reversal while their heights change independently',()=>{
  for(const rate of [60,72,90,120,0])expectSettled(reversal('Calf',rate),'calf '+(rate||'variable'));
});

// A displaced patch can be far from its controller. The loaded material
// points are the two ends of the stance, even after the hands have stopped.
function translated({hz,height,period,angle,reach,depth,dx,dy,lag,carry,direction,tempo,delay,cross,segment='Foot',back=!cross}){
  const result=observe(),duration=Math.max(period+lag,period*tempo+delay)+3.5;
  const options={segment,back,cross,dx,dy};
  const alter=(q,{phase,t})=>{
    if(phase!=='test')return;
    const progress=Math.min(1,Math.max(0,t-delay)/(tempo*period));
    const excursion=carry*.5*(1-Math.cos(Math.PI*2*progress));
    for(const key of ['left','right']){
      const sign=(key==='left'?1:-1)*(cross?-1:1);
      const w=Math.sin(2*Math.PI*Math.min(1,Math.max(0,t-(sign===1?lag:0))/period));
      const p=q.palms[key].point;
      p[1]+=sign*reach*w;
      p[0]+=.008*w*sign;
      p[2]+=.008*w;
      p[0]+=excursion*Math.cos(direction);
      p[2]+=excursion*Math.sin(direction);
      for(const h of q.surfaces[key]){
        h.normal=[sign*Math.sin(angle*w),-Math.cos(angle*w),0];
        h.depth=depth+.005*Math.sin(t*1.6);
      }
    }
  };
  for(const {input,phase,t} of supportInputs(result.base,{options,hz,height,duration,alter}))
    result.step(input,phase==='test',t>duration-.5);
  return result;
}

test('diverging motion outside stationary contacts releases before the body rolls over',()=>{
  const r=translated({hz:72,height:.36701,period:.94436,angle:.00039,reach:.03668,depth:.03098,
    dx:.00285,dy:.00303,lag:.06982,carry:.03694,direction:4.49549,tempo:1.23839,delay:.11623,cross:false});
  assert.ok(r.peak<60,'peak tilt '+r.peak);
  assert.ok(r.tail.every(s=>s.tilt<20));
});

test('a sliding leg that is still over its material supports can settle again',()=>{
  const r=translated({hz:64,height:.32026,period:.41914,angle:.2434,reach:.02516,depth:.02616,
    dx:.00505,dy:.00575,lag:.00064,carry:.0816,direction:2.4612,tempo:.95685,delay:.11335,cross:true});
  expectSettled(r,'displaced contact');
});

// Both contact points can come back under a moving body even while its
// world-space momentum is directed out of the current support region.
test('a pair of soles can catch up to a translating load after the turn',()=>{
  const result=translated({period:1.02992,angle:.20804,reach:.02670,depth:.03662,height:.27007,
    dx:-.00331,dy:.00498,lag:.00210,hz:90,cross:false,carry:.10257,direction:3.77202,
    tempo:1.36764,delay:.04574});
  expectSettled(result,'returning soles');
});

test('a returning pair under the shins can reverse before the body stops travelling',()=>{
  const result=translated({segment:'Calf',period:1.30615,angle:.34627,reach:.03349,depth:.02670,
    height:.23148,dx:-.00406,dy:-.00556,lag:.04406,hz:60,cross:true,back:true,
    carry:.13054,direction:4.69406,tempo:1.26040,delay:.03034});
  expectSettled(result,'returning shins');
});

test('carrying both feet through a turn lets the trunk land before it rolls over',()=>{
  for(const hz of [60,72,90,120,0]){
    const r=reversal('Foot',hz,true);
    assert.ok(r.peak<45,'peak '+r.peak+' at '+hz);
  }
});
