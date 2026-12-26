export class HandTween {
  clear(){
    this.value=null;
    this.lost=null;
    this.easeUntil=0;
    this.measured=null;
    this.glide=null;
    this.vx=this.vy=0;
    this.period=0;
    this.catchingUp=false;
    this.last=undefined;
  }
  constructor(){this.clear();}
  step(sample,now,held=false,at=now){
    // Lost time is not motion time. Give the first returning frame at most
    // one short step even if the browser has not drawn for several seconds.
    const renderMs=Math.max(0,now-(this.last??now));
    const dt=Math.min(this.lost!=null && now-this.lost>120?8:40,renderMs);
    this.last=now;
    if(!sample || sample.missing){
      if(!this.value) return null;
      this.lost??=now;
      this.measured=null;
      this.glide=null;
      this.vx=this.vy=0;
      this.period=0;
      this.speed={x:0,y:0,curl:0};
      const t=Math.min(1,Math.max(0,(now-this.lost-430)/250));
      this.value.opacity=held?1:Math.min(this.value.opacity,1-t*t*(3-2*t));
      if(this.value.opacity<=0) this.clear();
      return this.value;
    }
    // Adapt the spring to the low-pass velocity of *measurements*. Redrawing
    // one capture at a higher display rate must not damp it again.
    const m=this.measured;
    if(!m || at>m.at){
      let dx=0,dy=0,period=0;
      this.glide=null;
      if(m && at-m.at<=250){
        period=at-m.at;
        this.period=this.period ? this.period+.35*(period-this.period) : period;
        dx=sample.x-m.x;
        dy=sample.y-m.y;
        const seconds=period*.001;
        const blend=1-Math.exp(-seconds/.085);
        this.vx+=blend*(dx/seconds-this.vx);
        this.vy+=blend*(dy/seconds-this.vy);
        // With two consistent movements, spread travel across the capture
        // interval. A fast spring alone would stop between low-rate frames.
        const span=this.period;
        if(this.value && !this.catchingUp && now>=this.easeUntil && renderMs<span*.85 &&
           period>=20 && period<=135 && m.period>=20 && m.period<=135){
          // A horizontal sweep cannot authorize vertical prediction.
          const eligible=(d,prior)=>{
            if(Math.abs(d)<=.0006 || Math.abs(prior)<=.0006 || d*prior<=0)return false;
            const ratio=d*m.period/(prior*period);
            const rawRatio=d/prior;
            return (ratio>.35 && ratio<2.8) || (rawRatio>.35 && rawRatio<2.8);
          };
          const gx=eligible(dx,m.dx),gy=eligible(dy,m.dy);
          // Bound velocity carry to 24 ms and 1.2% of the viewport.
          // A stop, reversal, missing arm or repeated packet cannot extend it.
          if(gx || gy){
            const lead=Math.min(.4,24/span,.012/Math.hypot(gx?dx:0,gy?dy:0));
            this.glide={start:now-dt,duration:Math.min(115,Math.max(period,span)*1.12)};
            if(gx)this.glide.x=[this.value.x,Math.max(0,Math.min(1,sample.x+dx*lead))];
            if(gy)this.glide.y=[this.value.y,Math.max(0,Math.min(1,sample.y+dy*lead))];
          }
        }
      }else {this.vx=this.vy=0;this.period=0;}
      this.measured={at,x:sample.x,y:sample.y,dx,dy,period};
    }
    if(!this.value){
      this.speed={x:0,y:0,curl:0};
      this.value={x:sample.x,y:sample.y,curl:sample.curl,opacity:1};
      return this.value;
    }
    const v=this.value;
    const gap=Math.hypot(sample.x-v.x,sample.y-v.y);
    if(this.lost!=null){
      this.easeUntil=now-this.lost>120 || gap>.09 ? now+150 : 0;
      this.catchingUp=held && now-this.lost>120 && gap>.09;
    }
    this.lost=null;
    v.opacity=Math.min(1,v.opacity+dt/110);
    // The capture filter has already dealt with stationary jitter. Once
    // moving, bridge display frames without adding a second slow filter.
    const x=v.x,y=v.y;
    const glide=this.glide;
    // Exact critically damped step with no overshoot on reversals.
    for(const k of ['x','y','curl']){
      if(glide?.[k]){
        const [from,to]=glide[k];
        const t=Math.min(1,Math.max(0,(now-glide.start)/glide.duration));
        v[k]=from+(to-from)*t;
        this.speed[k]=0;
        continue;
      }
      const delta=v[k]-sample[k];
      const movement=Math.max(Math.abs(k==='x'?this.vx:this.vy),Math.abs(delta)*22);
      const response=.028+.103*Math.min(1,Math.max(0,(movement-.15)/.28));
      const omega=now<this.easeUntil ? .034 : (k==='curl' ? .052 : response);
      const decay=Math.exp(-dt*omega);
      if(this.speed[k]*delta>0) this.speed[k]=0;
      const c=this.speed[k]+omega*delta;
      const next=(delta+c*dt)*decay;
      if(next*delta<=0 || Math.abs(next)<.00001){
        v[k]=sample[k];
        this.speed[k]=0;
      }else{
        v[k]=sample[k]+next;
        this.speed[k]=(this.speed[k]-omega*c*dt)*decay;
      }
    }
    if(this.catchingUp){
      // A hand reappearing far away must not yank a character across the
      // room. Bound only recovery, never intentional uninterrupted pulls.
      const travel=Math.hypot(v.x-x,v.y-y), max=.00095*dt;
      if(travel>max){
        v.x=x+(v.x-x)*max/travel;
        v.y=y+(v.y-y)*max/travel;
        this.speed.x=this.speed.y=0;
      }
      if(gap<.04) this.catchingUp=false;
    }
    return v;
  }
}
