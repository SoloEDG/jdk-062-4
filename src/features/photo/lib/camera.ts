import type { Vec3 } from '../../../shared/types';
import type { CamParams, Candidate, Px } from '../model/types';

/** 与 observer/lib/project 相同的针孔模型：视空间相机在 z=+5，焦距 f=base·zoom·5。 */
export function projectCam(p:Vec3, cam:CamParams, w:number, h:number):Px {
  const c=Math.cos(cam.yaw), s=Math.sin(cam.yaw);
  const x=p.x*c+p.z*s, z=p.z*c-p.x*s;
  const y=p.y*Math.cos(cam.pitch)-z*Math.sin(cam.pitch);
  const qz=p.y*Math.sin(cam.pitch)+z*Math.cos(cam.pitch);
  const f=Math.min(w/6,h/4.8)*Math.exp(cam.logZoom)*5;
  return { x:w/2+cam.ox+x*f/(5-qz), y:h/2+cam.oy+y*f/(5-qz) };
}

/** 像素反投影为世界坐标射线（origin 为相机位置，dir 为单位方向）。 */
export function pixelRay(u:number, v:number, cam:CamParams, w:number, h:number):{o:Vec3; d:Vec3} {
  const f=Math.min(w/6,h/4.8)*Math.exp(cam.logZoom)*5;
  const a=(u-w/2-cam.ox)/f, b=(v-h/2-cam.oy)/f;
  // 视空间射线 P(s)=(a·s, b·s, 5-s)，先绕 x 轴 -pitch、再绕 y 轴 -yaw 转回世界系
  const rot=(p:Vec3):Vec3=>{
    const cy=Math.cos(cam.pitch), sy=Math.sin(cam.pitch);
    const y1=p.y*cy+p.z*sy, z1=-p.y*sy+p.z*cy;
    const cw=Math.cos(cam.yaw), sw=Math.sin(cam.yaw);
    return { x:p.x*cw-z1*sw, y:y1, z:p.x*sw+z1*cw };
  };
  const o=rot({x:0,y:0,z:5});
  const d=rot({x:a,y:b,z:-1});
  const len=Math.hypot(d.x,d.y,d.z);
  return { o, d:{x:d.x/len,y:d.y/len,z:d.z/len} };
}

/** 校正相机 → 三维观察 View（按画布与照片的基线比例换算 zoom）。 */
export function camToView(cam:CamParams, photoW:number, photoH:number) {
  const basePhoto=Math.min(photoW/6,photoH/4.8), baseView=Math.min(1000/6,650/4.8);
  return { yaw:cam.yaw, pitch:cam.pitch, zoom:Math.exp(cam.logZoom)*basePhoto/baseView };
}

/* ---------- 5×5 线性代数 ---------- */

function solve5(A:number[], b:number[]):number[]|null {
  const M=A.slice(), x=b.slice();
  for(let col=0;col<5;col++) {
    let piv=col;
    for(let r=col+1;r<5;r++) if(Math.abs(M[r*5+col])>Math.abs(M[piv*5+col])) piv=r;
    if(Math.abs(M[piv*5+col])<1e-12) return null;
    if(piv!==col) for(let k=col;k<5;k++) { const t=M[col*5+k];M[col*5+k]=M[piv*5+k];M[piv*5+k]=t; }
    if(piv!==col) { const t=x[col];x[col]=x[piv];x[piv]=t; }
    for(let r=col+1;r<5;r++) {
      const f=M[r*5+col]/M[col*5+col];
      for(let k=col;k<5;k++) M[r*5+k]-=f*M[col*5+k];
      x[r]-=f*x[col];
    }
  }
  const out=new Array(5);
  for(let r=4;r>=0;r--) {
    let s=x[r];
    for(let k=r+1;k<5;k++) s-=M[r*5+k]*out[k];
    out[r]=s/M[r*5+r];
  }
  return out;
}

function invert5(A:number[]):number[]|null {
  const inv:number[]=[];
  for(let col=0;col<5;col++) {
    const e=[0,0,0,0,0]; e[col]=1;
    const x=solve5(A,e);
    if(!x) return null;
    for(let r=0;r<5;r++) inv[r*5+col]=x[r];
  }
  return inv;
}

/** 对称半正定 5×5 的 Cholesky（带抖动），失败退回对角。 */
export function chol5(S:number[]):number[] {
  for(let jitter=0;jitter<6;jitter++) {
    const add=jitter?1e-8*Math.pow(10,jitter):0;
    const L=new Array(25).fill(0);
    let ok=true;
    for(let i=0;i<5&&ok;i++) for(let j=0;j<=i;j++) {
      let s=S[i*5+j]+(i===j?add:0);
      for(let k=0;k<j;k++) s-=L[i*5+k]*L[j*5+k];
      if(i===j) { if(s<=0){ok=false;break;} L[i*5+j]=Math.sqrt(s); }
      else L[i*5+j]=s/L[j*5+j];
    }
    if(ok) return L;
  }
  const L=new Array(25).fill(0);
  for(let i=0;i<5;i++) L[i*5+i]=Math.sqrt(Math.max(S[i*5+i],1e-12));
  return L;
}

/* ---------- Levenberg–Marquardt 精化 ---------- */

type Fit = { cam:CamParams; rms:number; cov:number[] };

const PARAM_EPS=[1e-5,1e-5,1e-5,1e-3,1e-3];

function clampCam(cam:CamParams, w:number, h:number):CamParams {
  return {
    yaw:cam.yaw,
    pitch:Math.max(-1.4,Math.min(1.4,cam.pitch)),
    logZoom:Math.max(Math.log(.2),Math.min(Math.log(5),cam.logZoom)),
    ox:Math.max(-w/2,Math.min(w/2,cam.ox)),
    oy:Math.max(-h/2,Math.min(h/2,cam.oy)),
  };
}

function residuals(pts:Vec3[], marks:Px[], cam:CamParams, w:number, h:number):number[] {
  const r:number[]=[];
  for(let i=0;i<marks.length;i++) {
    const q=projectCam(pts[i],cam,w,h);
    r.push(q.x-marks[i].x, q.y-marks[i].y);
  }
  return r;
}

const rss=(r:number[])=>r.reduce((s,v)=>s+v*v,0);

export function fitCamera(pts:Vec3[], marks:Px[], seed:CamParams, w:number, h:number, maxIter=60):Fit|null {
  let cam=clampCam({...seed},w,h);
  let r=residuals(pts,marks,cam,w,h);
  let cost=rss(r), lambda=1e-3;
  const keys:(keyof CamParams)[]=['yaw','pitch','logZoom','ox','oy'];
  for(let iter=0;iter<maxIter;iter++) {
    // 数值雅可比（中心差分）
    const J:number[][]=r.map(()=>[0,0,0,0,0]);
    for(let p=0;p<5;p++) {
      const up={...cam}, dn={...cam};
      up[keys[p]]+=PARAM_EPS[p]; dn[keys[p]]-=PARAM_EPS[p];
      const ru=residuals(pts,marks,up,w,h), rd=residuals(pts,marks,dn,w,h);
      for(let i=0;i<r.length;i++) J[i][p]=(ru[i]-rd[i])/(2*PARAM_EPS[p]);
    }
    // 正规方程
    const JTJ=new Array(25).fill(0), JTr=new Array(5).fill(0);
    for(let i=0;i<r.length;i++) for(let a=0;a<5;a++) {
      JTr[a]+=J[i][a]*r[i];
      for(let b=0;b<5;b++) JTJ[a*5+b]+=J[i][a]*J[i][b];
    }
    let stepped=false;
    for(let attempt=0;attempt<8;attempt++) {
      const A=JTJ.slice();
      for(let d=0;d<5;d++) A[d*5+d]+=lambda*(JTJ[d*5+d]||1);
      const delta=solve5(A,JTr.map(v=>-v));
      if(!delta) { lambda*=10; continue; }
      const trial=clampCam({yaw:cam.yaw+delta[0],pitch:cam.pitch+delta[1],logZoom:cam.logZoom+delta[2],ox:cam.ox+delta[3],oy:cam.oy+delta[4]},w,h);
      const rt=residuals(pts,marks,trial,w,h), ct=rss(rt);
      if(ct<cost) {
        cam=trial; r=rt; cost=ct; lambda=Math.max(1e-7,lambda/3); stepped=true;
        if(Math.abs(delta[0])+Math.abs(delta[1])<1e-9&&Math.abs(delta[3])+Math.abs(delta[4])<1e-6) iter=maxIter;
        break;
      }
      lambda*=10;
    }
    if(!stepped) break;
  }
  // 协方差 Σ = σ²(JᵀJ)⁻¹
  const dof=Math.max(1,2*marks.length-5);
  const sigma2=cost/dof;
  const JTJ=new Array(25).fill(0);
  const J:number[][]=r.map(()=>[0,0,0,0,0]);
  for(let p=0;p<5;p++) {
    const up={...cam}, dn={...cam};
    up[keys[p]]+=PARAM_EPS[p]; dn[keys[p]]-=PARAM_EPS[p];
    const ru=residuals(pts,marks,up,w,h), rd=residuals(pts,marks,dn,w,h);
    for(let i=0;i<r.length;i++) J[i][p]=(ru[i]-rd[i])/(2*PARAM_EPS[p]);
  }
  for(let i=0;i<r.length;i++) for(let a=0;a<5;a++) for(let b=0;b<5;b++) JTJ[a*5+b]+=J[i][a]*J[i][b];
  for(let d=0;d<5;d++) JTJ[d*5+d]+=1e-10*(JTJ[d*5+d]||1);
  const inv=invert5(JTJ);
  const cov=inv?inv.map(v=>v*sigma2):[0,1,2,3,4].map(i=>{const row=new Array(5).fill(0);row[i]=sigma2;return row;}).flat();
  return { cam, rms:Math.sqrt(cost/(2*marks.length)), cov };
}

/* ---------- 候选搜索：周期平移 × 方向 × 网格种子 ---------- */

function zoomSeed(marks:Px[], radius:number, w:number, h:number):number {
  let rx=0, ry=0;
  for(const m of marks) for(const n of marks) { rx=Math.max(rx,Math.abs(m.x-n.x)); ry=Math.max(ry,Math.abs(m.y-n.y)); }
  const base=Math.min(w/6,h/4.8);
  const z=Math.max(rx,ry)/2/(base*Math.max(radius,.1));
  return Math.max(Math.log(.2),Math.min(Math.log(5),Math.log(z||1)));
}

/**
 * 用已知间距刻线搜索相机候选。
 * 每个（方向 × 周期平移）组合先网格粗搜取最优种子，再全部精化——
 * 圆环刻线完全相同时各周期严格简并，候选集如实保留全部周期，交给基准刻线或第二视角收窄。
 * @param seamMark 若非空，该标记序号被指定为 0 号刻线，周期平移随之固定
 */
export function searchCandidates(ticks:Vec3[], marks:Px[], w:number, h:number, radius:number, seamMark:number|null):Candidate[] {
  const T=ticks.length;
  const zSeed=zoomSeed(marks,radius,w,h);
  const shifts=seamMark===null?Array.from({length:T},(_,k)=>k):[0];
  const bestPerCombo=new Map<string,{fit:Fit;shift:number;dir:1|-1}>();
  for(const dir of [1,-1] as const) for(const shift of shifts) {
    const realShift=seamMark===null?shift:(((-dir*seamMark)%T)+T)%T;
    const pts=marks.map((_,j)=>ticks[(((realShift+dir*j)%T)+T)%T]);
    const key=dir+':'+realShift;
    for(let yi=0;yi<16;yi++) for(const pitch of [-.9,-.45,0,.45,.9]) {
      const seed:CamParams={ yaw:-Math.PI+yi*Math.PI/8, pitch, logZoom:zSeed, ox:0, oy:0 };
      const fit=fitCamera(pts,marks,seed,w,h,10);
      if(fit&&(!bestPerCombo.has(key)||fit.rms<bestPerCombo.get(key)!.fit.rms)) bestPerCombo.set(key,{fit,shift:realShift,dir});
    }
  }
  const refined:Candidate[]=[];
  for(const c of bestPerCombo.values()) {
    const pts=marks.map((_,j)=>ticks[(((c.shift+c.dir*j)%T)+T)%T]);
    const fit=fitCamera(pts,marks,c.fit.cam,w,h,60);
    if(!fit) continue;
    refined.push({
      cam:fit.cam, shift:c.shift, dir:c.dir, rms:fit.rms, cov:fit.cov,
      sigma:{ yaw:Math.sqrt(Math.max(fit.cov[0],0)), pitch:Math.sqrt(Math.max(fit.cov[6],0)), zoomPct:Math.sqrt(Math.max(fit.cov[12],0))*100 },
    });
  }
  // 去重：同周期同方向且参数几乎相同的解只留最优
  const kept:Candidate[]=[];
  for(const c of refined.sort((a,b)=>a.rms-b.rms)) {
    const dup=kept.some(k=>k.shift===c.shift&&k.dir===c.dir&&Math.abs(k.cam.yaw-c.cam.yaw)<.02&&Math.abs(k.cam.pitch-c.cam.pitch)<.02&&Math.abs(k.cam.logZoom-c.cam.logZoom)<.02);
    if(!dup) kept.push(c);
  }
  return kept;
}
