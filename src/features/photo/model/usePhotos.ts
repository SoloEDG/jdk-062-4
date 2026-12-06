import { useMemo, useState } from 'react';
import type { Frame, Surface, Vec3 } from '../../../shared/types';
import { SLICES, boundaryPoint } from '../../frames';
import type { Calibration, Candidate, MeasureEnd, Measurement, Photo, Px } from './types';
import { searchCandidates } from '../lib/camera';
import { locate } from '../lib/backproject';

let nextId=1;

export type JointPair = { ia:number; ib:number; score:number };
export type JointResult = { aId:number; bId:number; lockRig:boolean; pairs:JointPair[] };

const TICK_OPTIONS=[8,14,28,56];

export function usePhotos() {
  const [photos,setPhotos]=useState<Photo[]>([]);
  const [calibs,setCalibs]=useState<Record<number,Calibration>>({});
  const [activeId,setActiveId]=useState<number|null>(null);
  const [tickCount,setTickCount]=useState(28);
  const [measureMode,setMeasureMode]=useState<'off'|'ring'|'film'>('off');
  const [pending,setPending]=useState<MeasureEnd|null>(null);
  const [measurements,setMeasurements]=useState<Measurement[]>([]);
  const [focus,setFocus]=useState<{photoId:number;p:Px;n:number}|null>(null);
  const [joint,setJoint]=useState<JointResult|null>(null);
  const [status,setStatus]=useState('上传实拍或生成试拍，然后沿环边依次点击可见刻线。');

  const active=useMemo(()=>photos.find(p=>p.id===activeId)??null,[photos,activeId]);

  function addPhoto(p:Omit<Photo,'id'>) {
    const photo={...p,id:nextId++};
    setPhotos(ps=>[...ps,photo]);
    setActiveId(photo.id);
    setStatus(`已加入「${photo.name}」，请沿环边依次点击刻线（点中已有标记可设为/取消基准刻线）。`);
  }

  function removePhoto(id:number) {
    setPhotos(ps=>ps.filter(p=>p.id!==id));
    setCalibs(cs=>{const n={...cs};delete n[id];return n;});
    setMeasurements(ms=>ms.filter(m=>m.a.photoId!==id&&m.b.photoId!==id));
    setPending(pe=>pe?.photoId===id?null:pe);
    setJoint(j=>j&&(j.aId===id||j.bId===id)?null:j);
    setFocus(f=>f?.photoId===id?null:f);
    if(activeId===id) setActiveId(null);
  }

  function patchPhoto(id:number, patch:Partial<Photo>) {
    setPhotos(ps=>ps.map(p=>p.id===id?{...p,...patch}:p));
  }

  /** 校正模式下的点击：靠近已有标记 → 切换基准刻线；否则追加标记。 */
  function clickMark(photo:Photo, p:Px) {
    const hitR=Math.max(10,photo.w/120);
    const hit=photo.marks.findIndex(m=>Math.hypot(m.x-p.x,m.y-p.y)<hitR);
    if(hit>=0) {
      patchPhoto(photo.id,{seam:photo.seam===hit?null:hit});
      setStatus(photo.seam===hit?`已取消 #${hit+1} 的基准刻线指定。`:`已将 #${hit+1} 指定为基准刻线（模型 0 号，金色支点），周期平移随之固定。`);
      return;
    }
    patchPhoto(photo.id,{marks:[...photo.marks,p]});
    const n=photo.marks.length+1;
    setStatus(n<4?`已记录 ${n} 个刻线，至少 4 个才能稳定校正。`:`已记录 ${n} 个刻线，可以运行相机校正。`);
  }

  function calibrate(photo:Photo) {
    if(photo.marks.length<3) { setStatus('至少需要 3 个刻线标记（建议 4 个以上）。'); return; }
    const frame=photo.frames.find(f=>f.id===photo.frameId)??photo.frames[0];
    const step=SLICES/tickCount;
    const ticks=Array.from({length:tickCount},(_,i)=>boundaryPoint(frame,i*step));
    const candidates=searchCandidates(ticks,photo.marks,photo.w,photo.h,frame.radius,photo.seam);
    if(!candidates.length) { setStatus('未能拟合：请检查标记顺序是否沿同一方向、刻线数是否正确。'); return; }
    setCalibs(cs=>({...cs,[photo.id]:{ran:true,tickCount,candidates,chosen:0}}));
    const best=candidates[0];
    const ambiguous=candidates.filter(c=>c.rms<best.rms*1.5+0.5).length>1;
    setStatus(`校正完成：最优残差 ${best.rms.toFixed(2)}px，σ(俯仰)=${(best.sigma.pitch*180/Math.PI).toFixed(2)}°。`+(ambiguous?'存在残差相近的多个周期候选——请指定基准刻线，或加入第二视角联合收窄。':'候选唯一，可放心量测。'));
  }

  function chosenCam(photoId:number):Candidate|null {
    const c=calibs[photoId];
    return c?.candidates?.[c.chosen]??null;
  }

  function changeMeasureMode(mode:'off'|'ring'|'film') {
    setMeasureMode(mode);
    setPending(null);
    if(mode!=='off') setStatus(mode==='ring'?'环边高度：先在一张照片中点击环边，再到另一作品照片中点击同一根环边。':'膜面位移：先在一张照片中点击膜面，再到另一作品照片中点击对应位置。');
  }

  function chooseCandidate(photoId:number, idx:number) {
    setCalibs(cs=>cs[photoId]?{...cs,[photoId]:{...cs[photoId],chosen:idx}}:cs);
  }

  function modelDelta(kind:'ring'|'film', pa:Photo, pb:Photo, a3:Vec3):Vec3|null {
    if(kind==='ring') {
      const fa=pa.frames.find(f=>f.id===pa.frameId)??pa.frames[0];
      const fb=pb.frames.find(f=>f.id===pb.frameId)??pb.frames[0];
      return { x:fb.center.x-fa.center.x, y:fb.center.y-fa.center.y, z:fb.center.z-fa.center.z };
    }
    // 膜面：同一网格拓扑下取最近顶点的对应点
    let vi=0, best=Infinity;
    pa.surface.vertices.forEach((v,i)=>{
      const d=(v.x-a3.x)**2+(v.y-a3.y)**2+(v.z-a3.z)**2;
      if(d<best) { best=d; vi=i; }
    });
    const va=pa.surface.vertices[vi], vb=pb.surface.vertices[vi];
    return vb?{ x:vb.x-va.x, y:vb.y-va.y, z:vb.z-va.z }:null;
  }

  function clickMeasure(photo:Photo, p:Px) {
    const kind=measureMode==='off'?null:measureMode;
    if(!kind) return;
    if(!chosenCam(photo.id)) { setStatus('请先对这张照片运行相机校正。'); return; }
    if(!pending) {
      setPending({photoId:photo.id,p});
      setStatus('已记录第一点，请在另一作品的照片上点击对应点。');
      return;
    }
    const pa=photos.find(x=>x.id===pending.photoId)!;
    if(pa.side===photo.side) {
      setPending({photoId:photo.id,p});
      setStatus('两次点击须分别属于当前形态与对比作品，已改用新点击作为第一点。');
      return;
    }
    const ca=chosenCam(pa.id)!, cb=chosenCam(photo.id)!;
    const la=locate(kind,pa,ca.cam,ca.cov,pending.p);
    const lb=locate(kind,photo,cb.cam,cb.cov,p);
    if(!la||!lb) { setStatus('反投影失败：射线未命中膜面，或样本过度发散。请调整点击位置。'); setPending(null); return; }
    const delta={ x:lb.mean.x-la.mean.x, y:lb.mean.y-la.mean.y, z:lb.mean.z-la.mean.z };
    const sigma=Math.hypot(la.sigma,lb.sigma), sigmaY=Math.hypot(la.sigmaY,lb.sigmaY);
    const m:Measurement={
      id:nextId++, kind, a:pending, b:{photoId:photo.id,p},
      pa:la.mean, pb:lb.mean, delta, sigma, sigmaY,
      confirmed:Math.hypot(delta.x,delta.y,delta.z)>2*sigma,
      modelDelta:modelDelta(kind,pa,photo,la.mean),
    };
    setMeasurements(ms=>[...ms,m]);
    setPending(null);
    setStatus(`量测完成：|Δ|=${Math.hypot(delta.x,delta.y,delta.z).toFixed(3)}，2σ=${(2*sigma).toFixed(3)} → ${m.confirmed?'位移超出校正误差，可确认':'位移在校正误差范围内，不可确认'}。`);
  }

  /** 面板点击分发：量测模式走量测，否则走刻线标记。 */
  function clickPhoto(photo:Photo, p:Px) {
    if(measureMode==='off') clickMark(photo,p);
    else clickMeasure(photo,p);
  }

  /**
   * 联合收窄：同一作品两张不同视角照片的候选配对打分。
   * 圆环刻线完全相同时，单照片的周期歧义是严格简并——
   * 基准刻线锚定单张照片的绝对相位；已知转台转角把相位关系传播到另一张；机位约束作软排序。
   */
  function jointNarrow(aId:number, bId:number, lockRig:boolean, dYaw:number|null) {
    const ca=calibs[aId], cb=calibs[bId];
    const pa=photos.find(p=>p.id===aId), pb=photos.find(p=>p.id===bId);
    if(!ca?.candidates.length||!cb?.candidates.length||!pa||!pb) { setStatus('请先对两张照片分别完成相机校正。'); return; }
    const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a));
    const pairs:JointPair[]=[];
    ca.candidates.forEach((c1,ia)=>cb.candidates.forEach((c2,ib)=>{
      const rms=Math.sqrt((c1.rms**2*pa.marks.length+c2.rms**2*pb.marks.length)/(pa.marks.length+pb.marks.length));
      const rig=lockRig?8*(Math.abs(c1.cam.pitch-c2.cam.pitch)+Math.abs(c1.cam.logZoom-c2.cam.logZoom)):0;
      const turn=dYaw===null?0:40*Math.abs(wrap(c2.cam.yaw-c1.cam.yaw-dYaw));
      pairs.push({ia,ib,score:rms+rig+turn});
    }));
    pairs.sort((x,y)=>x.score-y.score);
    setJoint({aId,bId,lockRig,pairs:pairs.slice(0,6)});
    setStatus(dYaw!==null
      ?'已用已知转台转角联合打分：一张照片的基准刻线 + 转角约束可把绝对相位传播到另一张。'
      :'未给转台转角：联合残差只能排序，完全相同刻线的周期歧义需基准刻线或已知转角才能破除。');
  }

  function applyJoint() {
    if(!joint||!joint.pairs.length||!calibs[joint.aId]?.candidates?.length||!calibs[joint.bId]?.candidates?.length) return;
    const top=joint.pairs[0];
    setCalibs(cs=>({
      ...cs,
      [joint.aId]:{...cs[joint.aId],chosen:top.ia},
      [joint.bId]:{...cs[joint.bId],chosen:top.ib},
    }));
    setStatus('已采用最优联合候选组合。');
  }

  return {
    photos,calibs,active,activeId,setActiveId,tickCount,setTickCount,TICK_OPTIONS,
    measureMode,changeMeasureMode,pending,measurements,setMeasurements,focus,setFocus,
    joint,setJoint,status,setStatus,
    addPhoto,removePhoto,patchPhoto,clickPhoto,calibrate,chosenCam,chooseCandidate,jointNarrow,applyJoint,
    cancelPending:()=>{setPending(null);setStatus('已取消待配对的量测点。');},
  };
}

export type PhotoState = ReturnType<typeof usePhotos>;

/** 组装一张新照片（快照拍摄时刻的模型）。 */
export function makePhoto(side:Photo['side'], name:string, dataUrl:string, w:number, h:number, frames:Frame[], surface:Surface, frameId:number, truth?:Photo['truth']):Omit<Photo,'id'> {
  return { side, name, dataUrl, w, h, frames:structuredClone(frames), surface:structuredClone(surface), frameId, marks:[], seam:null, truth };
}
