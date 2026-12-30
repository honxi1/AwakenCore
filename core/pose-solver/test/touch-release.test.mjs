import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {createInteractionSession} from '../src/interaction/public.mjs';

const angle=x=>Math.atan2(Math.sin(x),Math.cos(x));
function neck(p){
  const [lx,,lz]=p.leftShoulder,[rx,,rz]=p.rightShoulder;
  return angle(p.headYaw-Math.atan2(rz-lz,lx-rx));
}

// Each pointer session owns a separate scene and player. Pause spontaneous
// glances in both, so the baseline still breathes and tracks the observer.
function host(zone){
  const solve=createScene(),commands=[];
  let scene=solve({v:1,op:'init',trial:true,idleSeed:42,hoverReach:false});
  const body={...scene.frame,queue:(...c)=>commands.push(c)};
  const view={scale:500,bearing:0,right:[1,0,0],up:[0,1,0],
    project(key){const [x,y]=body.pose[key];return [500*x,-500*y];},
    pick:()=>({part:'head',zone,side:-1})};
  const ui=createInteractionSession(body,view,{seed:173,invite:false,proactive:false});
  let origin;
  return (n,bearing,event)=>{
    const now=n*1000/60;
    view.bearing=bearing;
    if(event){
      const [type,dx,dy]=event;
      if(type==='down')origin=view.project('head');
      ui.handle({type,now,x:origin[0]+dx,y:origin[1]+dy});
    }
    ui.tick(now);
    const input={v:1,op:'step',dt:n?1/60:0,commands:commands.splice(0),
      observer:[3.6*Math.sin(bearing),1.32,3.6*Math.cos(bearing)],view:[bearing,0,0],
      partner:{enabled:false,busy:false,take:false,pauseIdle:true}};
    ui.prepare(input,scene);
    scene=solve(input);
    const layer=ui.present(scene,input);
    Object.assign(body,scene.frame);
    return {scene,...layer};
  };
}

for(const [zone,cue] of [['hair','touch-caress'],['cheek','touch-cheek'],['chin','touch-chin']]){
  test(`${zone} releases the neck and gaze back to the untouched actor's live pose`,()=>{
    const tick=host(zone),baseline=host(zone);
    const hold=zone==='hair'?36:9,up=30+hold;
    let followed=false,responded=false,peak=0;
    for(let n=0;n<=up+480;n++){
      const t=(n-up)/60;
      const bearing=zone==='cheek'?.62*Math.max(0,Math.min(1,t/.4,(1.55-t)/.45)):0;
      let event;
      if(n>=30 && n<=up && (zone==='hair'||n===30||n===up)){
        const type=n===30?'down':n===up?'up':'move';
        event=zone==='hair'?[type,-22+38*(n-30)/hold,-31]:
          zone==='cheek'?[type,-34,25]:[type,-5,53];
      }
      const {scene,acted,details,arm}=tick(n,bearing,event);
      const control=baseline(n,bearing).acted.pose;
      const p=acted.pose;
      responded ||= acted.cue===cue;
      followed ||= bearing>.6 && neck(scene.frame.pose)>.3;
      peak=Math.max(peak,Math.abs(p.headPitch-control.headPitch),Math.abs(angle(neck(p)-neck(control))));
      assert.equal(scene.frame.grip,null);
      if(n>=up)assert.equal(details.interaction.press,null);
      // Fixing hair can still be playing at three seconds. Allow it to
      // finish, then check every frame through eight seconds.
      if(t<(zone==='hair'?5:3))continue;
      assert.equal(scene.attention.event,null);
      assert.ok(!arm && !acted.portrait.fx && !acted.portrait.playing && acted.status.pet<.001);
      for(const delta of [angle(p.yaw-control.yaw),angle(neck(p)-neck(control)),
        p.headPitch-control.headPitch,p.roll-control.roll,p.gaze.x-control.gaze.x,p.gaze.y-control.gaze.y])
        assert.ok(Math.abs(delta)<.002,`frame ${n} residual ${delta}`);
    }
    assert.ok(responded && peak>.06);
    if(zone==='cheek')assert.ok(followed);
  });
}

test('a lifted chin settles through release but yields at once to input loss',()=>{
  for(const end of ['up','cancel','suspend']){
    const tick=host('chin'),up=66;
    let last;
    for(let n=0;n<=up+90;n++){
      const type=n===30?'down':n===up?end:'move';
      const event=n>=30 && n<=up?[type,-8,54-19*(n-30)/36]:null;
      const {scene,acted,details}=tick(n,0,event);
      const p=acted.pose,base=scene.frame.pose;
      const lift=base.headPitch-p.headPitch;
      assert.equal(scene.frame.grip,null);
      if(n===up-1)assert.ok(details.interaction.press.caressTime!=null && lift>.2);
      if(n>=up){
        assert.equal(details.interaction.press,null);
        if(end==='up'){
          if(n===up)assert.ok(lift>.15);
          for(const key of ['headPitch','roll'])
            assert.ok(Math.abs(p[key]-last[key])*60<2.5,`${key} jumped at frame ${n}`);
          if(n===up+15)assert.ok(lift>0 && lift<.1);
        }else if(n===up)assert.ok(acted.portrait.blocked && lift===0 && p.roll===base.roll);
      }
      last=p;
      if(n===up+90)assert.ok(Math.abs(lift)<.002 && Math.abs(p.roll-base.roll)<.002);
    }
  }
});
