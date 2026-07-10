import { Vec2 } from "cc";
import { Pixel } from "./Pixel";
import { MaterialDatabase } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";
import { PixelSimulationMode } from "./PixelSimulationMode";

export class PixelGrid {
    /** 默认区块大小 */
    private static readonly DEFAULT_CHUNK_SIZE: number = 16;
    /** 默认区块休眠延迟帧数 */
    private static readonly DEFAULT_SLEEP_DELAY: number = 2;
    /** 黄金角度（用于均匀分布粒子） */
    private static readonly GOLDEN_ANGLE: number = 2.39996323;
    /** 生成材料时的尝试次数乘数 */
    private static readonly SPAWN_ATTEMPTS_MULTIPLIER: number = 8;
    /** 生成材料时的半径因子 */
    private static readonly SPAWN_RADIUS_FACTOR: number = 4;
    /** 最小半径 */
    private static readonly MIN_RADIUS: number = 1;
    /** 最小区块大小 */
    private static readonly MIN_CHUNK_SIZE: number = 4;
    /** 最小休眠延迟 */
    private static readonly MIN_SLEEP_DELAY: number = 0;

    /** 像素单元格二维数组 */
    private cells: Pixel[][];
    /** 当前帧活跃单元格标记 */
    private activeCells: boolean[][];
    /** 下一帧活跃单元格标记 */
    private nextActiveCells: boolean[][];
    /** 当前帧活跃单元格坐标列表 */
    private activeCellList: Vec2[];
    /** 下一帧活跃单元格坐标列表*/
    private nextActiveCellList: Vec2[];

    //区块优化
    /** 当前帧活跃区块标记 */
    private activeChunks: boolean[][];
    /** 下一帧活跃区块标记 */
    private nextActiveChunks: boolean[][];
    /** 发生变化区块标记 */
    private changedChunks: boolean[][];
    /** 区块休眠帧数计数 */
    private chunkSleepFrames: number[][];
    /** 当前帧活跃区块坐标列表 */
    private activeChunkList: Vec2[];
    /** 下一帧活跃区块坐标列表 */
    private nextActiveChunkList: Vec2[];

    /** 网格宽度 */
    public width: number;
    /** 网格高度 */
    public height: number;
    /** 区块大小 */
    public chunkSize: number = 16;
    /** 区块列数 */
    public chunkColumns: number;
    /** 区块行数 */
    public chunkRows: number;
    /** 区块休眠延迟帧数 */
    public chunkSleepDelay: number = 2;

    /** 每步处理的像素数 */
    public processedPixelsThisStep: number = 0;
    /** 每步变化的像素数 */
    public changedPixelsThisStep: number = 0;

    // 性能监控
    /** 初始化耗时（毫秒） */
    public initTimeMs: number = 0;
    /** 总模拟步数 */
    public totalSimulationSteps: number = 0;
    /** 总模拟耗时（毫秒） */
    public totalSimulationTimeMs: number = 0;
    /** 上次模拟开始时间 */
    private simulationStartTime: number = 0;

    public constructor(width: number, height: number) {
        const initStart = performance.now();

        this.width = Math.max(1, width);
        this.height = Math.max(1, height);

        //初始化单元格数组
        this.cells = new Array(this.width);
        this.activeCells = new Array(this.width);
        this.nextActiveCells = new Array(this.width);
        for (let x = 0; x < this.width; x++) {
            this.cells[x] = new Array(this.height);
            this.activeCells[x] = new Array(this.height);
            this.nextActiveCells[x] = new Array(this.height);
        }

        this.activeCellList = [];
        this.nextActiveCellList = [];
        //配置优化
        this.configureOptimization(PixelGrid.DEFAULT_CHUNK_SIZE, PixelGrid.DEFAULT_SLEEP_DELAY);

        this.clear();

        this.initTimeMs = performance.now() - initStart;
    }
    /**
     * 配置优化
     * @param chunkSize 区块大小
     * @param chunkSleepDelay 区块休眠延迟帧数
     */
    private configureOptimization(chunkSize: number, chunkSleepDelay: number) {
        this.chunkSize = Math.max(PixelGrid.MIN_CHUNK_SIZE, chunkSize);
        this.chunkSleepDelay = Math.max(PixelGrid.MIN_SLEEP_DELAY, chunkSleepDelay);
        this.chunkColumns = Math.ceil(this.width / this.chunkSize);
        this.chunkRows = Math.ceil(this.height / this.chunkSize);

        this.activeChunks = new Array(this.chunkColumns);
        this.nextActiveChunks = new Array(this.chunkColumns);
        this.changedChunks = new Array(this.chunkColumns);
        this.chunkSleepFrames = new Array(this.chunkColumns);
        for (let x = 0; x < this.chunkColumns; x++) {
            this.activeChunks[x] = new Array(this.chunkRows);
            this.nextActiveChunks[x] = new Array(this.chunkRows);
            this.changedChunks[x] = new Array(this.chunkRows);
            this.chunkSleepFrames[x] = new Array(this.chunkRows);
        }

        this.activeChunkList = [];
        this.nextActiveChunkList = [];
    }
    /**
     * 检查坐标是否在边界内
     */
    public inBounds(x: number, y: number): boolean {
        return x >= 0 && x < this.width && y >= 0 && y < this.height;
    }
    /**
     * getCell
     * 获取单元格Cell
     */
    public getCell(x: number, y: number): Pixel | null {
        if (!this.inBounds(x, y)) return null;
        return this.cells[x][y];
    }
    /**
     * setCell
     * 设置单元格cell像素
     */
    public setCell(x: number, y: number, pixel: Pixel): void {
        if (!this.inBounds(x, y)) return;
        this.cells[x][y] = pixel;
    }
    /**
     * setMaterial
     * 设置单元格的材料
     */
    public setMaterial(x: number, y: number, materialType: MaterialType): void {
        if (!this.inBounds(x, y)) return;
        this.cells[x][y] = MaterialDatabase.createPixel(materialType);
        this.markChanged(x, y);

    }
    /**
     * isAir
     * 检查单元格是否是空气
     */
    public isAir(x: number, y: number): boolean {
        if (!this.inBounds(x, y)) {
            return false;
        }
        return this.cells[x][y].materialType === MaterialType.Air;
    }
    /**
     * isSolid
     * 单元格是否阻挡玩家
     */
    public isSolid(x: number, y: number): boolean {
        if (!this.inBounds(x, y)) {
            return false;
        }
        return MaterialDatabase.get(this.cells[x][y].materialType).blocksPlayer;
    }
    /**
     * markChanged
     * 标记像素已更改
     */
    private markChanged(x: number, y: number): void {
        if (!this.inBounds(x, y)) return;
        this.changedPixelsThisStep++;
        // 唤醒周围像素
        this.markActiveArea(x, y, 1);
        // 标记区块和相邻区块
        this.markChunkAndNeighborsActive(x, y);
    }
    /** 公开标记某格已变化（供外部系统点燃后唤醒活跃区域） */
    public markChangedAt(x: number, y: number): void {
        this.markChanged(x, y);
    }

    /**
     * markActiveArea
     * 标记活跃区域
     */
    private markActiveArea(centerX: number, centerY: number, radius: number): void {
        const safeRadius = Math.max(0, radius);
        for (let y = centerY - safeRadius; y <= centerY + safeRadius; y++) {
            for (let x = centerX - safeRadius; x <= centerX + safeRadius; x++) {
                this.markCurrentActiveCell(x, y);
                this.markNextActiveCell(x, y);
            }
        }
    }
    /**
     * markCurrentActiveCell
     * 标记当前活跃单元格
     */
    private markCurrentActiveCell(x: number, y: number) {
        if (!this.inBounds(x, y) || this.activeCells[x][y]) return;
        this.activeCells[x][y] = true;
        this.activeCellList.push(new Vec2(x, y));
    }
    /**
     * markNextActiveCell
     * 标记下一帧活跃单元格
     */
    markNextActiveCell(x: number, y: number) {
        if (!this.inBounds(x, y) || this.nextActiveCells[x][y]) return;
        this.nextActiveCells[x][y] = true;
        this.nextActiveCellList.push(new Vec2(x, y));
    }
    /**
     * markChunkAndNeighborsActive
     * 标记区块和相邻区块为活跃
     */
    private markChunkAndNeighborsActive(x: number, y: number) {
        const chunkX = Math.floor(x / this.chunkSize);
        const chunkY = Math.floor(y / this.chunkSize);

        // 限制区块坐标在有效范围内
        const clampedChunkX = Math.max(0, Math.min(chunkX, this.chunkColumns - 1));
        const clampedChunkY = Math.max(0, Math.min(chunkY, this.chunkRows - 1));

        // 标记当前区块为已更改
        this.changedChunks[clampedChunkX][clampedChunkY] = true;

        // 标记当前区块和相邻区块为活跃（markCurrentActiveChunk 和 markNextActiveChunk 会做边界检查）
        for (let cy = clampedChunkY - 1; cy <= clampedChunkY + 1; cy++) {
            for (let cx = clampedChunkX - 1; cx <= clampedChunkX + 1; cx++) {
                this.markCurrentActiveChunk(cx, cy);
                this.markNextActiveChunk(cx, cy);
            }
        }
    }
    /**
     * markCurrentActiveChunk
     * 标记当前活跃区块
     */
    private markCurrentActiveChunk(chunkX: number, chunkY: number): void {
        if (chunkX < 0 || chunkX >= this.chunkColumns ||
            chunkY < 0 || chunkY >= this.chunkRows ||
            this.activeChunks[chunkX][chunkY]) {
            return;
        }
        this.activeChunks[chunkX][chunkY] = true;
        this.activeChunkList.push(new Vec2(chunkX, chunkY));
    }
    /**
     * markNextActiveChunk
     * 标记下一活跃区块
     */
    private markNextActiveChunk(chunkX: number, chunkY: number): void {
        if (chunkX < 0 || chunkX >= this.chunkColumns ||
            chunkY < 0 || chunkY >= this.chunkRows ||
            this.nextActiveChunks[chunkX][chunkY]) {
            return;
        }
        this.nextActiveChunks[chunkX][chunkY] = true;
        this.nextActiveChunkList.push(new Vec2(chunkX, chunkY));
    }
    /**
     * beginSimulationStep
     * 开始模拟步骤
     */
    public beginSimulationStep(): void {
        this.simulationStartTime = performance.now();
        this.processedPixelsThisStep = 0;
        this.changedPixelsThisStep = 0;
        this.clearNextActiveCells();
        this.clearNextActiveChunks();
        this.clearChangedChunks();
    }

    /**
     * endSimulationStep
     * 结束模拟步骤，记录性能数据
     */
    public endSimulationStep(mode: PixelSimulationMode): void {
        if (mode == PixelSimulationMode.ActivePixels) {
            this.swapActiveCellBuffers();

        } else if (mode == PixelSimulationMode.ChunkBased) {
            this.buildNextChunkFrame();
            this.swapActiveChunkBuffers();
        }

        const stepTime = performance.now() - this.simulationStartTime;
        this.totalSimulationSteps++;
        this.totalSimulationTimeMs += stepTime;
    }
    /**
    * 每步开始清除 updatedThisFrame 标记，避免像素在同一帧被重复移动
    */
    public clearUpdatedFlags(mode: PixelSimulationMode): void {
        if (mode === PixelSimulationMode.ActivePixels) {
            for (let i = 0; i < this.activeCellList.length; i++) {
                const c = this.activeCellList[i];
                this.clearUpdatedFlag(c.x, c.y);
            }
            return;
        }
        if (mode === PixelSimulationMode.ChunkBased) {
            for (let i = 0; i < this.activeChunkList.length; i++) {
                const chunk = this.activeChunkList[i];
                this.forEachCellInChunk(chunk.x, chunk.y, (x, y) => this.clearUpdatedFlag(x, y));
            }
            return;
        }
        // FullScan：全图清除
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                this.clearUpdatedFlag(x, y);
            }
        }
    }

    /**
     * 清除单个像素的 updatedThisFrame 标记
     */
    private clearUpdatedFlag(x: number, y: number): void {
        if (!this.inBounds(x, y)) return;
        const p = this.cells[x][y];
        if (p) {
            p.updatedThisFrame = false;
            this.cells[x][y] = p;
        }
    }

    /**
     * 遍历区块内所有像素
     */
    private forEachCellInChunk(chunkX: number, chunkY: number,
        action: (x: number, y: number) => void): void {
        const minX = chunkX * this.chunkSize;
        const minY = chunkY * this.chunkSize;
        const maxX = Math.min(minX + this.chunkSize, this.width);
        const maxY = Math.min(minY + this.chunkSize, this.height);
        for (let y = minY; y < maxY; y++) {
            for (let x = minX; x < maxX; x++) {
                action(x, y);
            }
        }
    }

    /**
     * 区块模式：根据脏区块标记和睡眠延迟构建下一帧活跃区块
     */
    private buildNextChunkFrame(): void {
        for (let i = 0; i < this.activeChunkList.length; i++) {
            const chunk = this.activeChunkList[i];
            if (this.changedChunks[chunk.x][chunk.y]) {
                this.chunkSleepFrames[chunk.x][chunk.y] = 0;
                this.markNextActiveChunk(chunk.x, chunk.y);
                continue;
            }
            this.chunkSleepFrames[chunk.x][chunk.y]++;
            if (this.chunkSleepFrames[chunk.x][chunk.y] <= this.chunkSleepDelay) {
                this.markNextActiveChunk(chunk.x, chunk.y);
            }
        }
    }

    /**
     * 活跃像素模式：将下一帧活跃像素列表提交为当前活跃列表
     */
    private swapActiveCellBuffers(): void {
        this.clearActiveCells();
        for (let i = 0; i < this.nextActiveCellList.length; i++) {
            const c = this.nextActiveCellList[i];
            this.activeCells[c.x][c.y] = true;
            this.activeCellList.push(new Vec2(c.x, c.y));
        }
    }

    /**
     * 区块模式：将下一帧活跃区块列表提交为当前活跃列表
     */
    private swapActiveChunkBuffers(): void {
        this.clearActiveChunks();
        for (let i = 0; i < this.nextActiveChunkList.length; i++) {
            const c = this.nextActiveChunkList[i];
            this.activeChunks[c.x][c.y] = true;
            this.activeChunkList.push(new Vec2(c.x, c.y));
        }
    }

    /**
     * 检查单元格是否活跃
     */
    public isCellActive(x: number, y: number): boolean {
        return this.inBounds(x, y) && this.activeCells[x][y];
    }

    /**
     * 交换两个单元格的像素（用于位移逻辑）
     */
    public swapCells(firstX: number, firstY: number, secondX: number, secondY: number): void {
        if (!this.inBounds(firstX, firstY) || !this.inBounds(secondX, secondY)) return;
        const first = this.cells[firstX][firstY];
        const second = this.cells[secondX][secondY];
        this.cells[firstX][firstY] = second;
        this.cells[secondX][secondY] = first;
        this.markChanged(firstX, firstY);
        this.markChanged(secondX, secondY);
    }


    /**
     * 获取平均模拟步耗时（毫秒）
     */
    public getAverageStepTimeMs(): number {
        if (this.totalSimulationSteps === 0) return 0;
        return this.totalSimulationTimeMs / this.totalSimulationSteps;
    }

    /**
     * 获取性能统计信息
     */
    public getPerformanceStats(): {
        initTimeMs: number,
        totalSteps: number,
        totalTimeMs: number,
        avgStepTimeMs: number,
        poolStats: any
    } {
        return {
            initTimeMs: this.initTimeMs,
            totalSteps: this.totalSimulationSteps,
            totalTimeMs: this.totalSimulationTimeMs,
            avgStepTimeMs: this.getAverageStepTimeMs(),
            poolStats: MaterialDatabase.getPoolStats()
        };
    }

    /**
     * 并行初始化网格（分散到多帧执行，避免卡顿）
     * @param onProgress 进度回调 (0-100)
     * @param onComplete 完成回调
     * @param chunkSize 每帧处理的像素数（默认 1000）
     */
    public initGridParallel(
        onProgress?: (percent: number) => void,
        onComplete?: () => void,
        chunkSize: number = 1000
    ): void {
        const totalPixels = this.width * this.height;
        let processedPixels = 0;

        const processChunk = () => {
            const end = Math.min(processedPixels + chunkSize, totalPixels);

            for (let i = processedPixels; i < end; i++) {
                const x = i % this.width;
                const y = Math.floor(i / this.width);
                this.cells[x][y] = MaterialDatabase.createPixel(MaterialType.Air);
            }

            processedPixels = end;
            const progress = (processedPixels / totalPixels) * 100;

            if (onProgress) {
                onProgress(progress);
            }

            if (processedPixels < totalPixels) {
                // 继续下一帧处理
                setTimeout(processChunk, 0);
            } else {
                // 初始化完成
                this.activateAll();
                if (onComplete) {
                    onComplete();
                }
            }
        };

        // 开始处理
        setTimeout(processChunk, 0);
    }
    /**
     * clearNextActiveCells
     * 清除下一活跃单元格
     */
    private clearNextActiveCells(): void {
        this.clearActiveList(this.nextActiveCellList, (x, y, value) => {
            this.nextActiveCells[x][y] = value;
        });
    }
    /**
     * clearNextActiveChunks
     * 清除下一活跃区块
     */
    private clearNextActiveChunks(): void {
        this.clearActiveList(this.nextActiveChunkList, (x, y, value) => {
            this.nextActiveChunks[x][y] = value;
        });
    }
    /**
     * clearChangedChunks
     * 清除已更改区块
     */
    private clearChangedChunks(): void {
        for (let y = 0; y < this.chunkRows; y++) {
            for (let x = 0; x < this.chunkColumns; x++) {
                this.changedChunks[x][y] = false;
            }
        }
    }
    /**
     * 清除所有像素
     */
    public clear(): void {
        // 初始化所有单元格为空气
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                this.cells[x][y] = MaterialDatabase.createPixel(MaterialType.Air);
            }
        }

        // 激活所有单元格，确保第一帧可以渲染
        this.activateAll();
    }
    /**
     * 激活所有单元格
     */
    private activateAll(): void {
        // 清除现有活跃标记
        this.clearActiveCells();
        this.clearActiveChunks();

        // 激活所有单元格（使用 markCurrentActiveCell 避免重复代码）
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                this.markCurrentActiveCell(x, y);
            }
        }

        // 激活所有区块（使用 markCurrentActiveChunk 避免重复代码）
        for (let cy = 0; cy < this.chunkRows; cy++) {
            for (let cx = 0; cx < this.chunkColumns; cx++) {
                this.markCurrentActiveChunk(cx, cy);
            }
        }
    }
    /**
     * 清除活跃列表的通用方法
     */
    private clearActiveList<T extends { x: number; y: number }>(
        list: T[],
        markFunc: (x: number, y: number, value: boolean) => void
    ): void {
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            markFunc(item.x, item.y, false);
        }
        list.length = 0;
    }

    /**
     * 清除所有激活的单元格
     */
    private clearActiveCells(): void {
        this.clearActiveList(this.activeCellList, (x, y, value) => {
            this.activeCells[x][y] = value;
        });
    }

    /**
     * 清除所有激活的区块
     */
    private clearActiveChunks(): void {
        this.clearActiveList(this.activeChunkList, (x, y, value) => {
            this.activeChunks[x][y] = value;
        });
    }

    // 其他方法...

    /**
     * 获取活跃单元格数量
     */
    public getActivePixelCount(): number {
        return this.activeCellList.length;
    }
    /**
     * 获取活跃区块数量
     */
    public getActiveChunkCount(): number {
        return this.activeChunkList.length;
    }
    /**
     * 获取活跃单元格
     */
    public getActiveCell(index: number): Vec2 {
        return this.activeCellList[index];
    }
    /**
     * 获取活跃区块
     */
    public getActiveChunk(index: number): Vec2 {
        return this.activeChunkList[index];
    }

    /**
     * 遍历圆形区域内的所有像素（优化版本：预先计算边界）
     * @param centerX 圆心X坐标
     * @param centerY 圆心Y坐标
     * @param radius 半径
     * @param callback 对每个有效像素的回调函数
     */
    private forEachInCircle(
        centerX: number,
        centerY: number,
        radius: number,
        callback: (x: number, y: number, distSquared: number) => void
    ): void {
        const safeRadius = Math.max(PixelGrid.MIN_RADIUS, radius);
        const radiusSquared = safeRadius * safeRadius;

        // 预先计算边界，减少 inBounds 调用
        const startX = Math.max(0, centerX - safeRadius);
        const endX = Math.min(this.width - 1, centerX + safeRadius);
        const startY = Math.max(0, centerY - safeRadius);
        const endY = Math.min(this.height - 1, centerY + safeRadius);

        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const dx = x - centerX;
                const dy = y - centerY;
                const distSquared = dx * dx + dy * dy;

                if (distSquared <= radiusSquared) {
                    callback(x, y, distSquared);
                }
            }
        }
    }

    /**
     * tryConsumePixelBudget
     * 尝试消耗像素预算
     */
    public tryConsumePixelBudget(maxPixelsPerStep: number): boolean {
        if (maxPixelsPerStep > 0 && this.processedPixelsThisStep >= maxPixelsPerStep) {
            return false;
        }
        this.processedPixelsThisStep++;
        return true;
    }
    /**
     * destroyCircle
     * 销毁圆形区域内的所有像素
     */
    public destroyCircle(centerX: number, centerY: number, radius: number): number {
        let changed = 0;
        this.forEachInCircle(centerX, centerY, radius, (x, y) => {
            if (!this.isAir(x, y)) {
                this.setMaterial(x, y, MaterialType.Air);
                changed++;
            }
        });

        if (changed > 0) {
            const safeRadius = Math.max(PixelGrid.MIN_RADIUS, radius);
            this.markActiveArea(centerX, centerY, safeRadius + 2);
        }
        return changed;
    }
    /**
     * spawnMaterial
     * 生成材料 
     */
    public spawnMaterial(centerX: number, centerY: number, materialType: MaterialType,
        amount: number, radius: number): number {
        const safeAmount = Math.max(0, amount);
        const safeRadius = Math.max(PixelGrid.MIN_RADIUS, radius);
        let placed = 0;
        const goldenAngle = PixelGrid.GOLDEN_ANGLE;
        const attempts = Math.max(
            safeAmount * PixelGrid.SPAWN_ATTEMPTS_MULTIPLIER,
            safeRadius * safeRadius * PixelGrid.SPAWN_RADIUS_FACTOR
        );
        for (let i = 0; i < attempts && placed < safeAmount; i++) {
            const t = attempts <= 1 ? 0 : i / (attempts - 1);
            const distance = Math.sqrt(t) * safeRadius;
            const angle = i * goldenAngle;
            const x = centerX + Math.round(Math.cos(angle) * distance);
            const y = centerY + Math.round(Math.sin(angle) * distance);

            if (!this.inBounds(x, y) || !this.canSpawnInto(x, y, materialType)) {
                continue;
            }

            this.setMaterial(x, y, materialType);
            placed++;
        }

        if (placed > 0) {
            this.markActiveArea(centerX, centerY, safeRadius + 2);
        }

        return placed;
    }
    /**
     * canSpawnInto
     * 检查是否可以生成到指定位置
     */
    private canSpawnInto(x: number, y: number, materialType: MaterialType): boolean {
        if (!this.inBounds(x, y)) return false;

        if (this.cells[x][y].isCreatureBody) {
            return false;
        }

        const target = MaterialDatabase.get(this.cells[x][y].materialType);
        if (target.canBeDisplaced || MaterialDatabase.isAir(target)) {
            return true;
        }

        return materialType === MaterialType.Fire &&
            this.cells[x][y].materialType === MaterialType.Wood;
    }
    /**
     * igniteCircle
     * 点燃圆形区域内的所有像素
     */
    public igniteCircle(centerX: number, centerY: number, radius: number): number {
        let changed = 0;

        this.forEachInCircle(centerX, centerY, radius, (x, y) => {
            const material = this.cells[x][y].materialType;
            if (material === MaterialType.Wood) {
                // 统一入口：由 MaterialDatabase 创建燃烧像素
                const burningPixel = MaterialDatabase.createBurningPixel(MaterialType.Wood);
                this.cells[x][y] = burningPixel;
                this.markChanged(x, y);
                changed++;
            } else if (MaterialDatabase.isAir(MaterialDatabase.get(material)) && ((x + y) & 1) === 0) {
                this.setMaterial(x, y, MaterialType.Fire);
                changed++;
            }
        });


        if (changed > 0) {
            const safeRadius = Math.max(PixelGrid.MIN_RADIUS, radius);
            this.markActiveArea(centerX, centerY, safeRadius + 3);
        }

        return changed;
    }
    /**
     * explodeCircle
     * 爆炸圆形区域
     */
    public explodeCircle(centerX: number, centerY: number, radius: number): void {
        const safeRadius = Math.max(PixelGrid.MIN_RADIUS, radius);
        this.destroyCircle(centerX, centerY, safeRadius);
        this.spawnMaterial(centerX, centerY, MaterialType.Debris, Math.max(4, safeRadius * 2), safeRadius + 1);
        this.spawnMaterial(centerX, centerY, MaterialType.Smoke, safeRadius * safeRadius / 2, safeRadius + 2);
        this.spawnMaterial(centerX, centerY, MaterialType.Fire, Math.max(2, safeRadius), Math.max(2, Math.floor(safeRadius / 2)));
        this.markActiveArea(centerX, centerY, safeRadius + 4);
    }
    /**
     * paintCircle
     * 画圆形区域
     */
    public paintCircle(centerX: number, centerY: number, radius: number, materialType: MaterialType): void {
        this.forEachInCircle(centerX, centerY, radius, (x, y) => {
            this.setMaterial(x, y, materialType);
        });
    }
    /**
     * paintBlob
     * 笔刷盖出紧凑色块：填充离圆心最近的 count 个可生成格（优先中心），形成实心团而非散点。
     * 画云(8 像素)/画植物(6 像素)等需要成团而非散点时使用。
     */
    public paintBlob(centerX: number, centerY: number, materialType: MaterialType, count: number): number {
        const safeCount = Math.max(1, count);
        const radius = Math.max(PixelGrid.MIN_RADIUS, Math.ceil(Math.sqrt(safeCount / Math.PI)) + 1);
        const candidates: { x: number; y: number; d: number }[] = [];
        for (let y = centerY - radius; y <= centerY + radius; y++) {
            for (let x = centerX - radius; x <= centerX + radius; x++) {
                if (!this.inBounds(x, y)) continue;
                if (!this.canSpawnInto(x, y, materialType)) continue;
                const dx = x - centerX;
                const dy = y - centerY;
                candidates.push({ x, y, d: dx * dx + dy * dy });
            }
        }
        candidates.sort((a, b) => a.d - b.d);
        let placed = 0;
        for (let i = 0; i < candidates.length && placed < safeCount; i++) {
            this.setMaterial(candidates[i].x, candidates[i].y, materialType);
            placed++;
        }
        if (placed > 0) {
            this.markActiveArea(centerX, centerY, radius + 2);
        }
        return placed;
    }
    /**
     * paintTemplate
     * 按形状模板「盖章」生成整体对象（云/植物）。模板是以 (0,0) 居中、值为 0/1 的掩码；
     * 仅落在可生成格上，每个落点像素打上 groupId（归入同一实体），返回实际落点数。
     */
    public paintTemplate(centerX: number, centerY: number, materialType: MaterialType,
        template: number[][], groupId: number): number {
        const h = template.length;
        if (h === 0) return 0;
        const w = template[0].length;
        const offX = Math.floor(w / 2);
        const offY = Math.floor(h / 2);
        let placed = 0;
        for (let r = 0; r < h; r++) {
            for (let c = 0; c < w; c++) {
                if (!template[r][c]) continue;
                const x = centerX + c - offX;
                const y = centerY + (h - 1 - r) - offY; // 翻转行：模板 r=0（视觉顶部，如树冠/云顶）映射到屏幕上方，修正整体对象倒立
                if (!this.canSpawnInto(x, y, materialType)) continue;
                this.setMaterial(x, y, materialType);
                const p = this.cells[x][y];
                if (p) p.groupId = groupId;
                this.markChanged(x, y);
                placed++;
            }
        }
        if (placed > 0) {
            this.markActiveArea(centerX, centerY, Math.max(w, h));
        }
        return placed;
    }
}