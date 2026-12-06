import { useRef, useState } from 'react';
import type { Frame, Surface, View, Work } from '../../../shared/types';
import { makePhoto, usePhotos } from '../model/usePhotos';
import { camToView } from '../lib/camera';
import { renderTestShot } from '../lib/testshot';
import { PhotoCanvas } from './PhotoCanvas';

const deg=(r:number)=>r*180/Math.PI;
const fmt=(v:number,n=3)=>v.toFixed(n);
const len=(v:{x:number;y:number;z:number})=>Math.hypot(v.x,v.y,v.z);

export function PhotoPanel({frames,surface,comparison,selected,view,changeView}:{
  frames:Frame[]; surface:Surface; comparison:Work|null; selected:number; view:View;
  changeView:(v:Partial<View>)=>void;
}) {
  const st=usePhotos();
  const [side,setSide]=useState<'current'|'compare'>('current');
  const [jointA,setJointA]=useState<number|''>('');
  const [jointB,setJointB]=useState<number|''>('');
  const [lockRig,setLockRig]=useState(true);
  const [dYawDeg,setDYawDeg]=useState('');
  const fileRef=useRef<HTMLInputElement>(null);

  const effSide:'current'|'compare'=side==='compare'&&!comparison?'current':side;
  const srcFor=(s:'current'|'compare')=>s==='current'?{frames,surface}:{frames:comparison!.frames,surface:comparison!.surface};
  const active=st.active;
  const activeCalib=active?st.calibs[active.id]:null;
  const activeCandidate=active&&activeCalib?activeCalib.candidates[activeCalib.chosen]??null:null;

  function upload(file:File) {
    const reader=new FileReader();
    reader.onload=()=>{
      const img=new Image();
      img.onload=()=>{
        const src=srcFor(effSide);
        st.addPhoto(makePhoto(effSide,file.name,reader.result as string,img.naturalWidth,img.naturalHeight,src.frames,src.surface,selected));
      };
      img.src=reader.result as string;
    };
    reader.readAsDataURL(file);
  }

  function testShot(otherView:boolean) {
    const src=srcFor(effSide);
    const w=1200,h=800;
    const basePhoto=Math.min(w/6,h/4.8), baseView=Math.min(1000/6,650/4.8);
    const cam={
      yaw:view.yaw+(otherView?.9:0),
      pitch:Math.max(-1.1,Math.min(1.1,view.pitch+(otherView?.18:0))),
      logZoom:Math.log(view.zoom*baseView/basePhoto), ox:0, oy:0,
    };
    const dataUrl=renderTestShot(src.frames,src.surface,cam,st.tickCount,w,h);
    const name=`试拍 ${Math.round(deg(cam.yaw))}°/${Math.round(deg(cam.pitch))}°`;
    st.addPhoto(makePhoto(effSide,name,dataUrl,w,h,src.frames,src.surface,selected,cam));
  }

  const sideName=(s:'current'|'compare')=>s==='current'?'当前形态':(comparison?.title??'对比作品');
  const photosOf=(s:'current'|'compare')=>st.photos.filter(p=>p.side===s);
  const jointOptionsB=()=>{
    const a=st.photos.find(p=>p.id===jointA);
    return st.photos.filter(p=>p.id!==jointA&&(!a||p.side===a.side));
  };

  return <section className="panel photo-panel"><h2>照片校正与量测</h2>
    <div className="tabs">
      <button aria-pressed={effSide==='current'} onClick={()=>setSide('current')}>当前形态</button>
      <button aria-pressed={effSide==='compare'} disabled={!comparison} onClick={()=>setSide('compare')}>{comparison?comparison.title:'对比作品（未选）'}</button>
    </div>
    <div className="pair">
      <button onClick={()=>fileRef.current?.click()}>上传实拍</button>
      <button onClick={()=>testShot(false)}>试拍·当前视角</button>
      <button onClick={()=>testShot(true)}>试拍·另一视角</button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e=>{const f=e.target.files?.[0];if(f)upload(f);e.target.value='';}}/>
    </div>
    <label>环上刻线数（已知等间距）<select value={st.tickCount} onChange={e=>st.setTickCount(+e.target.value)}>{st.TICK_OPTIONS.map(t=><option key={t} value={t}>{t} 条 · 间隔 {(360/t).toFixed(1)}°</option>)}</select></label>
    {st.photos.length>0&&<div className="photo-thumbs">
      {(['current','compare'] as const).map(s=>photosOf(s).length>0&&<div key={s} className="thumb-group"><small>{sideName(s)}</small><div className="pair">
        {photosOf(s).map(p=><span key={p.id} className="thumb"><button aria-pressed={p.id===st.activeId} onClick={()=>st.setActiveId(p.id)}>{p.name}</button><button aria-label="删除照片" onClick={()=>st.removePhoto(p.id)}>×</button></span>)}
      </div></div>)}
    </div>}

    {active&&<div className="photo-work">
      <div className="photo-left">
        <PhotoCanvas photo={active} candidate={activeCandidate} tickCount={activeCalib?.tickCount??st.tickCount}
          marksVisible={st.measureMode==='off'}
          measurePoints={st.measurements.flatMap(m=>[m.a,m.b].filter(e=>e.photoId===active.id).map(e=>({p:e.p,id:m.id})))}
          pending={st.pending?.photoId===active.id?st.pending.p:null}
          focus={st.focus?.photoId===active.id?st.focus.p:null}
          onClick={p=>st.clickPhoto(active,p)}/>
        <small>{active.name} · {active.w}×{active.h} · 目标线框
          <select value={active.frameId} onChange={e=>st.patchPhoto(active.id,{frameId:+e.target.value})}>
            {active.frames.map(f=><option key={f.id} value={f.id}>线框 {f.id}</option>)}
          </select>
        </small>
      </div>
      <div className="photo-right">
        <div className="pair">
          <button disabled={!active.marks.length} onClick={()=>st.patchPhoto(active.id,{marks:active.marks.slice(0,-1),seam:active.seam===active.marks.length-1?null:active.seam})}>撤销标记</button>
          <button disabled={!active.marks.length} onClick={()=>st.patchPhoto(active.id,{marks:[],seam:null})}>清空</button>
          <button className="primary" disabled={active.marks.length<3} onClick={()=>st.calibrate(active)}>校正相机（{active.marks.length} 个刻线）</button>
        </div>
        {active.seam!==null&&<small>基准刻线：#{active.seam+1} → 模型 0 号刻线，周期已锚定。</small>}
        {active.truth&&activeCandidate&&<small>试拍真值 yaw {fmt(deg(active.truth.yaw),1)}° · pitch {fmt(deg(active.truth.pitch),1)}° ｜ 校正值 yaw {fmt(deg(activeCandidate.cam.yaw),1)}° · pitch {fmt(deg(activeCandidate.cam.pitch),1)}°</small>}
        {activeCalib&&<div className="cand-list"><h3>相机候选（{activeCalib.candidates.length}）</h3>
          {activeCalib.candidates.map((c,i)=><div key={i} className={'cand'+(i===activeCalib.chosen?' chosen':'')} onClick={()=>st.chooseCandidate(active.id,i)}>
            <span>yaw {fmt(deg(c.cam.yaw),1)}° · pitch {fmt(deg(c.cam.pitch),1)}° · 缩放 {fmt(Math.exp(c.cam.logZoom),2)} · 残差 {fmt(c.rms,2)}px · σ俯仰 {fmt(deg(c.sigma.pitch),2)}° · 周期k={c.shift}{c.dir<0?' · 反向':''}</span>
            <button onClick={e=>{e.stopPropagation();changeView(camToView(c.cam,active.w,active.h));}}>应用到三维观察</button>
          </div>)}
        </div>}
      </div>
    </div>}

    {st.photos.length>=2&&<div className="joint"><h3>第二视角联合收窄（同一作品）</h3>
      <small>刻线完全相同时单张照片的周期歧义无法自解：在一张照片中指定基准刻线（点中已有标记切换），再给出两张照片间的转台转角，即可把绝对相位传播到另一张。</small>
      <div className="pair">
        <select value={jointA} onChange={e=>setJointA(e.target.value?+e.target.value:'')}><option value="">照片 A</option>{st.photos.map(p=><option key={p.id} value={p.id}>{sideName(p.side)} · {p.name}</option>)}</select>
        <select value={jointB} onChange={e=>setJointB(e.target.value?+e.target.value:'')}><option value="">照片 B</option>{jointOptionsB().map(p=><option key={p.id} value={p.id}>{sideName(p.side)} · {p.name}</option>)}</select>
        <label className="inline"><input type="checkbox" checked={lockRig} onChange={e=>setLockRig(e.target.checked)}/> 同机位高度与距离</label>
        <input className="dyaw" type="number" step="1" placeholder="转台转角°（可空）" value={dYawDeg} onChange={e=>setDYawDeg(e.target.value)}/>
        <button disabled={jointA===''||jointB===''} onClick={()=>st.jointNarrow(jointA as number,jointB as number,lockRig,dYawDeg===''?null:+dYawDeg*Math.PI/180)}>联合收窄</button>
        {st.joint&&<button className="primary" onClick={st.applyJoint}>采用最优组合</button>}
      </div>
      {st.joint&&<div className="cand-list">{st.joint.pairs.map((pr,i)=><div key={i} className="cand"><span>A#{pr.ia+1} × B#{pr.ib+1} · 联合得分 {fmt(pr.score,2)}</span></div>)}</div>}
    </div>}

    <div className="measure"><h3>位移量测（当前形态 × 对比作品）</h3>
      {!comparison&&<small>请先在「作品记录」中选择一件作品进行对比，再量测两次作品间的位移。</small>}
      {comparison&&<div className="pair">
        <button aria-pressed={st.measureMode==='ring'} onClick={()=>st.changeMeasureMode(st.measureMode==='ring'?'off':'ring')}>环边高度</button>
        <button aria-pressed={st.measureMode==='film'} onClick={()=>st.changeMeasureMode(st.measureMode==='film'?'off':'film')}>膜面位移</button>
        {st.pending&&<button onClick={st.cancelPending}>取消待配对点</button>}
      </div>}
      {st.measurements.length>0&&<div className="cand-list">
        {st.measurements.map(m=><div key={m.id} className="cand measure-row">
          <span>
            M{m.id} {m.kind==='ring'?'环边':'膜面'} · |Δ|={fmt(len(m.delta))} · 2σ={fmt(2*m.sigma)} · Δy={fmt(m.delta.y)} · 2σy={fmt(2*m.sigmaY)}
            {' '}<strong className={m.kind==='ring'?(Math.abs(m.delta.y)>2*m.sigmaY?'ok':'no'):(m.confirmed?'ok':'no')}>
              {m.kind==='ring'?(Math.abs(m.delta.y)>2*m.sigmaY?'抬高可确认':'抬高不可确认'):(m.confirmed?'位移可确认':'误差内·不可确认')}
            </strong>
            {m.modelDelta&&<small>模型记录差 |Δ|={fmt(len(m.modelDelta))} · Δy={fmt(m.modelDelta.y)}</small>}
          </span>
          <span className="pair">
            <button onClick={()=>{st.setActiveId(m.a.photoId);st.setFocus({photoId:m.a.photoId,p:m.a.p,n:Date.now()});}}>定位·当前</button>
            <button onClick={()=>{st.setActiveId(m.b.photoId);st.setFocus({photoId:m.b.photoId,p:m.b.p,n:Date.now()});}}>定位·对比</button>
          </span>
        </div>)}
      </div>}
    </div>
    <p role="status">{st.status}</p>
  </section>;
}
