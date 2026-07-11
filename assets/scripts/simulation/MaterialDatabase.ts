import { Color } from "cc";
import { MaterialType, PixelMovementMode } from "./MaterialType";
import { Pixel } from "./Pixel";
import { PixelPool } from "./PixelPool";
import { Effects, Reaction } from "./Reaction";

/** 季节枚举：控制环境基础温度场（每季独立的底部/顶部温度） */
export enum Season {
    Spring = 0, // 春
    Summer = 1, // 夏
    Autumn = 2, // 秋
    Winter = 3, // 冬
}

/** 季节中文名（顺序对应 Season 枚举值） */
export const SEASON_NAMES = ["春", "夏", "秋", "冬"];

/** 每季环境温场（底=低处热，顶=高处冷），单位 °C */
export const SEASON_PROFILE: Record<Season, { bottom: number; top: number }> = {
    [Season.Spring]: { bottom: 34, top: 3 },
    [Season.Summer]: { bottom: 55, top: 14 },
    [Season.Autumn]: { bottom: 38, top: -1 },
    [Season.Winter]: { bottom: 18, top: -50 },
};

/** 季节循环顺序（夏→秋→冬→春→夏），开局默认夏 */
export const SEASON_CYCLE: Season[] = [Season.Summer, Season.Autumn, Season.Winter, Season.Spring];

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
    /** 初始降水预算：云可用降水份数；-1 表示不限（默认）。用尽(0)后云不再下雪/雨 */
    startPrecip: number;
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
    /** 数据驱动反应列表：替代原 stepCell 中的硬编码 if 分支（火灭/水↔蒸汽/熔岩→石/水↔冰 + 新元素） */
    reactions?: Reaction[];
}



/** 材料数据库 - 对应 Unity 的 static class */
export class MaterialDatabase {
    private static definitions: MaterialDefinition[] = [];
    private static initialized = false;
    private static readonly AmbientTemperature: number = 20;

    // ===== 季节与环境温度场 =====
    /** 当前季节：默认夏（开局不会莫名结冰，切到冬才看到冰） */
    private static currentSeason: Season = Season.Summer;
    /** 深处地热温度：仅最底部深坑略高于凝固阈值，使最深处熔岩保持熔融、不凝固 */
    private static readonly GEOTHERMAL_BOTTOM: number = 360;
    /** 地热影响高度比例：仅最底部约 12% 高度有地热，其余高度熔岩正常冷却凝固 */
    private static readonly GEOTHERMAL_HEIGHT_FRAC: number = 0.12;

    /** Pixel 对象池 */
    private static pixelPool: PixelPool = new PixelPool(10000);

    /** 材料定义默认值（大多数材料共享的配置） */
    private static readonly DefaultDefinition: Partial<MaterialDefinition> = {
        startLifetime: 0,
        startPrecip: -1,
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
        reactions: [],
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
        this.definitions = new Array<MaterialDefinition>(26);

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
                // 沸腾(≥100→蒸汽) / 高空降雪 / 表层结冰 / 冰下蔓延
                reactions: [
                    { when: { tempGte: 100 }, effect: Effects.transformTo(MaterialType.Steam) },
                    // 高空降雪：冬季高空 + 冷(≤0) + 上方空气 → 变雪落下堆积（高空优先变雪）
                    { when: { highAltitude: true, seasonIn: [Season.Winter], tempLte: 0, topIs: [MaterialType.Air] }, effect: Effects.transformTo(MaterialType.Snow) },
                    // 表层结冰：非高空、上方是空气且温度 ≤0 才结冰（被水/冰盖住的水靠隔热保持液态）
                    { when: { tempLte: 0, topIs: [MaterialType.Air] }, effect: Effects.transformTo(MaterialType.Ice) },
                    // 冰下蔓延：上方是冰且温度 ≤-4 才继续向下结（冻结锋面深度由环境冷度自然决定）
                    { when: { tempLte: -4, topIs: [MaterialType.Ice] }, effect: Effects.transformTo(MaterialType.Ice) },
                ],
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
                // 灭火：火遇到水/冰立即变烟
                reactions: [
                    { when: { hasNeighborOf: [MaterialType.Water, MaterialType.Ice] }, effect: Effects.transformTo(MaterialType.Smoke) },
                ],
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

        // 毒：稀薄液体（密度≈水，铺展更宽更快），对玩家造成伤害
        this.definitions[MaterialType.Poison] = this.createDef(
            MaterialType.Poison,
            "毒",
            new Color(72, 214, 62, 255),
            30,
            {
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 8,
                moveProbability: 1,
                lateralProbability: 1.0,
                canBeDisplaced: true,
                playerDamagePerSecond: 8,
                playerSpeedMultiplier: 0.8,
            }
        );

        // 冰：静态固体，低温冻结；落到水中不再下落，作为固定冰块存在，被火/熔岩烤热才融化成水
        this.definitions[MaterialType.Ice] = this.createDef(
            MaterialType.Ice,
            "冰",
            new Color(132, 218, 255, 255),
            25,
            {
                movementMode: PixelMovementMode.Static,
                startTemperature: -8,
                blocksPlayer: true,
                burnoutMaterial: MaterialType.Water,
                // 冰不再作为特殊冷源：作为普通可导热固体，
                // 冷季靠扩散把冷从上往下传，暖季被环境回温加热、越过 0°C 后自然融化。
                // 融化(>0→水)
                reactions: [
                    { when: { tempGt: 0 }, effect: Effects.transformTo(MaterialType.Water) },
                ],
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
                // 凝固(<300→石头)
                reactions: [
                    { when: { tempLt: 300 }, effect: Effects.transformTo(MaterialType.Stone) },
                ],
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
                // 高空凝华(冬季高空+冷≤0→雪) / 低处冷凝(<100→水)，形成水循环
                reactions: [
                    { when: { highAltitude: true, seasonIn: [Season.Winter], tempLte: 0, topIs: [MaterialType.Air] }, effect: Effects.transformTo(MaterialType.Snow) },
                    { when: { tempLt: 100 }, effect: Effects.transformTo(MaterialType.Water) },
                ],
            }
        );

        // 油：低密度易燃液体，浮在水上、遇火剧烈燃烧生烟
        this.definitions[MaterialType.Oil] = this.createDef(
            MaterialType.Oil,
            "油",
            new Color(90, 60, 30, 255),
            20,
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
                flammability: 0.9,
                igniteTemperature: 110,
                burnoutMaterial: MaterialType.Smoke,
            }
        );

        // 酸：较重液体（毒黄），腐蚀石头/木头/沙子；按溶解量消耗自身，耗尽被中和成水
        this.definitions[MaterialType.Acid] = this.createDef(
            MaterialType.Acid,
            "酸",
            new Color(225, 210, 55, 255),
            42,
            {
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 5,
                moveProbability: 1,
                lateralProbability: 0.82,
                startLifetime: 300,
                canBeDisplaced: true,
                playerDamagePerSecond: 6,
                reactions: [
                    { when: {}, effect: Effects.corrode([MaterialType.Stone, MaterialType.Wood, MaterialType.Sand], 0.08, MaterialType.Air, 4, MaterialType.Water) },
                ],
            }
        );

        // 火药：粉末，遇火或高温爆炸（复用 grid.explodeCircle）
        this.definitions[MaterialType.Gunpowder] = this.createDef(
            MaterialType.Gunpowder,
            "火药",
            new Color(60, 56, 50, 255),
            52,
            {
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 0.9,
                lateralProbability: 0.6,
                canBeDisplaced: true,
                reactions: [
                    { when: { hasNeighborOf: [MaterialType.Fire] }, effect: Effects.explode(5) },
                    { when: { tempGte: 70 }, effect: Effects.explode(5) },
                ],
            }
        );

        // 植物：固定植被（不移动），邻水蔓延生长、可燃
        this.definitions[MaterialType.Plant] = this.createDef(
            MaterialType.Plant,
            "植物",
            new Color(40, 130, 50, 255),
            8,
            {
                movementMode: PixelMovementMode.Static,
                canBeDisplaced: true,
                flammability: 0.5,
                igniteTemperature: 130,
                burnoutMaterial: MaterialType.Ash,
                // 反应交由 EntitySystem 统一驱动（整株共享蓄能、长出新整团小苗），此处清空
                reactions: [],
            }
        );

        // 雪：轻质粉末，高空由水/蒸汽变来落下堆积；暖于 0°C 融化成水
        this.definitions[MaterialType.Snow] = this.createDef(
            MaterialType.Snow,
            "雪",
            new Color(240, 248, 255, 255),
            22,
            {
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 1,
                lateralProbability: 0.7,
                canBeDisplaced: true,
                startTemperature: -10,
                // 融化(>0→水)
                reactions: [
                    { when: { tempGt: 0 }, effect: Effects.transformTo(MaterialType.Water) },
                ],
            }
        );

        // 云：高空气体，冬天(<0°C)从云底降雪、暖时(≥2°C)偶滴雨
        this.definitions[MaterialType.Cloud] = this.createDef(
            MaterialType.Cloud,
            "云",
            new Color(225, 230, 236, 200),
            -8,
            {
                movementMode: PixelMovementMode.Gas,
                verticalDirection: 1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 4,
                moveProbability: 0.85,
                lateralProbability: 0.9,
                canBeDisplaced: false,
                startTemperature: 5,
                // 降水预算：云存水改由 EntitySystem.condenseClouds 经蒸汽 accretion 积累到组状态(precipBudget)，
                // 此处不再用材料默认预算（置 -1，避免与组状态冲突）
                startPrecip: -1,
                // 反应交由 EntitySystem 统一驱动（整团共享充能/预算，整团位移），此处清空
                reactions: [],
            }
        );

        // 雨：下落液体（淡蓝），冷处(<0°C)冻成冰雹，碰到水则并入水
        this.definitions[MaterialType.Rain] = this.createDef(
            MaterialType.Rain,
            "雨",
            new Color(120, 180, 240, 230),
            28,
            {
                movementMode: PixelMovementMode.Liquid,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 4,
                moveProbability: 1,
                lateralProbability: 0.5,
                canBeDisplaced: true,
                startTemperature: 8,
                reactions: [
                    { when: { tempLt: 0 }, effect: Effects.transformTo(MaterialType.Hail) },
                    { when: { hasNeighborOf: [MaterialType.Water] }, effect: Effects.transformTo(MaterialType.Water) },
                ],
            }
        );

        // 冰雹：高密度粉末（沉过雪/水），-6°C 起步，暖于 2°C 融水（冻雨形态）
        this.definitions[MaterialType.Hail] = this.createDef(
            MaterialType.Hail,
            "冰雹",
            new Color(200, 232, 255, 255),
            55,
            {
                movementMode: PixelMovementMode.Powder,
                verticalDirection: -1,
                canMoveVertical: true,
                canMoveDiagonal: true,
                moveProbability: 0.95,
                lateralProbability: 0.4,
                canBeDisplaced: true,
                startTemperature: -6,
                reactions: [
                    { when: { tempGt: 2 }, effect: Effects.transformTo(MaterialType.Water) },
                ],
            }
        );

        // 风：半透明气体，沿水平流向横扫；粉末/雪邻格有风时被吹向风向（见 MovementSystem.tryWindPush）
        this.definitions[MaterialType.Wind] = this.createDef(
            MaterialType.Wind,
            "风",
            new Color(210, 220, 230, 70),
            -30,
            {
                movementMode: PixelMovementMode.Gas,
                verticalDirection: 0,
                canMoveVertical: false,
                canMoveDiagonal: true,
                canMoveHorizontal: true,
                horizontalSearchDistance: 8,
                moveProbability: 1,
                lateralProbability: 1,
                canBeDisplaced: true,
            }
        );

        // 海绵：固定固体，吸水存于 lifetime，受热(≥50°C)把水"挤"到相邻空气处
        this.definitions[MaterialType.Sponge] = this.createDef(
            MaterialType.Sponge,
            "海绵",
            new Color(226, 198, 160, 255),
            24,
            {
                movementMode: PixelMovementMode.Static,
                canBeDisplaced: false,
                // 吸水：邻水按概率被吸收(变空气，水存入本格 lifetime)，封顶 40
                // 受热(≥50°C)：把储存的水挤到相邻空气处，lifetime 递减；干后停止
                reactions: [
                    { when: {}, effect: Effects.absorb([MaterialType.Water], MaterialType.Air, 1, 40, 0.5) },
                    { when: { tempGte: 50 }, effect: Effects.release(MaterialType.Water, 0.5, 2) },
                ],
            }
        );

        // 干冰：极冷固体，主动把邻格水冻成冰；自身缓慢升华消失（任何季节/高度都能造冰）
        this.definitions[MaterialType.DryIce] = this.createDef(
            MaterialType.DryIce,
            "干冰",
            new Color(225, 240, 250, 255),
            30,
            {
                movementMode: PixelMovementMode.Static,
                startTemperature: -78,
                startLifetime: 300,
                lifetimeDecay: 0.5,
                consumesLifetime: true,
                burnoutMaterial: MaterialType.Air, // 升华消失
                // 主动冻结：邻格水按概率冻成冰
                reactions: [
                    { when: {}, effect: Effects.affectNeighbors([MaterialType.Water], 0.4, MaterialType.Ice) },
                ],
            }
        );

        // 导火索：固定固体，被火/燃烧中的导火索/熔岩点燃后进入"燃烧中的导火索"状态，
        // 火焰沿索逐格蔓延(延时)，末端烧尽变火引爆/点燃目标
        this.definitions[MaterialType.Fuse] = this.createDef(
            MaterialType.Fuse,
            "导火索",
            new Color(96, 72, 44, 255),
            20,
            {
                movementMode: PixelMovementMode.Static,
                canBeDisplaced: false,
                flammability: 0,
                igniteTemperature: 0,
                startLifetime: 3, // 点燃倒计时（兼作 igniteDelay 计时器）；≥2 才能打破同帧级联
                // 邻火/燃烧中的导火索/熔岩 → 倒计时结束才进入燃烧状态（左右对称蔓延）
                reactions: [
                    { when: { hasNeighborOf: [MaterialType.Fire, MaterialType.BurningFuse, MaterialType.Lava] }, effect: Effects.igniteDelay(MaterialType.BurningFuse) },
                ],
            }
        );

        // 燃烧中的导火索：固定燃烧前沿，逐格点亮相邻导火索；
        // 中段烧尽变烟（烟低温且非热源，上飘不会引燃别处导火索），仅末端接触火药/油时才变火去引爆。
        this.definitions[MaterialType.BurningFuse] = this.createDef(
            MaterialType.BurningFuse,
            "燃烧中的导火索",
            new Color(255, 140, 40, 255),
            26,
            {
                movementMode: PixelMovementMode.Static,
                canBeDisplaced: false,
                startLifetime: 6,
                lifetimeDecay: 1,
                consumesLifetime: true,
                // 中段：烧尽变烟，不再产出会上飘去点别处导火索的火
                burnoutMaterial: MaterialType.Smoke,
                // 末端：仅相邻有火药/油时才变火引爆（靠 stepCell 第4步 reactions 在寿命耗尽前触发）
                reactions: [
                    { when: { hasNeighborOf: [MaterialType.Gunpowder, MaterialType.Oil] }, effect: Effects.transformTo(MaterialType.Fire) },
                ],
                playerDamagePerSecond: 4,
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
        const pixel = this.pixelPool.acquire(
            definition.type,
            definition.density,
            definition.startTemperature,
            definition.startLifetime,
            definition.color
        );
        pixel.precipBudget = definition.startPrecip;
        return pixel;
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

    /** 当前季节 */
    public static get currentSeasonValue(): Season { return this.currentSeason; }
    /** 切换季节（按给定枚举值直接设定） */
    public static setSeason(s: Season): void { this.currentSeason = s; }
    /** 循环到下一季（夏→秋→冬→春→夏），返回新季节 */
    public static cycleSeason(): Season {
        const i = SEASON_CYCLE.indexOf(this.currentSeason);
        this.currentSeason = SEASON_CYCLE[(i + 1) % SEASON_CYCLE.length];
        return this.currentSeason;
    }

    /** 某高度的环境温度（空气/水/水蒸气等的冷却目标），线性插值：低处热、高处冷。
     *  温度场由当前季节决定（每季独立的底部/顶部温度）。 */
    public static ambientAt(y: number, height: number): number {
        const t = MaterialDatabase.heightT(y, height);
        const s = SEASON_PROFILE[this.currentSeason];
        return s.bottom + (s.top - s.bottom) * t;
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
