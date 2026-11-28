/* Theme-aware prism light driven by the player's real analyser: a fan of fine spectral threads,
   a beam between the two figures, and accents locked to the beat (ripples, sparks, rings, flashes). */
(() => {
 'use strict';
 const art=new Image();art.decoding='async';art.src='assets/images/atmospheric-prism.png';
 art.onload=()=>window.RadioDeckBridge?.redraw();
 // The source photo has a white frame with rounded corners baked in; trim it so no edge can ever show.
 const TRIM={x:.012,y:.022};
 // Midpoint of the light beam, as fractions of the full photo. It keeps the same relative spot on every screen.
 const FOCUS={x:.511,y:.417};
 // Size used for the flow geometry until the photo has loaded, so nothing jumps when it arrives.
 const NOMINAL={w:1221,h:690};
 /* Full-bleed placement, like CSS object-fit:cover with a focal point. The photo is drawn once,
    always fills the viewport, and overscans by a pixel so sub-pixel rounding cannot leave a seam. */
 function cover(w,h,nw,nh){
  const sx=nw*TRIM.x,sy=nh*TRIM.y,sw=nw-sx*2,sh=nh-sy*2;
  const scale=Math.max((w+2)/sw,(h+2)/sh),dw=sw*scale,dh=sh*scale;
  const dx=(w-dw)*(FOCUS.x*nw-sx)/sw,dy=(h-dh)*(FOCUS.y*nh-sy)/sh;
  return {sx,sy,sw,sh,dx,dy,dw,dh,scale,ox:dx-sx*scale,oy:dy-sy*scale,iw:nw*scale,ih:nh*scale};
 }
 // The dispersed spectrum from top to bottom, matched to the rainbow in the photo.
 const SPECTRUM=[[255,92,128],[255,138,92],[255,190,84],[238,228,124],[132,230,152],[84,214,222],[92,160,255],[142,122,255],[198,122,250],[255,122,204]];
 // Stable pseudo-random value per index: every thread keeps its own character from frame to frame.
 const rand=n=>{const v=Math.sin(n*12.9898)*43758.5453;return v-Math.floor(v);};
 // Colour at position t of the spectrum; `pearl` lifts it toward white, the light theme deepens it.
 function tint(t,light,pearl){
  const f=Math.min(.9999,Math.max(0,t))*(SPECTRUM.length-1),i=Math.floor(f),k=f-i;
  return SPECTRUM[i].map((v,n)=>{let c=v+(SPECTRUM[i+1][n]-v)*k;if(pearl)c+=(255-c)*pearl;return Math.round(light?c*.58:c);}).join(',');
 }
 const ink=(rgb,alpha)=>'rgba('+rgb+','+Math.max(0,Math.min(1,alpha)).toFixed(3)+')';
 let energy=0,flow=0,drift=0,last=0,lastBeat=0,pulse=0,prevLow=0,beatGap=500,quality=1,costAvg=0;
 const flux=[],gaps=[],rings=[],sparks=[],bands=new Float32Array(256);
 /* Beat detector: spectral flux of the kick range against its own recent level, so it follows
    loud and quiet passages alike. A detected beat sets `pulse` to 1; it then decays, and the
    median gap between beats gives the tempo that paces the flow between hits. */
 function beat(time,low){
  const rise=Math.max(0,low-prevLow);prevLow=low;
  flux.push(rise);if(flux.length>48)flux.shift();
  let mean=0;for(const v of flux)mean+=v;mean/=flux.length;
  let dev=0;for(const v of flux)dev+=(v-mean)**2;dev=Math.sqrt(dev/flux.length);
  if(flux.length>8&&rise>mean+dev*1.45&&rise>.018&&low>.2&&time-lastBeat>250){
   if(lastBeat&&time-lastBeat<1500){gaps.push(time-lastBeat);if(gaps.length>8)gaps.shift();const sorted=[...gaps].sort((a,b)=>a-b);beatGap=sorted[sorted.length>>1];}
   lastBeat=time;return true;
  }
  return false;
 }
 /* The photo breathes: a very slow zoom around the beam (≈6.5 s cycle), a drift of a few pixels and a
    small push on each beat. The zoom always overscans, so no edge can ever show; with time=0 (still
    frame, reduced motion) the photo sits exactly as before. */
 function breathe(p,w,h,time){
  if(!time)return p;
  const t=time/1000,s=1.009+.004*Math.sin(t*TAU/6.5)+pulse*.004;
  const fx=p.ox+p.iw*FOCUS.x,fy=p.oy+p.ih*FOCUS.y,mx=w*.0012*Math.sin(t/9),my=h*.0012*Math.cos(t/7.3);
  const q=Object.assign({},p,{dw:p.dw*s,dh:p.dh*s,iw:p.iw*s,ih:p.ih*s,scale:p.scale*s});
  q.dx=fx+(p.dx-fx)*s+mx;q.dy=fy+(p.dy-fy)*s+my;q.ox=fx+(p.ox-fx)*s+mx;q.oy=fy+(p.oy-fy)*s+my;
  // keep the cover: shift back if the drift would open a gap at any edge
  const sx=q.dx>0?-q.dx:q.dx+q.dw<w?w-(q.dx+q.dw):0,sy=q.dy>0?-q.dy:q.dy+q.dh<h?h-(q.dy+q.dh):0;
  q.dx+=sx;q.ox+=sx;q.dy+=sy;q.oy+=sy;return q;
 }
 /* Ambient life around the two faces, all very low-key:
    - soft colour mist that drifts through the empty background,
    - fine dust motes floating up with depth (near ones bigger, faster, brighter),
    - warm light on the human face that swells with the music,
    - a slow specular sweep across the glossy mask, like light moving over lacquer.
    'soft-light' keeps black black, so the dark background stays clean. */
 const TAU=Math.PI*2;
 function ambience(ctx,w,h,p,time,light){
  const {ox,oy,iw,ih}=p,dim=light?.45:1,t=time/1000;
  ctx.save();
  ctx.globalCompositeOperation=light?'multiply':'screen';
  // colour mist: three large, slow blobs placed away from the faces
  const mist=[[.13,.2,'92,160,255',0],[.86,.78,'198,122,250',2.1],[.2,.86,'255,138,92',4.2],[.9,.16,'84,214,222',5.3]];
  for(const [mx,my,rgb,ph] of mist){
   const cx=ox+iw*(mx+.025*Math.sin(t/13+ph)),cy=oy+ih*(my+.03*Math.cos(t/17+ph)),r=ih*(.32+.04*Math.sin(t/11+ph));
   const a=(light?.05:.07+.04*energy)*(.75+.25*Math.sin(t/7+ph));
   const g=ctx.createRadialGradient(cx,cy,0,cx,cy,r);g.addColorStop(0,'rgba('+rgb+','+(a*dim).toFixed(3)+')');g.addColorStop(1,'rgba('+rgb+',0)');
   ctx.fillStyle=g;ctx.fillRect(cx-r,cy-r,r*2,r*2);
  }
  // dust motes with depth
  if(time&&!light){
   const n=Math.round(70*quality);
   for(let k=0;k<n;k++){
    const depth=.35+rand(k+701)*.65,speed=(.004+depth*.012)*(1+energy*.8);
    const px=(rand(k+733)+.012*Math.sin(t*.3+k))%1,py=1-((rand(k+757)+t*speed)%1);
    const x=px*w,y=py*h,size=(.5+depth*1.6)*Math.max(.7,Math.min(1.6,h/900));
    const tw=.55+.45*Math.sin(t*(1.2+rand(k+3))+k),alpha=(.05+depth*.22)*tw*(.7+energy*.6);
    ctx.fillStyle='rgba(255,236,214,'+alpha.toFixed(3)+')';ctx.beginPath();ctx.arc(x,y,size,0,TAU);ctx.fill();
   }
  }
  ctx.globalCompositeOperation='soft-light';
  // warm light on the human face (cheek and temple), breathing with the tempo and opening on beats
  const fx=ox+iw*.4,fy=oy+ih*.5,fr=ih*(.2+.02*Math.sin(t*1.1));
  const warm=ctx.createRadialGradient(fx,fy,0,fx,fy,fr);
  warm.addColorStop(0,'rgba(255,170,120,'+((.28+energy*.3+pulse*.25)*dim).toFixed(3)+')');warm.addColorStop(1,'rgba(255,170,120,0)');
  ctx.fillStyle=warm;ctx.fillRect(fx-fr,fy-fr,fr*2,fr*2);
  // specular sweep over the mask: a narrow slanted band of light crosses the lacquered face, then rests.
  // It is clipped to the mask's oval; outside the band the gradient is fully transparent, so no edge shows.
  const cyc=(t%8)/8,go=Math.min(1,cyc/.65);
  if(cyc<.65){
   const mcx=ox+iw*.632,mcy=oy+ih*.43,bx=ox+iw*(.54+go*.2),half=iw*.08;
   const band=ctx.createLinearGradient(bx-half,mcy-half*.55,bx+half,mcy+half*.55);
   const sh=Math.min(.9,(.5+energy*.3+pulse*.2)*Math.sin(Math.PI*go))*dim;
   band.addColorStop(0,'rgba(214,236,255,0)');band.addColorStop(.38,'rgba(214,236,255,0)');band.addColorStop(.5,'rgba(232,244,255,'+sh.toFixed(3)+')');band.addColorStop(.62,'rgba(214,236,255,0)');band.addColorStop(1,'rgba(214,236,255,0)');
   ctx.save();ctx.translate(mcx,mcy);ctx.scale(1,ih*.46/(iw*.11));ctx.beginPath();ctx.arc(0,0,iw*.11,0,TAU);ctx.restore();ctx.save();ctx.clip();
   ctx.fillStyle=band;ctx.fillRect(mcx-iw*.12,mcy-ih*.47,iw*.24,ih*.94);ctx.restore();
  }
  ctx.restore();
 }
 // a soft vignette frames the scene and keeps the eye on the beam
 function vignette(ctx,w,h,light){
  const r=Math.hypot(w,h)*.62,g=ctx.createRadialGradient(w*.5,h*.45,Math.min(w,h)*.35,w*.5,h*.45,r);
  g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,light?'rgba(120,110,100,.18)':'rgba(0,4,8,.55)');
  ctx.globalCompositeOperation='source-over';ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
 }
 function render(ctx,w,h,time,bass,mid,high,wave,freq){
  const began=typeof performance!=='undefined'?performance.now():0;
  const light=document.documentElement.dataset.theme==='light';
  let rms=0;if(wave){for(const sample of wave)rms+=((sample-128)/128)**2;rms=Math.sqrt(rms/wave.length);}
  const target=Math.min(1,bass*.65+rms*1.7+mid*.2);energy=time?energy+(target-energy)*(target>energy?.3:.08):0;
  // Motion advances by elapsed time, so louder passages quicken the flow without making it jump.
  const dt=time&&last?Math.min(80,Math.max(0,time-last)):0;last=time;
  let hit=false;
  if(time){
   const low=freq?(freq[1]+freq[2]+freq[3]+freq[4]+freq[5])/1275:bass;
   hit=beat(time,low);
   if(hit){pulse=1;rings.push(time);if(rings.length>5)rings.shift();}
   pulse*=Math.exp(-dt/210);
   // tempo-locked flow: one beat moves the threads about a quarter wave, plus a kick on the hit
   flow+=dt/1000*(.45+energy*1.1)+dt/beatGap*.22*Math.min(1,energy*2)+pulse*dt/1000*2.2;
   drift+=dt/1000*(.04+energy*.1+pulse*.25);
   if(freq)for(let i=0;i<bands.length&&i<freq.length;i++){const v=freq[i]/255;bands[i]+=(v-bands[i])*(v>bands[i]?.5:.12);}
  }else{pulse=0;rings.length=0;sparks.length=0;flux.length=0;gaps.length=0;bands.fill(0);}
  const breath=time&&lastBeat?.5+.5*Math.cos(Math.min(1,(time-lastBeat)/beatGap)*Math.PI*2):.5;
  ctx.save();ctx.clearRect(0,0,w,h);ctx.fillStyle=light?'#f4f3ef':'#020a10';ctx.fillRect(0,0,w,h);
  const ready=art.complete&&art.naturalWidth>0;
  const place=breathe(cover(w,h,ready?art.naturalWidth:NOMINAL.w,ready?art.naturalHeight:NOMINAL.h),w,h,time);
  if(ready){ctx.globalAlpha=light?.14:.6+pulse*.08;ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(art,place.sx,place.sy,place.sw,place.sh,place.dx,place.dy,place.dw,place.dh);ctx.globalAlpha=1;}
  ambience(ctx,w,h,place,time,light);
  // Everything below is positioned in photo space, so the light stays locked to the picture at any size.
  // (x, y) is the eye the light enters; (mirror, my) the eye of the mask. The beam in the photo climbs slightly.
  const {ox,oy,iw,ih}=place,x=ox+iw*.426,y=oy+ih*.4178,mirror=ox+iw*.596,my=oy+ih*.4066;
  const unit=Math.min(1.75,Math.max(.55,ih/1080)),span=x-ox,from=Math.max(0,-ox/span);
  const dim=light?.6:1,TAU=Math.PI*2;
  ctx.globalCompositeOperation=light?'source-over':'screen';ctx.lineCap='round';ctx.lineJoin='round';

  /* Threads of dispersed light. Each fans out from the eye toward the left edge along its own gentle
     wave; neighbours share most of their phase, so together they move like strands of silk.
     Each thread listens to its own slice of the spectrum (bass in the warm top, treble in the violet
     bottom), and every beat sends a ripple from the eye out to the edge that opens the fan. */
  const count=Math.round(Math.min(150,Math.max(60,ih/7.5))*quality);
  const band=t=>{if(!freq)return energy;const i=Math.min(bands.length-1,Math.round(1+Math.pow(t,1.6)*150));return bands[i];};
  const thread=i=>{
   const t=i/(count-1),c=t*2-1,r=rand(i+1),r2=rand(i+57),b=band(t);
   const reach=(c<0?.185:.265)*Math.sign(c)*Math.pow(Math.abs(c),1.12);
   return {t,c,r,r2,b,end:ih*reach*(1+energy*.14+pulse*.1)*(1+.05*Math.sin(drift*5+t*4)),amp:ih*(.005+energy*.016+b*.016)*(.55+r*.9),freq:6.4+Math.sin(t*5.2)*1.3+r2*.6,phase:t*3.4+r*.8};
  };
  // beat ripples travel from the eye (u=1) to the edge (u=0) in about 0.9 s
  const ripples=time?rings.map(born=>{const age=(time-born)/900;return age>=0&&age<1?{front:1-age*1.15,power:(1-age)*(1-age)}:null;}).filter(Boolean):[];
  const yAt=(f,u)=>{
   const v=1-u;let off=f.end*Math.pow(v,1.35)+(Math.sin(u*f.freq-flow+f.phase)*f.amp+Math.sin(u*f.freq*2.3+flow*.55+f.phase*1.7)*f.amp*.38)*Math.pow(v,.8);
   for(const rp of ripples){const d=(u-rp.front)/.07;if(d>-3&&d<3)off+=f.c*ih*.022*rp.power*Math.exp(-d*d)*v;}
   return y+off;
  };
  // Only the on-screen part of each thread is traced, so narrow screens keep the same smoothness.
  const trace=(f,steps)=>{ctx.beginPath();for(let p=0;p<=steps;p++){const u=from+(1-from)*p/steps,px=ox+span*u,py=yAt(f,u);if(p)ctx.lineTo(px,py);else ctx.moveTo(px,py);}};
  const fade=(rgb,alpha,stops)=>{const g=ctx.createLinearGradient(ox,y,x,y);for(const [at,k] of stops)g.addColorStop(at,ink(rgb,alpha*k));return g;};

  // A soft aura of broad, faint bands under the threads gives the fan its glow; it breathes with the tempo.
  for(let b=0;b<8;b++){
   const f=thread(Math.round((b+.5)/8*(count-1)));
   ctx.strokeStyle=fade(tint(f.t,light,0),(.03+energy*.06+pulse*.05+breath*.015)*dim,[[0,0],[.25,.8],[.6,1],[.92,.3],[1,0]]);
   ctx.lineWidth=ih*(.03+energy*.02+pulse*.008);trace(f,24);ctx.stroke();
  }
  // Silk: a second, finer layer between the main threads. Gradients are shared per colour so it stays cheap.
  const silk=Math.round(count*.9),shared={};
  for(let i=0;i<silk;i++){
   const f=thread((i+.5)*(count-1)/silk),key=Math.round(f.t*11);
   const g=shared[key]||(shared[key]=fade(tint(key/11,light,.35),(.09+energy*.2+pulse*.12)*dim,[[0,0],[.2,.25],[.55,1],[.9,.4],[1,.05]]));
   ctx.strokeStyle=g;ctx.lineWidth=(.32+f.r2*.25)*unit;trace(f,30);ctx.stroke();
  }
  // The threads themselves: hairlines, with an occasional brighter strand and pearl-white highlights.
  // They dim toward the eye, where they all meet, so the meeting point never burns out to a white rope.
  for(let i=0;i<count;i++){
   const f=thread(i),bright=i%7===3,pearl=i%4===1;
   const alpha=Math.min(.95,(.18+f.r*.18+energy*.38+f.b*.35+pulse*.22+(bright?.14:0))*(pearl?.8:1))*dim;
   ctx.strokeStyle=fade(tint(f.t,light,pearl?.72:bright?.18:0),alpha,[[0,0],[.1,.3],[.48,1],[.86,.6],[1,.14]]);
   ctx.lineWidth=Math.min(3.6,(bright?1.25:pearl?.5:.55+f.r2*.4)*unit*(1+energy*.55+f.b*.5+pulse*.45));
   trace(f,44);ctx.stroke();
  }
  // Motes of light ride the threads outward from the eye and twinkle with the treble.
  if(time){
   const motes=Math.round(count*.9);
   for(let k=0;k<motes;k++){
    const f=thread(Math.floor(rand(k+201)*count)),gone=(rand(k+311)+drift*(.6+rand(k+17)*1.2))%1,u=1-gone;if(u<from)continue;
    const twinkle=.5+.5*Math.sin(time/170+k*7.3),alpha=Math.pow(Math.sin(Math.PI*gone),.7)*(.2+high*.9+energy*.25+pulse*.3)*(.45+twinkle*.55)*dim;
    const px=ox+span*u,py=yAt(f,u),size=(.55+rand(k+5)*1.05)*unit*(1+high*1.2),colour=ink(tint(f.t,light,.55),alpha);
    ctx.fillStyle=colour;ctx.beginPath();ctx.arc(px,py,size,0,TAU);ctx.fill();
    if(k%8===0){const arm=size*4.5;ctx.strokeStyle=colour;ctx.lineWidth=.5*unit;ctx.beginPath();ctx.moveTo(px-arm,py);ctx.lineTo(px+arm,py);ctx.moveTo(px,py-arm);ctx.lineTo(px,py+arm);ctx.stroke();}
   }
   // On each beat a burst of sparks shoots out of the eye along random threads.
   if(hit)for(let k=0;k<Math.round(14*quality);k++)sparks.push({born:time,i:Math.floor(Math.random()*count),speed:.7+Math.random()*.9,size:.7+Math.random()*1.1});
   for(let k=sparks.length-1;k>=0;k--){
    const sp=sparks[k],age=(time-sp.born)/1000,u=1-age*sp.speed*.9;
    if(u<from||age>1.4){sparks.splice(k,1);continue;}
    const f=thread(Math.min(count-1,sp.i)),px=ox+span*u,py=yAt(f,u),alpha=Math.pow(Math.max(0,1-age/1.4),1.5)*.85*dim,rgb=tint(f.t,light,.6);
    const tail=Math.min(1,u+.035),tx=ox+span*tail,ty=yAt(f,tail);
    const g=ctx.createLinearGradient(px,py,tx,ty);g.addColorStop(0,ink(rgb,alpha));g.addColorStop(1,ink(rgb,0));
    ctx.strokeStyle=g;ctx.lineWidth=sp.size*unit;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(tx,ty);ctx.stroke();
   }
  }
  // A small second fan where the light leaves the mask, echoing the reflection in the photo.
  const echo=iw*(.085+pulse*.012);
  for(let i=0;i<26;i++){
   const t=i/25,r=rand(i+401),end=ih*(-.028+t*.105)*(1+pulse*.15),alpha=(.1+energy*.4+pulse*.2)*(.6+r*.4)*dim,rgb=tint(t,light,i%3===0?.5:0);
   const g=ctx.createLinearGradient(mirror,my,mirror+echo,my);g.addColorStop(0,ink(rgb,alpha*.2));g.addColorStop(.25,ink(rgb,alpha));g.addColorStop(1,ink(rgb,0));
   ctx.strokeStyle=g;ctx.lineWidth=(.45+r*.4)*unit*(1+energy*.5);ctx.beginPath();
   for(let p=0;p<=18;p++){const q=p/18,px=mirror+echo*q,py=my+end*Math.pow(q,1.25)+Math.sin(q*5+flow*1.2+t*3)*ih*(.002+energy*.006)*q;if(p)ctx.lineTo(px,py);else ctx.moveTo(px,py);}
   ctx.stroke();
  }
  // The beam between the two: a fine white core in a soft halo, with coloured fringes and travelling pulses.
  const warm=light?'155,92,75':'255,220,180',cool=light?'72,128,155':'214,236,255';
  const along=alpha=>{const g=ctx.createLinearGradient(x,y,mirror,my);g.addColorStop(0,ink(warm,alpha));g.addColorStop(.5,ink(cool,alpha));g.addColorStop(1,ink(warm,alpha));return g;};
  const line=offset=>{ctx.beginPath();ctx.moveTo(x,y+offset);ctx.lineTo(mirror,my+offset);ctx.stroke();};
  ctx.strokeStyle=along((.07+energy*.12+pulse*.1)*dim);ctx.lineWidth=(5+energy*8+pulse*4)*unit;line(0);
  const fringe=(1.6+energy*2+pulse*1.6)*unit;ctx.lineWidth=.5*unit;
  ctx.strokeStyle=ink(tint(0,light,.2),(.16+energy*.24+pulse*.2)*dim);line(-fringe);
  ctx.strokeStyle=ink(tint(.56,light,.2),(.16+energy*.24+pulse*.2)*dim);line(fringe);
  ctx.strokeStyle=along(light?.55:.9);ctx.lineWidth=Math.min(3.2,(.8+energy*1+pulse*.9)*unit);line(0);
  if(time)for(let n=0;n<3;n++){
   // q runs from the mask (0) to the eye (1); each pulse is a short streak with a bright head and a fading tail.
   const q=(flow*.22+n/3)%1,tail=Math.max(0,q-.07),at=k=>[mirror+(x-mirror)*k,my+(y-my)*k],[hx,hy]=at(q),[tx,ty]=at(tail);
   const g=ctx.createLinearGradient(hx,hy,tx,ty);g.addColorStop(0,ink(cool,(.4+high*.6)*Math.sin(Math.PI*q)*dim));g.addColorStop(1,ink(cool,0));
   ctx.strokeStyle=g;ctx.lineWidth=(1.3+energy*1.4)*unit;ctx.beginPath();ctx.moveTo(hx,hy);ctx.lineTo(tx,ty);ctx.stroke();
  }
  // Where the beam meets each eye: a small halo and a four-point glint that opens with the music.
  for(const [cx,cy,scale] of [[x,y,1],[mirror,my,.72]]){
   const radius=(9+energy*22+pulse*16)*unit*scale,halo=ctx.createRadialGradient(cx,cy,0,cx,cy,radius);
   halo.addColorStop(0,light?'rgba(153,92,69,.26)':'rgba(255,238,212,.7)');halo.addColorStop(.35,light?'rgba(153,92,69,.1)':'rgba(255,190,130,.22)');halo.addColorStop(1,'rgba(255,160,90,0)');
   ctx.fillStyle=halo;ctx.beginPath();ctx.arc(cx,cy,radius,0,TAU);ctx.fill();
   const reach=(26+energy*70+pulse*60)*unit*scale;ctx.lineWidth=.7*unit;
   for(const [dx,dy] of [[reach,0],[0,reach*.42]]){
    const g=ctx.createLinearGradient(cx-dx,cy-dy,cx+dx,cy+dy);g.addColorStop(0,ink(cool,0));g.addColorStop(.5,ink(light?warm:'255,255,255',(.5+energy*.3+pulse*.2)*dim));g.addColorStop(1,ink(cool,0));
    ctx.strokeStyle=g;ctx.beginPath();ctx.moveTo(cx-dx,cy-dy);ctx.lineTo(cx+dx,cy+dy);ctx.stroke();
   }
  }
  // Each beat sends one thin ring out from the eye.
  for(const born of rings){
   const age=(time-born)/1000;if(!time||age<0||age>1)continue;
   ctx.strokeStyle=ink(warm,Math.pow(1-age,2)*Math.min(1,age*6)*.34*dim);ctx.lineWidth=.8*unit;
   ctx.beginPath();ctx.ellipse(x,y,(10+age*90)*unit,(10+age*90)*unit*.82,0,0,TAU);ctx.stroke();
  }
  vignette(ctx,w,h,light);
  ctx.restore();
  // Adaptive detail: if frames get expensive on this device, draw fewer threads (never below 55 %).
  if(time&&began){const cost=performance.now()-began;costAvg=costAvg?costAvg*.9+cost*.1:cost;if(costAvg>14&&quality>.55)quality-=.05;else if(costAvg<7&&quality<1)quality=Math.min(1,quality+.02);}
 }
 window.MusicAtmosphere={render,cover};
 new MutationObserver(()=>window.RadioDeckBridge?.redraw()).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 /* Resizing a canvas wipes it. The deck only repaints while its animation loop runs, so repaint the
    still frame here after every resize or rotation; otherwise the background would stay empty. */
 const calm=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 let queued=0;
 function repaint(){
  queued=0;const deck=window.RadioDeckBridge;if(!deck)return;
  deck.redraw();
  const state=deck.state,canvas=document.getElementById('bgCanvas');
  // While playing with reduced motion no loop is running, so paint the still frame directly.
  if(canvas&&state.local&&state.playing&&document.body.classList.contains('radio-on')&&calm?.matches)render(canvas.getContext('2d'),window.innerWidth,window.innerHeight,0,0,0,0,null,null);
 }
 function schedule(){if(queued||typeof requestAnimationFrame!=='function')return;queued=requestAnimationFrame(repaint);}
 window.addEventListener('resize',schedule);window.addEventListener('orientationchange',schedule);
})();
