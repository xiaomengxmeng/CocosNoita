import { Vec2 } from "cc";
import { Pixel } from "./Pixel";
import { MaterialDatabase } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";

export class PixelGrid {
    /** 像素单元格二维数组 */
    private cells: Pixel[][];
    /** 当前帧活跃单元格标记 */
    private activeCells: boolean[][];
    /** 下一帧活跃单元格标记 */
    private nextActiveCells: boolean[][];
    /** 当前帧活跃单元格坐标列表 */
    private activeCellList: Vec2[];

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

    public constructor(width: number, height: number) {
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

        //配置优化
        this.configureOptimization(16, 2);

        this.clear();
    }
    /**
     * 配置优化
     * @param chunkSize 区块大小
     * @param chunkSleepDelay 区块休眠延迟帧数
     */
    private configureOptimization(chunkSize: number, chunkSleepDelay: number) {
        this.chunkSize=Math.max(4,chunkSize);
        this.chunkSleepDelay =Math.max(0,chunkSleepDelay);
        this.chunkColumns = Math.ceil(this.width / this.chunkSize);
        this.chunkRows = Math.ceil(this.height / this.chunkSize);

        this.activeChunks=new Array(this.chunkColumns);
        this.nextActiveChunks=new Array(this.chunkColumns);
        this.changedChunks =new Array(this.chunkColumns);
        this.chunkSleepFrames =new Array(this.chunkColumns);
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
        this.clearActiveCells();
        this.clearActiveChunks();

        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                if (!this.activeCells[x][y]) {
                    this.activeCells[x][y] = true;
                    this.activeCellList.push(new Vec2(x, y));
                }
            }
        }

        for (let cy = 0; cy < this.chunkRows; cy++) {
            for (let cx = 0; cx < this.chunkColumns; cx++) {
                this.activeChunks[cx][cy] = true;
                this.activeChunkList.push(new Vec2(cx, cy));
            }
        }
    }
    /**
     * 清除所有激活的单元格
     */
    private clearActiveCells(): void {
        for (let i = 0; i < this.activeCellList.length; i++) {
            const cell = this.activeCellList[i];
            this.activeCells[cell.x][cell.y] = false;
        }
        this.activeCellList.length = 0;
    }

    /**
     * 清除所有激活的区块
     */
    private clearActiveChunks(): void {
        for (let i = 0; i < this.activeChunkList.length; i++) {
            const chunk = this.activeChunkList[i];
            this.activeChunks[chunk.x][chunk.y] = false;
        }
        this.activeChunkList.length = 0;
    }
}