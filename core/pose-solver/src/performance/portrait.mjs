const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const mix=(x,y,t)=>x+(y-x)*t;
const quiet=p=>['release','soothe','exhale','wary'].includes(p.phase);

// Rotate the complete upper chain about the spine, preserving distances
// between all its joints. Legs, root and the simulated body stay untouched.
export function incline(p,bank,recoil){
  if(!bank && !recoil)return;
  const c=Math.cos(p.yaw),s=Math.sin(p.yaw);
  const a=Math.cos(bank),b=Math.sin(bank),u=Math.cos(recoil),v=Math.sin(recoil);
  const [hx,hy,hz]=p.spine;
  for(const key of ['chest','neck','head','leftShoulder','leftElbow','leftHand',
      'rightShoulder','rightElbow','rightHand']){
    const [px,py,pz]=p[key];
    const x=c*(px-hx)-s*(pz-hz),y=py-hy,z=s*(px-hx)+c*(pz-hz);
    const dx=x*a-y*b,h=y*a+x*b,dz=z*u-h*v;
    p[key]=[hx+c*dx+s*dz,hy+h*u+z*v,hz-s*dx+c*dz];
  }
}

export function portraitBlocked(s,owner,pose) {
  const {frame}=s, temper=owner?.temper;
  return !!(s.guarded || temper?.guarded || temper?.effort || temper?.protest ||
    owner?.contact?.action || frame.grip || frame.recovery || frame.state!=='idle' ||
    pose.rigid || pose.held || pose.brace || pose.support || pose.ragdoll || pose.seated ||
    pose.invitation || pose.offer?.weight>0 ||
    s.events?.some(e=>e.type==='cancel' || e.type==='suspend') || s.action);
}

// Blend the current contact response into the display pose. The host controls
// skin deformation, hand reach and any mesh-specific contact anchors.
export class PortraitMotion {
  playing=false;
  blocked=false;
  bank=0;
  recoil=0;

  layer(out,s,owner){
    const {dt}=s;
    const base=out.pose;
    this.blocked=portraitBlocked(s,owner,base);
    const fx=this.blocked ? null : s.scene?.performance ?? null;
    // Eyes lead, the shoulder follows. Reverse the lean as the hand comes
    // to rest against the cheek. A second input continues from this posture.
    if(this.blocked)this.bank=this.recoil=0;
    const load=fx ? Math.hypot(...fx.delta)/.020 : 0;
    const shoulder=fx ? fx.side*(load*.070-fx.reach*.045+.036*fx.blink) : 0;
    const recoil=fx ? load*.058-fx.reach*.064 : 0;
    const follow=(value,target)=>{
      const next=mix(value,target,-Math.expm1(-dt*(load>.1?10:7)));
      return Math.abs(next)<.0005?0:next;
    };
    this.bank=follow(this.bank,shoulder);
    this.recoil=follow(this.recoil,recoil);
    this.playing=!!(fx && !quiet(fx)) || !!this.bank || !!this.recoil;
    if(!fx && !this.bank && !this.recoil)return null;
    const p=out.pose={...base,gaze:{...base.gaze}};
    incline(p,this.bank,this.recoil);
    if(!fx)return null;
    const gaze=p.gaze;
    gaze.x=mix(gaze.x,fx.look[0],fx.focus);
    gaze.y=mix(gaze.y,fx.look[1],fx.focus);
    gaze.blink=Math.max(gaze.blink,fx.blink);
    gaze.wide=(gaze.wide??0)*(1-fx.squint);
    const yaw=Math.atan2(Math.sin(p.headYaw-p.yaw),Math.cos(p.headYaw-p.yaw));
    const room=(x,d,limit)=>clamp(d,Math.min(0,-limit-x),Math.max(0,limit-x));
    p.headYaw+=room(yaw,fx.yaw,.91);
    p.headPitch+=room(p.headPitch,fx.pitch,.51);
    p.roll=(p.roll??0)+room(p.roll??0,fx.roll,.35);
    const w=out.weights={...out.weights};
    for(const [key,amount] of Object.entries({BRW_Sorrow:fx.brow,MTH_Down:fx.pout,
        BRW_Joy:.52*fx.soft,MTH_Up:fx.soft})){
      if(amount>0)w[key]=Math.max(w[key]??0,amount);
    }
    return fx;
  }
}
