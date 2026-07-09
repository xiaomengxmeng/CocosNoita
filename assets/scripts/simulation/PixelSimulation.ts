import { MaterialType } from "./MaterialType";
import { MovementSystem } from "./MovementSystem";
import { InteractionSystem } from "./InteractionSystem";
import { PixelGrid } from "./PixelGrid";
import { PixelSimulationMode } from "./PixelSimulationMode";
import { PixelSimulationStats } from "./PixelSimulationStats";
import { EntitySystem } from "./EntitySystem";

/**
 * 像素模拟协调器
 * 每帧：清标记 -> 移动系统 -> 相互作用系统 -> 结束步
 */
export class PixelSimulation {
    /** 网格 */
    public grid: PixelGrid;
    /** 模拟模式 */
    public mode: PixelSimulationMode;
    /** 每步最大处理像素数（0 = 不限制） */
    public maxPixelsPerStep: number = 0;
    /** 统计信息 */
    public stats: PixelSimulationStats = new PixelSimulationStats();

    private movement: MovementSystem = new MovementSystem();
    private interaction: InteractionSystem = new InteractionSystem();
    private lastFrameTime: number = 0;

    public constructor(width: number, height: number, mode: PixelSimulationMode = PixelSimulationMode.FullScan) {
        this.grid = new PixelGrid(width, height);
        this.mode = mode;
    }

    /** 每帧调用一次 */
    public step(): void {
        const now = performance.now();
        const delta = this.lastFrameTime > 0 ? now - this.lastFrameTime : 16.7;
        this.lastFrameTime = now;

        this.grid.beginSimulationStep();
        this.grid.clearUpdatedFlags(this.mode);

        // 固定顺序：先移动，后实体(整团云/植物)，再相互作用
        this.movement.step(this.grid, this.mode, this.maxPixelsPerStep);
        EntitySystem.instance.step(this.grid);
        this.interaction.step(this.grid, this.mode, this.maxPixelsPerStep);

        this.grid.endSimulationStep(this.mode);

        const activeCount = this.mode === PixelSimulationMode.ActivePixels
            ? this.grid.getActivePixelCount()
            : (this.mode === PixelSimulationMode.ChunkBased
                ? this.grid.getActiveChunkCount()
                : this.grid.width * this.grid.height);

        this.stats.update(
            activeCount,
            this.grid.processedPixelsThisStep,
            this.grid.changedPixelsThisStep,
            this.grid.getAverageStepTimeMs(),
            delta
        );
    }

    // 外部操作 API（供渲染层/输入层调用）
    public spawn(x: number, y: number, type: MaterialType, amount = 50, radius = 4): number {
        return this.grid.spawnMaterial(x, y, type, amount, radius);
    }
    public paint(x: number, y: number, radius: number, type: MaterialType): void {
        this.grid.paintCircle(x, y, radius, type);
    }
    /** 笔刷盖出紧凑色块（count 个离圆心最近的像素，成团而非散点），画云/植物用 */
    public paintBlob(x: number, y: number, type: MaterialType, count: number): number {
        return this.grid.paintBlob(x, y, type, count);
    }
    public ignite(x: number, y: number, radius: number): number {
        return this.grid.igniteCircle(x, y, radius);
    }
    public explode(x: number, y: number, radius: number): void {
        this.grid.explodeCircle(x, y, radius);
    }
    public destroy(x: number, y: number, radius: number): number {
        return this.grid.destroyCircle(x, y, radius);
    }

    /** 生成一朵有形状的云（整体实体） */
    public spawnCloud(x: number, y: number): void {
        EntitySystem.instance.spawnBlob(this.grid, MaterialType.Cloud, x, y, false);
    }
    /** 生成一株有形状的植物（整体实体） */
    public spawnPlant(x: number, y: number): void {
        EntitySystem.instance.spawnBlob(this.grid, MaterialType.Plant, x, y, false);
    }

    /** 获取性能统计（透传给网格） */
    public getPerformanceStats() {
        return this.grid.getPerformanceStats();
    }
}
