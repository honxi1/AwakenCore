// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic scene inputs, not captured player data. Labels never enter the
// solver or the observer. A side here is the visitor's hand, not an actor ID.
export const initial={v:1,op:'init',trial:true,idleSeed:42,stationaryIdle:true,hoverReach:false};
export const rates=[60,72,90,120];
export const conditions=['hold','lower','withdraw','land'];
const wave=f=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,f)));
const sides=['left','right'];
const segments={UpperArm:['Shoulder','Elbow',.1],Forearm:['Elbow','Hand',.52],
  Hand:['Elbow','Hand',1],Thigh:['Hip','Knee',.1],Calf:['Knee','Ankle',.52],Foot:['Knee','Ankle',1]};

export function contacts(base,height,{segment='UpperArm',cross=false,angle=0,dx=0,depth=.034,
  dy=0,back=false}={}){
  const palms={},surfaces={};
  for(const hand of sides){
    const side=cross?(hand==='left'?'right':'left'):hand;
    const sign=side==='left'?1:-1;
    const site=/^[a-z]/.test(segment)?segment:side+segment;
    let point;
    if(site===segment){
      if(!['chest','hips','head','spine','neck'].includes(site))throw new Error('Unknown torso site');
      point=[sign*.127,base[site][1],base[site][2]];
    }else{
      if(!Object.hasOwn(segments,segment))throw new Error('Unknown limb site');
      const [a,b,t]=segments[segment];
      point=base[side+a].map((x,j)=>x+(base[side+b][j]-x)*t);
    }
    point[0]+=dx;point[1]+=height+sign*dy-.025;
    const normal=[sign*Math.sin(angle),-Math.cos(angle),0];
    palms[hand]={point,back:back?normal.map(v=>-v):normal};
    surfaces[hand]=Array.from({length:6},(_,link)=>({link,site,point,normal,depth,face:back?'back':'palm'}));
  }
  return {palms,surfaces};
}

export function* supportInputs(base,{hz=72,condition='hold',height=.32,duration=1.7,
  side='left',returnAt=Infinity,lowerSeconds=.68,options={},alter}={}){
  const dt=1/hz;
  const make=(h,t,phase)=>{
    const q={v:1,op:'step',dt,commands:[],...contacts(base,h,options)};
    const tracking={left:true,right:true};
    if(phase==='test'&&t<returnAt&&['withdraw','land','lost','drop','gap'].includes(condition)){
      for(const key of condition==='drop'?sides:[side]){
        delete q.palms[key];delete q.surfaces[key];
        tracking[key]=condition!=='lost';
      }
    }
    alter?.(q,{phase,t,tracking,height:h});
    return {input:q,tracking,phase,t};
  };
  function* section(phase,n,h){
    const count=Math.round(n*hz);
    for(let i=1;i<=count;i++)yield make(h(i/count),i*dt,phase);
  }
  yield* section('rest',.14,()=>0);
  yield* section('lift',.78,k=>height*wave(k));
  yield* section('hold',.72,()=>height);
  if(condition==='land')yield* section('lower',.8,k=>height*(1-wave(k)));
  for(let i=1;i<=Math.round(duration*hz);i++){
    const t=i*dt;
    const h=condition==='land'?0:condition==='lower'?height*(1-wave(t/lowerSeconds)):height;
    yield make(h,t,'test');
  }
}
