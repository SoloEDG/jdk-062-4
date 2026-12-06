import type { Frame, Surface } from '../../../shared/types';
import { SLICES, boundaryPoint } from '../../frames';
import type { CamParams } from '../model/types';
import { projectCam } from './camera';

/**
 * 生成一张"试拍照片"：从指定相机渲染当前模型（膜面淡色、线框、等距刻线、金色基准刻线）。
 * 用于在没有实拍时演练与自检校正流程；真实照片请走上传通道。
 */
export function renderTestShot(frames:Frame[], surface:Surface, cam:CamParams, tickCount:number, w=1200, h=800):string {
  const canvas=document.createElement('canvas');
  canvas.width=w; canvas.height=h;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#0e1930';
  ctx.fillRect(0,0,w,h);
  // 膜面
  const pts=surface.vertices.map(p=>projectCam(p,cam,w,h));
  const depth=surface.vertices.map(p=>{
    const c=Math.cos(cam.yaw), s=Math.sin(cam.yaw);
    return p.y*Math.sin(cam.pitch)+(p.z*c-p.x*s)*Math.cos(cam.pitch);
  });
  const tris=surface.triangles.map((t,i)=>({t,z:(depth[t[0]]+depth[t[1]]+depth[t[2]])/3,i})).sort((a,b)=>a.z-b.z);
  for(const {t} of tris) {
    const a=pts[t[0]], b=pts[t[1]], c=pts[t[2]];
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.lineTo(c.x,c.y); ctx.closePath();
    ctx.fillStyle='hsla(200,60%,72%,.30)';
    ctx.fill();
  }
  // 线框与刻线
  const step=SLICES/tickCount;
  for(const f of frames) {
    ctx.beginPath();
    for(let i=0;i<=SLICES;i++) {
      const q=projectCam(boundaryPoint(f,i%SLICES),cam,w,h);
      if(i) ctx.lineTo(q.x,q.y); else ctx.moveTo(q.x,q.y);
    }
    ctx.strokeStyle='#9db6d4'; ctx.lineWidth=2.5; ctx.stroke();
    for(let i=0;i<tickCount;i++) {
      const q=projectCam(boundaryPoint(f,i*step),cam,w,h);
      ctx.beginPath(); ctx.arc(q.x,q.y,i===0?7:4.5,0,Math.PI*2);
      ctx.fillStyle=i===0?'#ffd3a0':'#e8f0fb';
      ctx.fill();
      if(i===0) { ctx.strokeStyle='#8a6a30'; ctx.lineWidth=1.5; ctx.stroke(); }
    }
  }
  return canvas.toDataURL('image/png');
}
