import { MaterialDatabase, MaterialDefinition } from "./MaterialDatabase";
import { MaterialType, PixelMovementMode } from "./MaterialType";
import { PixelGrid } from "./PixelGrid";
import { PixelSimulationMode } from "./PixelSimulationMode";

/**
 * 移动系统
 * 根据材料密度 和移动规则推进粉末、液体、气体的移动
 */

export class MovementSystem {
    /**随机源 用于打散扫描偏向和减少可见条纹 */
    private rand(): number {
        return Math.random();
    }
    private randInt(min: number, max: number): number {
        return Math.floor(Math.random() * (max - min + 1) + min);
    }
    /**
     * 推进移动
     * @param grid 像素网格
     * @param mode 像素模拟模式
     * @param maxPixelsPerStep 每步最大像素数
      */
    public step(grid: PixelGrid, mode: PixelSimulationMode, maxPixelsPerStep: number): void {
        if (mode === PixelSimulationMode.ActivePixels) {
            this.stepActivePixels(grid, maxPixelsPerStep);
        } else if (mode === PixelSimulationMode.ChunkBased) {
            this.stepActiveChunks(grid, maxPixelsPerStep);
        } else {
            this.stepFullScan(grid, maxPixelsPerStep);
        }
    }
    /**
     * 全扫描推进移动
     * @param grid 像素网格
     * @param maxPixelsPerStep 每步最大像素数
     */
    private stepFullScan(grid: PixelGrid, maxPixelsPerStep: number): void {
        for (let y = 0; y < grid.height; y++) {
            if (this.rand() < 0.5) {
                for (let x = 0; x < grid.width; x++) {
                    if (!this.stepCell(grid, x, y, maxPixelsPerStep)) return;
                }
            } else {
                for (let x = grid.width - 1; x >= 0; x--) {
                    if (!this.stepCell(grid, x, y, maxPixelsPerStep)) return;
                }
            }
        }
    }
    /**
     * 活跃像素推进移动
     * @param grid 像素网格
     * @param maxPixelsPerStep 每步最大像素数
     */
    private stepActivePixels(grid: PixelGrid, maxPixelsPerStep: number): void {
        const count = grid.getActivePixelCount();
        for (let i = 0; i < count; i++) {
            const cell = grid.getActiveCell(i);
            if (!this.stepCell(grid, cell.x, cell.y, maxPixelsPerStep)) return;
        }
    }
    /**
     * 活跃区块推进移动
     * @param grid 像素网格
     * @param maxPixelsPerStep 每步最大像素数
     */
    private stepActiveChunks(grid: PixelGrid, maxPixelsPerStep: number): void {
        const count = grid.getActiveChunkCount();
        for (let i = 0; i < count; i++) {
            const chunk = grid.getActiveChunk(i);
            const minY = chunk.y * grid.chunkSize;
            const maxY = Math.min(minY + grid.chunkSize, grid.height);
            const minX = chunk.x * grid.chunkSize;
            const maxX = Math.min(minX + grid.chunkSize, grid.width);
            for (let y = minY; y < maxY; y++) {
                if (this.rand() < 0.5) {
                    for (let x = minX; x < maxX; x++) {
                        if (!this.stepCell(grid, x, y, maxPixelsPerStep)) return;
                    }
                } else {
                    for (let x = maxX - 1; x >= minX; x--) {
                        if (!this.stepCell(grid, x, y, maxPixelsPerStep)) return;
                    }
                }
            }
        }
    }
    /**
     * 推进单个像素移动
     * @param grid 像素网格
     * @param x 像素X坐标
     * @param y 像素Y坐标
     * @param maxPixelsPerStep 每步最大像素数
     */
    private stepCell(grid: PixelGrid, x: number, y: number, maxPixelsPerStep: number): boolean {
        if (!grid.tryConsumePixelBudget(maxPixelsPerStep)) {
            return false;
        }

        const pixel = grid.getCell(x, y);
        if (!pixel || pixel.isCreatureBody) {
            return true;
        }

        if (pixel.updatedThisFrame) {
            return true;
        }

        const definition = MaterialDatabase.get(pixel.materialType);
        // 每像素移动概率覆盖（木头火焰被设为低值以缓慢上升；其余用材料定义）
        const moveProb = pixel.moveProbability >= 0 ? pixel.moveProbability : definition.moveProbability;
        if (definition.movementMode === 0 /* Static */ || this.rand() > moveProb) {
            pixel.updatedThisFrame = true;
            return true;
        }

        // 水平优先方向：沿用上次流动方向，否则用坐标奇偶（稳定不随机）
        const baseDir = pixel.flowDirection !== 0
            ? pixel.flowDirection
            : (((x + y) & 1) === 0 ? 1 : -1);

        if (definition.canMoveVertical && this.tryMove(grid, x, y, 0, definition.verticalDirection, definition)) {
            return true;
        }

        if (definition.canMoveDiagonal) {
            if (this.tryMove(grid, x, y, baseDir, definition.verticalDirection, definition)) return true;
            if (this.tryMove(grid, x, y, -baseDir, definition.verticalDirection, definition)) return true;
        }

        if (definition.canMoveHorizontal && this.rand() <= definition.lateralProbability) {
            if (this.tryHorizontalSpread(grid, x, y, baseDir, definition)) return true;
            if (this.tryHorizontalSpread(grid, x, y, -baseDir, definition)) return true;
        }

        // 本帧未移动：液体清零流动方向，使静止液体不反复左右横跳
        pixel.fallingFrames = 0;
        if (definition.movementMode === PixelMovementMode.Liquid) {
            pixel.flowDirection = 0;
        }
        pixel.updatedThisFrame = true;
        return true;
    }
    /**
     * 尝试水平扩散
     * @param grid 像素网格
     * @param x 像素X坐标
     * @param y 像素Y坐标
     * @param direction 方向（1 向右，-1 向左）
     * @param definition 材料定义
     */
    private tryHorizontalSpread(grid: PixelGrid, x: number, y: number, direction: number, definition: MaterialDefinition): boolean {
        const maxDistance = Math.max(1, definition.horizontalSearchDistance);
        for (let distance = 1; distance <= maxDistance; distance++) {
            if (this.tryMove(grid, x, y, direction * distance, 0, definition)) {
                return true;
            }

            const checkX = x + direction * distance;
            if (!grid.inBounds(checkX, y)) {
                return false;
            }

            const checkedDefinition = MaterialDatabase.get(grid.getCell(checkX, y).materialType);
            if (!MaterialDatabase.isAir(checkedDefinition) && checkedDefinition.type !== definition.type) {
                return false;
            }
        }
        return false;
    }
    /**
     * 尝试移动
     * @param grid 像素网格
     * @param fromX 起始X坐标
     * @param fromY 起始Y坐标
     * @param offsetX X偏移量
     * @param offsetY Y偏移量
     * @param definition 材料定义
     */
    private tryMove(grid: PixelGrid, fromX: number, fromY: number, offsetX: number, offsetY: number, definition: MaterialDefinition): boolean {
        const toX = fromX + offsetX;
        const toY = fromY + offsetY;

        if (!grid.inBounds(toX, toY)) {
            // 边缘封闭：越界不移动，像素留在原地，不会掉出世界
            return false;
        }

        const source = grid.getCell(fromX, fromY);
        const target = grid.getCell(toX, toY);
        if (source.isCreatureBody || target.isCreatureBody) {
            return false;
        }

        const targetDefinition = MaterialDatabase.get(target.materialType);

        if (MaterialDatabase.isAir(targetDefinition)) {
            source.updatedThisFrame = true;
            source.fallingFrames = offsetY === -1 ? Math.min(source.fallingFrames + 1, 64) : 0;
            source.flowDirection = offsetX > 0 ? 1 : (offsetX < 0 ? -1 : 0);
            grid.setCell(toX, toY, source);
            grid.setCell(fromX, fromY, MaterialDatabase.createPixel(MaterialType.Air));
            grid.setMaterial(fromX, fromY, MaterialType.Air);
            return true;
        }

        if (!targetDefinition.canBeDisplaced || !this.canDisplace(definition, targetDefinition, offsetY)) {
            return false;
        }

        // 可位移材料通过交换完成
        source.updatedThisFrame = true;
        target.updatedThisFrame = true;
        source.fallingFrames = offsetY === -1 ? Math.min(source.fallingFrames + 1, 64) : 0;
        source.flowDirection = offsetX > 0 ? 1 : (offsetX < 0 ? -1 : 0);
        target.fallingFrames = 0;
        grid.setCell(toX, toY, source);
        grid.setCell(fromX, fromY, target);
        return true;
    }
    /**
     * 检查是否可以位移
     * @param source 源材料定义
     * @param target 目标材料定义
     * @param offsetY Y偏移量
     */
    private canDisplace(source: MaterialDefinition, target: MaterialDefinition, offsetY: number): boolean {
        if (offsetY < 0) {
            return source.density > target.density;
        }
        if (offsetY > 0) {
            return source.density < target.density;
        }
        return Math.abs(source.density - target.density) >= 8
            && source.movementMode !== 1 /* Powder */;
    }

}