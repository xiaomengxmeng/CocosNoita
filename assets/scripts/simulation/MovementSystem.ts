import { MaterialDatabase, MaterialDefinition } from "./MaterialDatabase";
import { Pixel } from "./Pixel";
import { MaterialType, PixelMovementMode } from "./MaterialType";
import { PixelGrid } from "./PixelGrid";
import { PixelSimulationMode } from "./PixelSimulationMode";

/**
 * 移动系统
 * 根据材料密度 和移动规则推进粉末、液体、气体的移动
 */

export class MovementSystem {
    /** 阵风周期计数器：每帧 +1，驱动全局阵风信号，使风一阵阵来 */
    private static gustTick = 0;
    /** 当前帧的阵风强度快照（0..1），供渲染器判断风是否静止 */
    private static currentGust = 0;
    /** 风是否处于静风期（与 stepCell 判定一致），供渲染器让静止的风看起来像空气 */
    public static isWindCalm(): boolean {
        return MovementSystem.currentGust <= 0.03;
    }
    /** 当前帧阵风强度（0..1），供 EntitySystem 让云随风水平漂移 */
    public static getGust(): number {
        return MovementSystem.currentGust;
    }
    /**随机源 用于打散扫描偏向和减少可见条纹 */
    private rand(): number {
        return Math.random();
    }
    private randInt(min: number, max: number): number {
        return Math.floor(Math.random() * (max - min + 1) + min);
    }
    /** 全局阵风信号：返回 0..1，正弦半波——正半周刮风、负半周静风，使风一阵阵来 */
    private gustFactor(): number {
        const PERIOD = 420; // 一个完整阵风周期约 420 帧（≈7 秒 @60fps）
        const phase = (MovementSystem.gustTick % PERIOD) / PERIOD;
        const s = Math.sin(phase * Math.PI * 2); // -1..1
        return s > 0 ? s : 0; // 仅正半周刮风，负半周静风
    }
    /**
     * 推进移动
     * @param grid 像素网格
     * @param mode 像素模拟模式
     * @param maxPixelsPerStep 每步最大像素数
      */
    public step(grid: PixelGrid, mode: PixelSimulationMode, maxPixelsPerStep: number): void {
        MovementSystem.gustTick++;
        MovementSystem.currentGust = this.gustFactor();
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

        // 分组云由 EntitySystem 整团位移，跳过单像素漂移（保护刚性整体不被逐个顶开）
        if (pixel.groupId !== 0 && pixel.materialType === MaterialType.Cloud) {
            pixel.updatedThisFrame = true;
            return true;
        }

        if (pixel.updatedThisFrame) {
            return true;
        }

        const definition = MaterialDatabase.get(pixel.materialType);
        // 每像素移动概率覆盖（木头火焰被设为低值以缓慢上升；其余用材料定义）
        let moveProb = pixel.moveProbability >= 0 ? pixel.moveProbability : definition.moveProbability;
        // 阵风门控：风（Gas）本身只在刮风期流动，静风期停住
        if (pixel.materialType === MaterialType.Wind) {
            const g = this.gustFactor();
            if (g <= 0.03) { pixel.updatedThisFrame = true; return true; } // 静风：风停住
            moveProb = Math.max(0.12, moveProb * g);
        }
        if (definition.movementMode === 0 /* Static */ || this.rand() > moveProb) {
            pixel.updatedThisFrame = true;
            return true;
        }

        // 水平优先方向：沿用上次流动方向，否则用坐标奇偶（稳定不随机）
        const baseDir = pixel.flowDirection !== 0
            ? pixel.flowDirection
            : (((x + y) & 1) === 0 ? 1 : -1);

        // 风：粉末(雪/沙等)邻格有风时，被吹向风的水平流向（横向飘）
        if (definition.movementMode === PixelMovementMode.Powder && this.tryWindPush(grid, x, y, definition)) {
            return true;
        }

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
     * 风推动：粉末(雪/沙等)邻格有风时，被吹向风的水平流向。
     *  - 找到相邻的风格，取风向(flowDirection)；目标格为空气则落入，为风则与其交换，形成同向横向飘移。
     *  - 仅作用 Powder，避免影响液体/气体。
     */
    private tryWindPush(grid: PixelGrid, x: number, y: number, definition: MaterialDefinition): boolean {
        const left = grid.getCell(x - 1, y);
        const right = grid.getCell(x + 1, y);
        let wind: Pixel | null = null;
        if (left && left.materialType === MaterialType.Wind) wind = left;
        else if (right && right.materialType === MaterialType.Wind) wind = right;
        if (!wind) return false;

        // 阵风门控：静风期不吹粉末；阵风越强越可能吹动，形成一阵阵横飘
        const g = this.gustFactor();
        if (g <= 0.03) return false;
        if (this.rand() > g) return false;

        const dir = wind.flowDirection !== 0 ? wind.flowDirection : (right ? 1 : -1);
        const nx = x + dir;
        if (!grid.inBounds(nx, y)) return false;
        const target = grid.getCell(nx, y);
        if (!target) return false;

        const source = grid.getCell(x, y)!;
        if (target.materialType === MaterialType.Wind) {
            // 与风交换：粉末前进一格，风退到原位置，形成同向飘移
            grid.setCell(nx, y, source);
            grid.setCell(x, y, target);
            source.updatedThisFrame = true;
            target.updatedThisFrame = true;
            return true;
        }
        if (MaterialDatabase.isAir(MaterialDatabase.get(target.materialType))) {
            source.updatedThisFrame = true;
            grid.setCell(nx, y, source);
            grid.setCell(x, y, MaterialDatabase.createPixel(MaterialType.Air));
            grid.setMaterial(x, y, MaterialType.Air);
            return true;
        }
        return false;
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