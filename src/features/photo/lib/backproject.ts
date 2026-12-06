import type { Frame, Surface, Vec3 } from '../../../shared/types';
import { cross, dot, sub } from '../../../shared/vector';
import type { CamParams, Px } from '../model/types';
import { chol5, pixelRay } from './camera';

type Ray = { o:Vec3; d:Vec3 };

/** 射线到圆环（水平圆）的最近点：先 256 等分粗搜，再黄金分割精化。
 *  返回圆上点（模型锚定）与射线上点（表观位置，其 y 随相机残差变化，用于诚实的抬高不确定度）。 */
export function rayRing(ray:Ray, frame:Frame):{ point:Vec3; rayPoint:Vec3; angle:number; miss:number } {
  const { center, radius:r } = frame;
  const at=(th:number):Vec3=>({ x:center.x+r*Math.cos(th), y:center.y, z:center.z+r*Math.sin(th) });
  const solve=(th:number)=>{
    const q=at(th);
    const t=Math.max(0,dot(sub(q,ray.o),ray.d));
    const p={ x:ray.o.x+ray.d.x*t, y:ray.o.y+ray.d.y*t, z:ray.o.z+ray.d.z*t };
    const dx=q.x-p.x, dy=q.y-p.y, dz=q.z-p.z;
    return { p, miss2:dx*dx+dy*dy+dz*dz };
  };
  let best=0, bestV=Infinity;
  for(let i=0;i<256;i++) {
    const th=i/256*Math.PI*2, v=solve(th).miss2;
    if(v<bestV) { bestV=v; best=th; }
  }
  // 黄金分割精化（在粗搜最佳值附近的一个网格内）
  const w0=Math.PI*2/256;
  let lo=best-w0, hi=best+w0;
  const gr=(Math.sqrt(5)-1)/2;
  let c=hi-gr*(hi-lo), d=lo+gr*(hi-lo);
  for(let i=0;i<60;i++) {
    if(solve(c).miss2<solve(d).miss2) { hi=d; d=c; c=hi-gr*(hi-lo); }
    else { lo=c; c=d; d=lo+gr*(hi-lo); }
  }
  const th=(lo+hi)/2;
  const { p, miss2 }=solve(th);
  return { point:at(th), rayPoint:p, angle:((th%(Math.PI*2))+Math.PI*2)%(Math.PI*2), miss:Math.sqrt(miss2) };
}

/** 射线与膜面网格求交（Möller–Trumbore），返回最近交点及其所属顶点索引。 */
export function rayMesh(ray:Ray, surface:Surface):{ point:Vec3; vi:number }|null {
  const V=surface.vertices;
  let bestT=Infinity, hit:Vec3|null=null, vi=-1;
  for(const [ia,ib,ic] of surface.triangles) {
    const a=V[ia], b=V[ib], c=V[ic];
    const e1=sub(b,a), e2=sub(c,a);
    const p=cross(ray.d,e2);
    const det=dot(e1,p);
    if(Math.abs(det)<1e-12) continue;
    const inv=1/det, s=sub(ray.o,a);
    const u=dot(s,p)*inv;
    if(u<0||u>1) continue;
    const q=cross(s,e1);
    const v=dot(ray.d,q)*inv;
    if(v<0||u+v>1) continue;
    const t=dot(e2,q)*inv;
    if(t>1e-9&&t<bestT) {
      bestT=t; vi=ia;
      hit={ x:ray.o.x+ray.d.x*t, y:ray.o.y+ray.d.y*t, z:ray.o.z+ray.d.z*t };
    }
  }
  return hit?{ point:hit, vi }:null;
}

/** 正态分布采样（Box–Muller）。 */
function gauss():number {
  let u=0;
  while(!u) u=Math.random();
  return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*Math.random());
}

export type CloudResult = { mean:Vec3; sigma:number; sigmaY:number; samples:Vec3[] };

/**
 * Monte-Carlo 误差传播：相机参数 ~ N(θ̂, Σ)，点击噪声 σ≈1.5px，
 * 对每个样本反投影，统计三维点云的离散度。
 */
export function cloudFromCam(cam:CamParams, cov:number[], u:number, v:number, w:number, h:number, project:(ray:Ray)=>Vec3|null, n=240):CloudResult|null {
  const L=chol5(cov);
  const keys:(keyof CamParams)[]=['yaw','pitch','logZoom','ox','oy'];
  const base=[cam.yaw,cam.pitch,cam.logZoom,cam.ox,cam.oy];
  const samples:Vec3[]=[];
  const anchor=project(pixelRay(u,v,cam,w,h));
  if(!anchor) return null;
  for(let s=0;s<n;s++) {
    const z=[gauss(),gauss(),gauss(),gauss(),gauss()];
    const cam2={...cam};
    for(let i=0;i<5;i++) {
      let d=0;
      for(let k=0;k<=i;k++) d+=L[i*5+k]*z[k];
      cam2[keys[i]]=base[i]+d;
    }
    const p=project(pixelRay(u+gauss()*1.5, v+gauss()*1.5, cam2, w, h));
    // 反投影可能偶尔脱靶（射线掠过膜面），丢弃离群样本
    if(p&&Math.hypot(p.x-anchor.x,p.y-anchor.y,p.z-anchor.z)<2) samples.push(p);
  }
  if(samples.length<24) return { mean:anchor, sigma:0, sigmaY:0, samples:[anchor] };
  const mean={ x:0, y:0, z:0 };
  for(const p of samples) { mean.x+=p.x/samples.length; mean.y+=p.y/samples.length; mean.z+=p.z/samples.length; }
  let varT=0, varY=0;
  for(const p of samples) {
    const dx=p.x-mean.x, dy=p.y-mean.y, dz=p.z-mean.z;
    varT+=(dx*dx+dy*dy+dz*dz)/samples.length;
    varY+=dy*dy/samples.length;
  }
  return { mean, sigma:Math.sqrt(varT), sigmaY:Math.sqrt(varY), samples };
}

/** 由像素点与相机得到带不确定度的三维点。环边取射线上的表观最近点（含真实高度不确定度）。 */
export function locate(kind:'ring'|'film', photo:{w:number;h:number;frames:Frame[];surface:Surface;frameId:number}, cam:CamParams, cov:number[], p:Px):CloudResult|null {
  const frame=photo.frames.find(f=>f.id===photo.frameId)??photo.frames[0];
  const proj=(ray:Ray)=>kind==='ring'?rayRing(ray,frame).rayPoint:(rayMesh(ray,photo.surface)?.point??null);
  return cloudFromCam(cam,cov,p.x,p.y,photo.w,photo.h,proj);
}
