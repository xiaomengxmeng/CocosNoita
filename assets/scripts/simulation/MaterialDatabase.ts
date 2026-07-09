import { Color } from "cc";
import { MaterialType, PixelMovementMode } from "./MaterialType";
import { Pixel } from "./Pixel";
import { PixelPool } from "./PixelPool";

/** 材料定义接口 - 对应 Unity 的 readonly struct */
export interface MaterialDefinition {
    /** 材质类型 */
    type: MaterialType;
    /** 显示名称 */
    displayName: string;
    /** 颜色 */
    color: Color;
    /** 密度 */
    density: number;
    /** 初始温度 */
    startTemperature: number;
    /** 初始生命周期 */
    startLifetime: number;
    /** 移动模式 */
    movementMode: PixelMovementMode;
    /** 垂直方向 */
    verticalDirection: number;
    /** 能否垂直移动 */
    canMoveVertical: boolean;
    /** 能否对角移动 */
    canMoveDiagonal: boolean;
    /** 能否水平移动 */
    canMoveHorizontal: boolean;
    /** 水平搜索距离 */
    horizontalSearchDistance: number;
    /** 移动概率 */
    moveProbability: number;
    /** 横向概率 */
    lateralProbability: number;
    /** 是否可被置换 */
    canBeDisplaced: boolean;
    /** 是否阻挡玩家 */
    blocksPlayer: boolean;
    /** 对玩家每秒伤害 */
    playerDamagePerSecond: number;
    /** 玩家速度乘数 */
    playerSpeedMultiplier: number;
    /** 是否消耗生命周期 */
    consumesLifetime: boolean;
    /** 生命周期衰减 */
    lifetimeDecay: number;
    /** 是否为热源（维持自身高温并向外传热，如火焰、熔岩） */
    isHeatSource: boolean;
    /** 是否为冷源（维持自身低温，如冰，可被加热融化） */
    isColdSource: boolean;
    /** 点燃温度 */
    igniteTemperature: number;
    /** 可燃性 */
    flammability: number;
    /** 燃烧时变成的材质 */
    burnMaterial: MaterialType;
    /** 燃尽后变成的材质 */
    burnoutMaterial: MaterialType;
    /** 替代燃尽材质 */
    alternateBurnoutMaterial: MaterialType;
    /** 替代燃尽概率 */
    alternateBurnoutChance: number;
    /** 燃烧生命周期最小值 */
    burnLifetimeMin: number;
    /** 燃烧生命周期最大值 */
    burnLifetimeMax: number;
    /** 燃烧火焰是否上升（默认 true；木头设为 false 以缓慢上升，避免灰被带飞） */
    burnRise: boolean;
    /** 指定缓慢冷却速率（°C/帧，>0 时跳过猛烈的扩散/牛顿冷却，用于熔岩、水蒸气） */
    coolingRate: number;
}



/** 材料数据库 - 对应 Unity 的 static class */
export class MaterialDatabase {
    private static definitions: MaterialDefinition[] = [];
    private static initialized = false;
    private static readonly AmbientTemperature: number = 20;

    // ===== 高度温度场（低处热 / 高处冷）=====
    /** 低处(y=0)环境温度：热低地 */
    private static readonly TEMP_BOTTOM: number = 45;
    /** 高处(y=H-1)环境温度：极寒峰顶 */
    private static readonly TEMP_TOP: number = -20;
    /** 深处地热温度：仅最底部深坑略高于凝固阈值，使最深处熔岩保持熔融、不凝固 */
    private static readonly GEOTHERMAL_BOTTOM: number = 360;
    /** 地热影响高度比例：仅最底部约 12% 高度有地热，其余高度熔岩正常冷却凝固 */
    private static readonly GEOTHERMAL_HEIGHT_FRAC: number = 0.12;

    /** Pixel 对象池 */
    private static pixelPool: PixelPool = new PixelPool(10000);

    /** 材料定义默认值（大多数材料共享的配置） */
    private static readonly DefaultDefinition: Partial<MaterialDefinition> = {
        startLifetime: 0,
        movementMode: PixelMovementMode.Static,
        verticalDirection: 0,
        canMoveVertical: false,
        canMoveDiagonal: false,
        canMoveHorizontal: false,
        horizontalSearchDistance: 1,
        moveProbability: 0,
        lateralProbability: 0,
        canBeDisplaced: false,
        blocksPlayer: false,
        playerDamagePerSecond: 0,
        playerSpeedMultiplier: 1,
        consumesLifetime: false,
        lifetimeDecay: 1,
        isHeatSource: false,
        isColdSource: false,
        igniteTemperature: 0,
        flammability: 0,
        burnMaterial: MaterialType.Fire,
        burnoutMaterial: MaterialType.Air,
        alternateBurnoutMaterial: MaterialType.Air,
        alternateBurnoutChance: 0,
        burnLifetimeMin: 1,
        burnLifetimeMax: 1,
        burnRise: true,
        coolingRate: 0,
    };

    /**
     * 创建材料定义（使用默认值 + 覆盖）
     * @param type 材料类型
     * @param displayName 显示名称
     * @param color 颜色
     * @param density 密度
     * @param overrides 要覆盖的属性
     */
    private static createDef(
        type: MaterialType,
        displayName: string,
        color: Color,
        density: number,
        overrides: Partial<MaterialDefinition> = {}
    ): MaterialDefinition {
        return {
            type,
            displayName,
            color,
            density,
            startTemperature: this.AmbientTemperature,
            ...this.DefaultDefinition,
            ...overrides,
        } as MaterialDefinition;
    }

    /** 检查是否是空气 */
    public static isAir(def: MaterialDefinition): boolean {
        return def.type === MaterialType.Air;
    }

    /** 检查是否是可燃物 */
    public static isFlammable(def: MaterialDefinition): boolean {
        return def.flammability > 0;
    }
    public static initialize(): void {
        if (this.initialized) return;
        this.definitions = new Array<MaterialDefinition>(13);

        // 空气：可被替换、不阻挡玩家，是所有空格子的默认材料
        this.definitions[MaterialType.Air] = this.createDef(
            MaterialType.Air,
            "空气",
            new Color(8, 10, 14, 255),
            0,
            { canBeDisplaced: true }
        );

        // 沙子：高密度粉末，主要向下和斜下移动
        this.definitions[MaterialType.Sand] = this.createDef(
            MaterialType.Sand,
            "沙子",
            new Color(213, 183, 104, 255),
            70,
            {
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 1,
                lateralProbability: 1,
                blocksPlayer: true,
            }
        );

        // 水：中等密度液体，可横向搜索以形成流动效果
        this.definitions[MaterialType.Water] = this.createDef(
            MaterialType.Water,
            "水",
            new Color(44, 134, 214, 255),
            30,
            {
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 6,
                moveProbability: 1,
                lateralProbability: 0.78,
                canBeDisplaced: true,
                playerSpeedMultiplier: 0.55,
            }
        );

        // 烟：低密度气体，向上扩散并随寿命消散
        this.definitions[MaterialType.Smoke] = this.createDef(
            MaterialType.Smoke,
            "烟",
            new Color(104, 112, 116, 180),
            -10,
            {
                startTemperature: 55,
                startLifetime: 150,
                movementMode: PixelMovementMode.Gas,
                verticalDirection: 1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 3,
                moveProbability: 0.92,
                lateralProbability: 0.86,
                canBeDisplaced: true,
                consumesLifetime: true,
            }
        );

        // 火：释放热量并在寿命结束后变成烟或其他衰变材料
        this.definitions[MaterialType.Fire] = this.createDef(
            MaterialType.Fire,
            "火",
            new Color(255, 104, 28, 255),
            -20,
            {
                startTemperature: 420,
                startLifetime: 30,
                canBeDisplaced: true,
                playerDamagePerSecond: 18,
                consumesLifetime: true,
                isHeatSource: true,
                igniteTemperature: 145,
                burnoutMaterial: MaterialType.Smoke,
                burnLifetimeMin: 18,
                burnLifetimeMax: 42,
                movementMode: PixelMovementMode.Gas,
                verticalDirection: 1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 3,
                moveProbability: 0.92,
                lateralProbability: 0.86,
            }
        );

        // 石头：静态且阻挡玩家，用作地形和容器
        this.definitions[MaterialType.Stone] = this.createDef(
            MaterialType.Stone,
            "石头",
            new Color(92, 84, 74, 255),
            100,
            { blocksPlayer: true }
        );

        // 木头：静态可燃材料，点燃后进入火焰/灰烬链路
        this.definitions[MaterialType.Wood] = this.createDef(
            MaterialType.Wood,
            "木头",
            new Color(126, 78, 38, 255),
            82,
            {
                blocksPlayer: true,
                igniteTemperature: 125,
                flammability: 0.64,
                burnRise: false,
                burnoutMaterial: MaterialType.Ash,
                alternateBurnoutMaterial: MaterialType.Smoke,
                alternateBurnoutChance: 0.35,
                burnLifetimeMin: 34,
                burnLifetimeMax: 70,
            }
        );

        // 灰烬：轻质粉末，是燃烧后的残留物，会随时间消散
        this.definitions[MaterialType.Ash] = this.createDef(
            MaterialType.Ash,
            "灰烬",
            new Color(78, 74, 68, 255),
            18,
            {
                startLifetime: 420,
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 0.75,
                lateralProbability: 0.55,
                canBeDisplaced: true,
                consumesLifetime: true,
            }
        );

        // 毒：中等密度液体，对玩家造成伤害
        this.definitions[MaterialType.Poison] = this.createDef(
            MaterialType.Poison,
            "毒",
            new Color(72, 214, 62, 255),
            32,
            {
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 5,
                moveProbability: 1,
                lateralProbability: 0.82,
                canBeDisplaced: true,
                playerDamagePerSecond: 8,
                playerSpeedMultiplier: 0.8,
            }
        );

        // 冰：粉末材料，低温，受重力下落；密度 25 低于水 30，落入水中会停在水面（浮在水上），融化后变成水
        this.definitions[MaterialType.Ice] = this.createDef(
            MaterialType.Ice,
            "冰",
            new Color(132, 218, 255, 255),
            25,
            {
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 1,
                lateralProbability: 1,
                startTemperature: -8,
                blocksPlayer: true,
                burnoutMaterial: MaterialType.Water,
                isColdSource: true,
            }
        );

        // 熔岩：高密度液体，高温，燃烧后变成石头
        this.definitions[MaterialType.Lava] = this.createDef(
            MaterialType.Lava,
            "熔岩",
            new Color(255, 78, 20, 255),
            88,
            {
                startTemperature: 760,
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 3,
                moveProbability: 0.72,
                lateralProbability: 0.45,
                playerDamagePerSecond: 75,
                playerSpeedMultiplier: 0.45,
                isHeatSource: true,
                igniteTemperature: 160,
                burnoutMaterial: MaterialType.Stone,
                coolingRate: 0.5,
            }
        );

        // 碎片：轻质粉末，有有限生命周期
        this.definitions[MaterialType.Debris] = this.createDef(
            MaterialType.Debris,
            "碎片",
            new Color(126, 106, 82, 255),
            62,
            {
                startLifetime: 120,
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 0.9,
                lateralProbability: 0.65,
                canBeDisplaced: true,
                consumesLifetime: true,
            }
        );

        // 水蒸气：轻质气体，水沸腾后生成，缓慢冷却后冷凝回水（形成水循环）
        this.definitions[MaterialType.Steam] = this.createDef(
            MaterialType.Steam,
            "水蒸气",
            new Color(214, 220, 226, 205),
            -12,
            {
                startTemperature: 130,
                movementMode: PixelMovementMode.Gas,
                verticalDirection: 1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 3,
                moveProbability: 0.9,
                lateralProbability: 0.8,
                canBeDisplaced: true,
                coolingRate: 0.15,
            }
        );

        this.initialized = true;
    }

    /** 获取材料定义 */
    public static get(type: MaterialType): MaterialDefinition {
        if (!this.initialized) this.initialize();
        const index = Number(type);
        const def = Number.isInteger(index) && index >= 0 && index < this.definitions.length
            ? this.definitions[index]
            : undefined;
        return def ?? this.definitions[MaterialType.Air];
    }
    /** 创建像素 - 使用对象池复用对象*/
    public static createPixel(type: MaterialType): Pixel {
        const definition = this.get(type);
        return this.pixelPool.acquire(
            definition.type,
            definition.density,
            definition.startTemperature,
            definition.startLifetime,
            definition.color
        );
    }
    /**
     * 创建一个燃烧中的像素（火），统一收口所有点火逻辑
     * 复用对象池，并继承来源材料的 burnMaterial / burnoutMaterial / 寿命范围
     * @param sourceType 来源材料类型（如木头、熔岩），决定燃烧配置
     */
    public static createBurningPixel(sourceType: MaterialType): Pixel {
        const sourceDef = this.get(sourceType);
        const fireDef = this.get(sourceDef.burnMaterial);
        const lifetime = this.randInt(sourceDef.burnLifetimeMin, sourceDef.burnLifetimeMax)


        const burning = this.pixelPool.acquire(
            fireDef.type,
            fireDef.density,
            Math.max(fireDef.startTemperature, sourceDef.startTemperature),
            lifetime,
            fireDef.color
        );
        // 继承燃烧后沉降材料；应用 alternateBurnoutChance 决定灰烬/烟
        let decay = sourceDef.burnoutMaterial;
        if (sourceDef.alternateBurnoutChance > 0 &&
            Math.random() < sourceDef.alternateBurnoutChance) {
            decay = sourceDef.alternateBurnoutMaterial;
        }
        burning.decayMaterial = decay;
        // 木头等不上升的燃烧材料：给火焰一个很低的上升概率，使其缓慢上升而非急升
        // （缓升可避免燃尽后的灰烬被火焰直接带飞到空中静止）
        if (!sourceDef.burnRise) {
            burning.moveProbability = 0.18;
        }
        burning.updatedThisFrame = true;
        return burning;
    }


    /** 整数随机（含端点），内部工具 */
    private static randInt(min: number, max: number): number {
        return Math.floor(Math.random() * (max - min + 1) + min);
    }


    /** 释放像素回对象池 */
    public static releasePixel(pixel: Pixel): void {
        this.pixelPool.release(pixel);
    }

    /** 获取对象池统计信息 */
    public static getPoolStats(): { created: number; reused: number; returned: number; poolSize: number } {
        return this.pixelPool.getStats();
    }
    /** 获取环境温度（固定常量，用于新生成像素的默认起始温度参考） */
    public static get Ambient(): number {
        return this.AmbientTemperature;
    }

    /** 高度归一化：0=底部(低/热)，1=顶部(高/冷) */
    private static heightT(y: number, height: number): number {
        return height <= 1 ? 0 : y / (height - 1);
    }

    /** 某高度的环境温度（空气/水/水蒸气等的冷却目标），线性插值：低处热、高处冷 */
    public static ambientAt(y: number, height: number): number {
        const t = MaterialDatabase.heightT(y, height);
        return MaterialDatabase.TEMP_BOTTOM
            + (MaterialDatabase.TEMP_TOP - MaterialDatabase.TEMP_BOTTOM) * t;
    }

    /** 熔岩在某高度的平衡温度 = max(空气环境, 地热)。
     *  低处地热>300 → 熔岩保持高温不凝固；高地热消失 → 向冷环境冷却、跌破300凝固成石头。 */
    public static lavaEquilibrium(y: number, height: number): number {
        const air = MaterialDatabase.ambientAt(y, height);
        const t = MaterialDatabase.heightT(y, height);
        const geo = t >= MaterialDatabase.GEOTHERMAL_HEIGHT_FRAC
            ? 0
            : MaterialDatabase.GEOTHERMAL_BOTTOM * (1 - t / MaterialDatabase.GEOTHERMAL_HEIGHT_FRAC);
        return Math.max(air, geo);
    }
}
