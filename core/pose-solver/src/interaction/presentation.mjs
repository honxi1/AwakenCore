// The protocol caps each event list at 128 items. Keep boundaries, the
// largest excursion of a pull, and the newest moves in chronological order.
export function boundedEvents(events) {
  if (events.length<=128) return events;
  const fixed=[], moves=[];
  let peak=-1, distance=-1;
  for (const [index,e] of events.entries()) {
    if (e.type!=='move') {fixed.push(index);continue;}
    moves.push(index);
    if (e.delta) {
      const d=Math.hypot(...e.delta);
      if (d>distance) {peak=index;distance=d;}
    }
  }
  const keep=moves.slice(-Math.max(1,128-fixed.length));
  if (peak>=0 && peak<keep[0]) keep[0]=peak;
  const indices=fixed.length>=128 ? fixed.slice(-128) : fixed.concat(keep).sort((a,b)=>a-b);
  return indices.map(index=>events[index]);
}

const point=p=>p?.length===2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// Ship only contact data. A mesh patch may contain a cyclic scene graph,
// and a hit's anchor is a callback into the renderer.
export function presentationInput(sample,contact,canRetireArms=false){
  const {dt,now,frame,scene,interaction:i,commands=[],action,view}=sample;
  const events=boundedEvents(sample.events??[]);
  if (contact?.events) contact={...contact,events:boundedEvents(contact.events).map(
    ({type,zone,side,delta,previewed})=>({type,zone,side,delta,previewed}))};
  const {hover,tap,tapSide,cursor,previewed,motion,surface}=i;
  const points={};
  const p=hover && view.project(hover);
  if(point(p))points[hover]=[...p];
  const eyes=hover==='head' && (typeof view.eyeCenter==='function'?view.eyeCenter():view.eyeCenter);
  let press=null;
  if(i.press && !i.press.outside){
    const {part,zone,side,since,x,y,x0,y0,moved,locked,grabbed,stroke,scale,right,up,origin}=i.press;
    press={part,zone,side,since,x,y,x0,y0,moved,locked,grabbed,stroke,scale,right,up,origin};
    if(i.press.caressTime!=null)press.caressTime=i.press.caressTime;
  }
  // These two sites use the slower stroke recognizer. The v1 timing hint
  // must not be sent as a blanket opt-in on other contacts.
  const delayedGuard=press?.zone==='waist' || press?.zone==='hipBack';
  const {attention,offer,turning,lift}=scene;
  return {v:1,op:'step',dt,now,frame,scene:{attention,offer,turning,lift},events,commands,action,contact,
    interaction:{hover,tap,tapSide,cursor,previewed,motion,press,fear:!!sample.fear,
      ...(delayedGuard?{touchStyle:'warm'}:{}),
      surface:surface && {zone:surface.zone},
      retireArms:canRetireArms && events.some(e=>e.type==='down')},
    view:{points,...(point(eyes)?{eyeCenter:[...eyes]}:{}),bearing:view.bearing,scale:view.scale,right:view.right,up:view.up}};
}
