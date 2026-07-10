import { Color } from "cc";
import { MaterialType } from "./MaterialType";
import { Pixel } from "./Pixel";

/**
 * Pixel 对象池 - 复用 Pixel 对象，减少 GC 压力
 */
export class PixelPool {
    /** 对象池数组 */
    private pool: Pixel[] = [];
    /** 池的最大大小 */
    private maxSize: number;
    /** 统计信息 */
    private stats = {
        created: 0,
        reused: 0,
        returned: 0
    };

    /**
     * 构造函数
     * @param maxSize 池的最大容量（默认 10000）
     */
    public constructor(maxSize: number = 10000) {
        this.maxSize = Math.max(100, maxSize);
    }

    /**
     * 获取一个 Pixel 对象（从池中取出或创建新对象）
     * @param materialType 材料类型
     * @param density 密度
     * @param temperature 温度
     * @param lifetime 生命周期
     * @param color 颜色
     */
    public acquire(
        materialType: MaterialType,
        density: number,
        temperature: number,
        lifetime: number,
        color: Color
    ): Pixel {
        // 尝试从池中获取
        if (this.pool.length > 0) {
            const pixel = this.pool.pop()!;
            this.stats.reused++;
            
            // 重置属性
            pixel.materialType = materialType;
            pixel.density = density;
            pixel.temperature = temperature;
            pixel.lifetime = lifetime;
            pixel.color = color.clone();
            pixel.updatedThisFrame = false;
            pixel.fallingFrames = 0;
            pixel.velocityX = 0;
            pixel.velocityY = 0;
            pixel.flowDirection = 0;
            pixel.decayMaterial = MaterialType.Air;
            pixel.isCreatureBody = false;
            pixel.isPlayerSpell = false;
            pixel.moveProbability = -1;
            pixel.precipBudget = -1;
            pixel.groupId = 0;
            pixel.plantPart = 0;
            pixel.growthDir = 0;

            return pixel;
        }

        // 池为空，创建新对象
        this.stats.created++;
        return {
            materialType: materialType,
            density: density,
            temperature: temperature,
            lifetime: lifetime,
            color: color.clone(),
            updatedThisFrame: false,
            fallingFrames: 0,
            velocityX: 0,
            velocityY: 0,
            flowDirection: 0,
            decayMaterial: MaterialType.Air,
            isCreatureBody: false,
            isPlayerSpell: false,
            moveProbability: -1,
            precipBudget: -1,
            groupId: 0,
            plantPart: 0,
            growthDir: 0
        };
    }

    /**
     * 归还 Pixel 对象到池中
     * @param pixel 要归还的像素对象
     */
    public release(pixel: Pixel): void {
        if (this.pool.length < this.maxSize) {
            // 清空引用，帮助 GC
            pixel.color = null!;
            this.pool.push(pixel);
            this.stats.returned++;
        }
        // 如果池已满，让对象自然被 GC 回收
    }

    /**
     * 清空对象池
     */
    public clear(): void {
        this.pool.length = 0;
    }

    /**
     * 获取池的当前大小
     */
    public getPoolSize(): number {
        return this.pool.length;
    }

    /**
     * 获取统计信息
     */
    public getStats(): { created: number; reused: number; returned: number; poolSize: number } {
        return {
            created: this.stats.created,
            reused: this.stats.reused,
            returned: this.stats.returned,
            poolSize: this.pool.length
        };
    }

    /**
     * 重置统计信息
     */
    public resetStats(): void {
        this.stats.created = 0;
        this.stats.reused = 0;
        this.stats.returned = 0;
    }
}
