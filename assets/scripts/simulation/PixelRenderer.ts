import { Texture2D, SpriteFrame, Color, Rect } from "cc";
import { PixelGrid } from "./PixelGrid";
import { MaterialDatabase } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";
import { MovementSystem } from "./MovementSystem";

/**
 * 像素渲染器：把模拟网格画到一张 Texture2D 上，供 Sprite 显示。
 * 每个网格单元细分为 SUB×SUB 个小像素（2×2 = 4 个），每个子像素叠加
 * 一个基于坐标的稳定色差，形成颗粒质感、更易区分材料。
 */
export class PixelRenderer {
    private grid: PixelGrid;
    public texture: Texture2D;
    public spriteFrame: SpriteFrame;
    private buffer: Uint8Array;

    /** 每个网格单元细分为 SUB×SUB 个小像素（2×2 = 4 个） */
    public static readonly SUB = 2;

    public constructor(grid: PixelGrid) {
        this.grid = grid;
        const w = grid.width * PixelRenderer.SUB;
        const h = grid.height * PixelRenderer.SUB;

        // 创建一张空 RGBA8888 纹理，尺寸放大到 grid×SUB
        this.texture = new Texture2D();
        this.texture.reset({
            width: w,
            height: h,
            format: Texture2D.PixelFormat.RGBA8888,
        });

        // 像素风：最近邻采样，不重复
        this.texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        this.texture.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);

        this.buffer = new Uint8Array(w * h * 4);

        this.spriteFrame = new SpriteFrame();
        this.spriteFrame.texture = this.texture;
        this.spriteFrame.rect = new Rect(0, 0, w, h);
    }

    /** 每帧把网格像素写入纹理（翻转 Y 轴，使网格 y=0 显示在屏幕底部） */
    public draw(): void {
        const sub = PixelRenderer.SUB;
        const w = this.grid.width * sub;
        const h = this.grid.height * sub;
        // 风静止时与空气同色同质感（避免地图满屏风色噪点）
        const windCalm = MovementSystem.isWindCalm();
        const airColor = MaterialDatabase.get(MaterialType.Air).color;
        let i = 0;
        for (let y = 0; y < h; y++) {
            const cellY = Math.floor(y / sub);
            const srcY = this.grid.height - 1 - cellY; // 翻转 Y
            const sy = y % sub;
            for (let x = 0; x < w; x++) {
                const cellX = Math.floor(x / sub);
                const sx = x % sub;
                const p = this.grid.getCell(cellX, srcY);
                // 空气（以及静止的风）使用完全一致的颜色，不做颗粒抖动，让地图更干净；仅空气走此逻辑
                const isAir = p !== null && p.materialType === MaterialType.Air;
                const isCalmWind = p !== null && p.materialType === MaterialType.Wind && windCalm;
                const c: Color = p === null ? Color.BLACK
                    : (isCalmWind ? airColor : p.color);
                // 基于坐标的稳定色差（±18），不随帧闪烁；空气/静止风不使用，保持纯净
                const jitter = (isAir || isCalmWind) ? 0 : PixelRenderer.subPixelJitter(cellX, cellY, sx, sy);
                this.buffer[i++] = clampByte(c.r + jitter);
                this.buffer[i++] = clampByte(c.g + jitter);
                this.buffer[i++] = clampByte(c.b + jitter);
                this.buffer[i++] = c.a;
            }
        }
        this.texture.uploadData(this.buffer);
    }

    /**
     * 稳定哈希色差：同一单元同一子像素每帧结果一致，避免闪烁。
     * 返回 [-18, +18] 的整数。
     */
    private static subPixelJitter(cx: number, cy: number, sx: number, sy: number): number {
        let h = (cx * 73856093) ^ (cy * 19349663) ^ (sx * 83492791) ^ (sy * 2654435761);
        h = (h >>> 0) % 37; // 0..36
        return h - 18;
    }

    public destroy(): void {
        this.texture.destroy();
        this.spriteFrame.destroy();
    }
}

/** 把任意数值夹到 [0,255] 并取整 */
function clampByte(v: number): number {
    return v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
}
