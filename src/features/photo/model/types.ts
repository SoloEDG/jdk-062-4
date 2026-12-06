import type { Frame, Surface, Vec3 } from '../../../shared/types';

/** 相机参数：与三维观察相同的针孔模型（相机位于视空间 z=+5 看向原点），ox/oy 为照片未对正的像素平移。 */
export type CamParams = { yaw:number; pitch:number; logZoom:number; ox:number; oy:number };

/** 照片像素坐标。 */
export type Px = { x:number; y:number };

/** 一张实拍（或试拍）照片。frames/surface 为拍摄时刻的模型快照，校正与量测只认这份快照。 */
export type Photo = {
  id:number;
  side:'current'|'compare';        // 属于当前形态还是对比作品
  name:string;
  dataUrl:string;
  w:number; h:number;
  frames:Frame[];                  // 拍摄时的线框快照
  surface:Surface;                 // 拍摄时的膜面快照
  frameId:number;                  // 刻线所在的目标线框
  marks:Px[];                      // 依次点击的刻线像素
  seam:number|null;                // 被标记为基准刻线（模型 0 号刻线，金色支点）的标记序号
  truth?:CamParams;                // 试拍照片的真实相机，用于自检
};

/** 一个相机候选：某个周期平移 + 方向下精化出的解。 */
export type Candidate = {
  cam:CamParams;
  shift:number;                    // 周期平移 k：第 j 个标记 ↔ 刻线 (shift+dir·j) mod T
  dir:1|-1;
  rms:number;                      // 重投影残差（像素）
  sigma:{ yaw:number; pitch:number; zoomPct:number };
  cov:number[];                    // 5×5 参数协方差（行优先），供误差传播
};

export type Calibration = { ran:boolean; tickCount:number; candidates:Candidate[]; chosen:number };

export type MeasureEnd = { photoId:number; p:Px };

export type Measurement = {
  id:number;
  kind:'ring'|'film';
  a:MeasureEnd; b:MeasureEnd;
  pa:Vec3; pb:Vec3;                // 两端反投影到的三维点（各自作品坐标系）
  delta:Vec3;                      // pb-pa
  sigma:number;                    // 合成 1σ（含两端相机与点击噪声）
  sigmaY:number;
  confirmed:boolean;               // |delta| > 2σ
  modelDelta:Vec3|null;            // 模型快照记录的真实差（自检参考）
};
