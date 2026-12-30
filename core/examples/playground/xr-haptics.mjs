// SPDX-License-Identifier: AGPL-3.0-only
// Haptics are optional, per XRInputSource and never awaited by the frame loop.
// No global navigator.gamepads lookup: a second controller can be unrelated.
function actuator(pad,failed){
  for(const list of [true,false]){
    try{
      const port=list?pad.hapticActuators?.[0]:pad.vibrationActuator;
      if(!port)continue;
      if(!failed.has('pulse')&&typeof port.pulse==='function')return {port,mode:'pulse'};
      if(!failed.has('dual-rumble')&&typeof port.playEffect==='function'&&
         (!port.effects?.length||port.effects.includes('dual-rumble')))return {port,mode:'dual-rumble'};
    }catch{} // A broken getter for one API must not hide the other.
  }
}

function stop(state){
  const port=state.port;
  state.sequence++;
  state.port=null;
  if(!port)return;
  try{
    const result=typeof port.reset==='function'?port.reset():port.pulse?.(0,0);
    Promise.resolve(result).catch(()=>{});
  }catch{}
}

function send(state,now,strength,duration,feedback){
  state.dx=state.dy=state.dz=0;
  state.travel=0;
  const handle=actuator(state.pad,state.failed);
  if(!handle)return;
  const {port,mode}=handle;
  state.port=port;
  state.last=now;
  state.until=now+duration;
  const id=++state.sequence;
  feedback.requests++;
  const fail=()=>{
    // Ignore delayed completion of a preempted pulse or a removed source.
    if(state.sequence!==id)return;
    state.failed.add(mode);state.port=null;
    feedback.failures++;
  };
  try{
    const result=mode==='pulse'?port.pulse(strength,duration):
      port.playEffect(mode,{duration,startDelay:0,weakMagnitude:strength,strongMagnitude:strength*.55});
    Promise.resolve(result).then(ok=>{if(ok===false)fail();},fail);
  }catch{fail();}
}

export class HandFeedback {
  devices=new Map();
  requests=0;
  failures=0;
  available=false;
  remove(key){
    const state=this.devices.get(key);
    if(state)stop(state);
    this.devices.delete(key);
  }
  clear(){for(const key of this.devices.keys())this.remove(key);}
  update(now,samples,input,loads){
    for(const key of this.devices.keys()){
      if(!samples.some(s=>s.key===key&&s.controller&&s.ready&&key.gamepad&&
        key.gamepad.connected!==false&&!input.blocked.has(key)))this.remove(key);
    }
    for(const s of samples){
      const {key}=s,pad=key.gamepad;
      if(!s.controller||key.hand||!s.ready||!pad||pad.connected===false||input.blocked.has(key))continue;
      let c=this.devices.get(key);
      if(!c){
        c={pad,last:-Infinity,travel:0,dx:0,dy:0,dz:0,sequence:0,failed:new Set(),seen:now};
        this.devices.set(key,c);
        if(actuator(pad,c.failed))this.available=true;
      }
      // The input source owns continuity even if the runtime returns new
      // Gamepad wrappers. Use the latest port for the next command.
      c.pad=pad;
      const dt=now-c.seen;c.seen=now;
      if(dt>240||dt<0){stop(c);c.touch=c.grip=c.pushed=false;c.travel=0;c.last=-Infinity;}
      if(c.until<=now)c.port=null;
      const grip=input.pair?.contacts.has(key)||(input.owner?.key===key&&!input.owner.touch);
      const hit=input.contacts.get(key),pressure=hit?.pressure;
      // Palms and knuckles can touch outside the pointer's selectable zones.
      // One actuator per controller, even when nineteen links are loaded.
      const surface=s.contacts?.find(p=>p.impact)??
        s.contacts?.reduce((best,p)=>!best||p.depth>best.depth?p:best,null);
      // Do not buzz just because a source was acquired already inside a
      // wrist. Confirm an otherwise unclassified surface on the next frame.
      const contact=surface&&(hit||c.surface||s.contacts.some(p=>p.velocity))?surface:hit?.data;
      c.surface=!!surface;
      // The pressure solver starts a new stroke at zero travel. A held palm,
      // a pause in force or a fingertip handing off to the palm is one push.
      // A controller can hand pressure back to the original meter as the
      // opposite hand takes a grip. Count a single uninterrupted inward
      // stroke once, even when the new meter must re-earn its 40 mm.
      if(c.palmStroke){
        const {point,dir,origin}=c.palmStroke;
        const step=Math.hypot(s.point?.[0]-point[0],s.point?.[1]-point[1],s.point?.[2]-point[2]);
        const dx=s.point?.[0]-origin[0],dy=s.point?.[1]-origin[1],dz=s.point?.[2]-origin[2];
        const travel=dx*dir[0]+dz*dir[2],across=Math.hypot(dx*dir[2]-dz*dir[0],dy);
        // Match the pressure meter's withdrawal and lateral reset distances.
        // Keep the last advancing sample fixed across small tracking jitter.
        const ahead=travel>=.55*Math.hypot(dx,dy,dz);
        if(!grip&&contact?.depth>0&&dt>0&&dt<=100&&step<=Math.min(.12,.004+dt*.0035)&&
           (ahead||travel>=-.018&&across<=.032)){
          c.palmStroke.point=[...s.point];
          if(ahead)c.palmStroke.origin=c.palmStroke.point;
        }else c.palmStroke=null;
      }
      if(!c.palmStroke&&(!pressure||pressure.peak===0||grip))c.pushed=false;
      const elapsed=now-c.last;
      const load=surface&&loads?.[s.hand];
      const bearing=load?.vertical>65;
      // Promotion to a two-wrist constraint must not buzz the first wrist again.
      if(grip){
        if(!c.grip)send(c,now,.46,34,this);
        c.travel=0;
      }else if(contact&&contact.depth>0){
        const {velocity:v=[0,0,0],normal:n}=contact;
        const along=v[0]*n[0]+v[1]*n[1]+v[2]*n[2];
        const speed=Math.hypot(v[0]-along*n[0],v[1]-along*n[1],v[2]-along*n[2]);
        if(bearing&&!c.bearing&&elapsed>=80){
          send(c,now,.32,27,this);
        }else if(contact.impact&&!c.touch&&elapsed>=92){
          send(c,now,Math.min(.58,.25+.092*contact.impact),24,this);
          c.travel=0;
        }else if(pressure?.force>0){
          // Only a hand contributing to the net motion feels the threshold.
          const {push}=input,{dir}=pressure;
          if(!c.pushed&&push&&dir[0]*push[0]+dir[2]*push[2]>0){
            send(c,now,.34,26,this);
            c.pushed=true;
            if(hit?.palmMeter&&s.point){
              const point=[...s.point];
              c.palmStroke={point,origin:point,dir:[...dir]};
            }
          }
          c.travel=0;
        }else if(!c.touch&&!c.grip&&elapsed>=92)send(c,now,.22,20,this);
        else if(c.touch&&dt>0&&dt<=80&&speed>.05&&speed<2.5){
          // Sliding gives a faint texture. Resting pressure and tiny tracking
          // tremors never start a continuous vibration.
          if(!c.travel)c.dx=c.dy=c.dz=0;
          const seconds=dt*.001;
          c.dx+=(v[0]-along*n[0])*seconds;
          c.dy+=(v[1]-along*n[1])*seconds;
          c.dz+=(v[2]-along*n[2])*seconds;
          c.travel+=speed*seconds;
          if(c.travel>=.045&&elapsed>=150&&Math.hypot(c.dx,c.dy,c.dz)>=.025)
            send(c,now,.12,14,this);
        }
      }else{
        if(!contact)stop(c);
        c.travel=0;
      }
      c.bearing=bearing;
      c.grip=!!grip;c.touch=!!contact&&(!!c.touch||contact.depth>0);
    }
  }
}
