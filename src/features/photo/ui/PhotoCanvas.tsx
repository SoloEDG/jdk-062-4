import type { Candidate, Photo, Px } from '../model/types';
import { boundaryPoint, SLICES } from '../../frames';
import { projectCam } from '../lib/camera';

/**
 * 原照 + 校正叠加层。点击坐标始终换算回照片像素，保证定位回到各自原照。
 */
export function PhotoCanvas({photo, candidate, tickCount, marksVisible, measurePoints, pending, focus, onClick}:{
  photo:Photo;
  candidate:Candidate|null;
  tickCount:number;
  marksVisible:boolean;
  measurePoints:{p:Px;id:number}[];   // 已确认量测的端点
  pending:Px|null;                     // 待配对量测点
  focus:Px|null;                       // 定位闪烁点
  onClick:(p:Px)=>void;
}) {
  const frame=photo.frames.find(f=>f.id===photo.frameId)??photo.frames[0];
  const step=SLICES/tickCount;
  // 采用候选相机时，把模型刻线与环边投影回照片，直观检验拟合
  const overlay=candidate?{
    ring:Array.from({length:SLICES+1},(_,i)=>projectCam(boundaryPoint(frame,i%SLICES),candidate.cam,photo.w,photo.h)),
    ticks:Array.from({length:tickCount},(_,i)=>({ i, q:projectCam(boundaryPoint(frame,i*step),candidate.cam,photo.w,photo.h) })),
  }:null;
  return <div className="photo-stage">
    <img src={photo.dataUrl} alt={photo.name} draggable={false}
      onClick={e=>{
        const r=e.currentTarget.getBoundingClientRect();
        onClick({ x:(e.clientX-r.left)*photo.w/r.width, y:(e.clientY-r.top)*photo.h/r.height });
      }}/>
    <svg viewBox={`0 0 ${photo.w} ${photo.h}`} aria-hidden="true">
      {overlay&&<>
        <polyline points={overlay.ring.map(q=>`${q.x},${q.y}`).join(' ')} fill="none" stroke="#4dd0a4" strokeWidth={photo.w/400} strokeDasharray={`${photo.w/160} ${photo.w/160}`}/>
        {overlay.ticks.map(({i,q})=><g key={i}>
          <circle cx={q.x} cy={q.y} r={photo.w/200} fill="none" stroke="#4dd0a4" strokeWidth={photo.w/600}/>
          <text x={q.x+photo.w/120} y={q.y-photo.w/160} fontSize={photo.w/60} fill="#4dd0a4">{i}</text>
        </g>)}
      </>}
      {marksVisible&&photo.marks.map((m,i)=><g key={i}>
        <circle cx={m.x} cy={m.y} r={photo.w/160} fill={photo.seam===i?'#ffd3a0':'#ff7d6b'} stroke="#202c48" strokeWidth={photo.w/800}/>
        <text x={m.x+photo.w/100} y={m.y+photo.w/90} fontSize={photo.w/55} fill="#fff">{i+1}</text>
      </g>)}
      {measurePoints.map(({p,id})=><g key={id}>
        <rect x={p.x-photo.w/180} y={p.y-photo.w/180} width={photo.w/90} height={photo.w/90} fill="none" stroke="#ffd3a0" strokeWidth={photo.w/500} transform={`rotate(45 ${p.x} ${p.y})`}/>
        <text x={p.x+photo.w/110} y={p.y-photo.w/140} fontSize={photo.w/55} fill="#ffd3a0">M{id}</text>
      </g>)}
      {pending&&<circle cx={pending.x} cy={pending.y} r={photo.w/140} fill="none" stroke="#ffd3a0" strokeWidth={photo.w/600} strokeDasharray={`${photo.w/200} ${photo.w/200}`}/>}
      {focus&&<circle cx={focus.x} cy={focus.y} r={photo.w/90} fill="none" stroke="#ffe9c7" strokeWidth={photo.w/400} strokeDasharray={`${photo.w/120} ${photo.w/120}`}/>}
    </svg>
  </div>;
}
