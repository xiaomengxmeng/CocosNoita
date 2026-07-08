import { MaterialDatabase } from "./MaterialDatabase";

/**
 * 像素模拟统计
 */
export class PixelSimulationStats {
    /** 当前活跃像素数 */
    public activePixels: number = 0;
    /** 本步处理像素数 */
    public processedPixels: number = 0;
    /** 本步变化像素数 */
    public changedPixels: number = 0;
    /** 平均步耗时（毫秒） */
    public avgStepTimeMs: number = 0;
    /** 帧率 */
    public fps: number = 0;
    /** 对象池复用率（0-1） */
    public poolReuseRate: number = 0;

     /** 基于网格与帧时间更新统计 */
    public update(
        activePixels: number,
        processedPixels: number,
        changedPixels: number,
        avgStepTimeMs: number,
        frameDeltaMs: number
    ): void {
        this.activePixels = activePixels;
        this.processedPixels = processedPixels;
        this.changedPixels = changedPixels;
        this.avgStepTimeMs = avgStepTimeMs;
        this.fps = frameDeltaMs > 0 ? Math.round(1000 / frameDeltaMs) : 0;

        const pool = MaterialDatabase.getPoolStats();
        const total = pool.created + pool.reused;
        this.poolReuseRate = total > 0 ? pool.reused / total : 0;
    }
}