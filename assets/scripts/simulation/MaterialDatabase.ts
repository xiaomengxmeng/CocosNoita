import { Color } from "cc";
import { MaterialType, PixelMovementMode } from "./MaterialType";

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
    /** 热量释放 */
    heatEmission: number;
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
}



/** 材料数据库 - 对应 Unity 的 static class */
export class MaterialDatabase {
    private static definitions: MaterialDefinition[] = [];
    private static readonly AmbientTemperature: number = 20;

    /** 检查是否是空气 */
    public static isAir(def: MaterialDefinition): boolean {
        return def.type === MaterialType.Air;
    }

    /** 检查是否是可燃物 */
    public static isFlammable(def: MaterialDefinition): boolean {
        return def.flammability > 0;
    }
    public static initialize(): void {
        this.definitions = new Array<MaterialDefinition>(12);

        // 空气：可被替换、不阻挡玩家，是所有空格子的默认材料
        this.definitions[MaterialType.Air] = {
            type: MaterialType.Air,
            displayName: "空气",
            color: new Color(8 / 255, 10 / 255, 14 / 255, 1),
            density: 0,
            startTemperature: this.AmbientTemperature,
            startLifetime: 0,
            movementMode: PixelMovementMode.Static,
            verticalDirection: 0,
            canMoveVertical: false,
            canMoveDiagonal: false,
            canMoveHorizontal: false,
            horizontalSearchDistance: 1,
            moveProbability: 0,
            lateralProbability: 0,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 沙子：高密度粉末，主要向下和斜下移动
        this.definitions[MaterialType.Sand] = {
            type: MaterialType.Sand,
            displayName: "沙子",
            color: new Color(213 / 255, 183 / 255, 104 / 255, 1),
            density: 70,
            startTemperature: this.AmbientTemperature,
            startLifetime: 0,
            movementMode: PixelMovementMode.Powder,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: false,
            horizontalSearchDistance: 1,
            moveProbability: 1,
            lateralProbability: 1,
            canBeDisplaced: false,
            blocksPlayer: true,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 水：中等密度液体，可横向搜索以形成流动效果
        this.definitions[MaterialType.Water] = {
            type: MaterialType.Water,
            displayName: "水",
            color: new Color(44 / 255, 134 / 255, 214 / 255, 1),
            density: 30,
            startTemperature: this.AmbientTemperature,
            startLifetime: 0,
            movementMode: PixelMovementMode.Liquid,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: true,
            horizontalSearchDistance: 6,
            moveProbability: 1,
            lateralProbability: 0.78,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 0.55,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 烟：低密度气体，向上扩散并随寿命消散
        this.definitions[MaterialType.Smoke] = {
            type: MaterialType.Smoke,
            displayName: "烟",
            color: new Color(104 / 255, 112 / 255, 116 / 255, 180 / 255),
            density: -10,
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
            blocksPlayer: false,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: true,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 火：释放热量并在寿命结束后变成烟或其他衰变材料
        this.definitions[MaterialType.Fire] = {
            type: MaterialType.Fire,
            displayName: "火",
            color: new Color(255 / 255, 104 / 255, 28 / 255, 1),
            density: -20,
            startTemperature: 420,
            startLifetime: 30,
            movementMode: PixelMovementMode.Static,
            verticalDirection: 0,
            canMoveVertical: false,
            canMoveDiagonal: false,
            canMoveHorizontal: false,
            horizontalSearchDistance: 1,
            moveProbability: 0,
            lateralProbability: 0,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 18,
            playerSpeedMultiplier: 1,
            consumesLifetime: true,
            lifetimeDecay: 1,
            heatEmission: 34,
            igniteTemperature: 145,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Smoke,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 18,
            burnLifetimeMax: 42,
        };

        // 石头：静态且阻挡玩家，用作地形和容器
        this.definitions[MaterialType.Stone] = {
            type: MaterialType.Stone,
            displayName: "石头",
            color: new Color(92 / 255, 84 / 255, 74 / 255, 1),
            density: 100,
            startTemperature: this.AmbientTemperature,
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
            blocksPlayer: true,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 木头：静态可燃材料，点燃后进入火焰/灰烬链路
        this.definitions[MaterialType.Wood] = {
            type: MaterialType.Wood,
            displayName: "木头",
            color: new Color(126 / 255, 78 / 255, 38 / 255, 1),
            density: 82,
            startTemperature: this.AmbientTemperature,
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
            blocksPlayer: true,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 125,
            flammability: 0.64,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Ash,
            alternateBurnoutMaterial: MaterialType.Smoke,
            alternateBurnoutChance: 0.35,
            burnLifetimeMin: 34,
            burnLifetimeMax: 70,
        };

        // 灰烬：轻质粉末，是燃烧后的残留物
        this.definitions[MaterialType.Ash] = {
            type: MaterialType.Ash,
            displayName: "灰烬",
            color: new Color(78 / 255, 74 / 255, 68 / 255, 1),
            density: 18,
            startTemperature: this.AmbientTemperature,
            startLifetime: 0,
            movementMode: PixelMovementMode.Powder,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: false,
            horizontalSearchDistance: 1,
            moveProbability: 0.75,
            lateralProbability: 0.55,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 毒：中等密度液体，对玩家造成伤害
        this.definitions[MaterialType.Poison] = {
            type: MaterialType.Poison,
            displayName: "毒",
            color: new Color(72 / 255, 214 / 255, 62 / 255, 1),
            density: 32,
            startTemperature: this.AmbientTemperature,
            startLifetime: 0,
            movementMode: PixelMovementMode.Liquid,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: true,
            horizontalSearchDistance: 5,
            moveProbability: 1,
            lateralProbability: 0.82,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 8,
            playerSpeedMultiplier: 0.8,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 冰：静态材料，低温，融化后变成水
        this.definitions[MaterialType.Ice] = {
            type: MaterialType.Ice,
            displayName: "冰",
            color: new Color(132 / 255, 218 / 255, 255 / 255, 1),
            density: 76,
            startTemperature: -8,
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
            blocksPlayer: true,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Water,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 熔岩：高密度液体，高温，燃烧后变成石头
        this.definitions[MaterialType.Lava] = {
            type: MaterialType.Lava,
            displayName: "熔岩",
            color: new Color(255 / 255, 78 / 255, 20 / 255, 1),
            density: 88,
            startTemperature: 760,
            startLifetime: 0,
            movementMode: PixelMovementMode.Liquid,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: true,
            horizontalSearchDistance: 3,
            moveProbability: 0.72,
            lateralProbability: 0.45,
            canBeDisplaced: false,
            blocksPlayer: false,
            playerDamagePerSecond: 75,
            playerSpeedMultiplier: 0.45,
            consumesLifetime: false,
            lifetimeDecay: 1,
            heatEmission: 48,
            igniteTemperature: 160,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Stone,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };

        // 碎片：轻质粉末，有有限生命周期
        this.definitions[MaterialType.Debris] = {
            type: MaterialType.Debris,
            displayName: "碎片",
            color: new Color(126 / 255, 106 / 255, 82 / 255, 1),
            density: 62,
            startTemperature: this.AmbientTemperature,
            startLifetime: 120,
            movementMode: PixelMovementMode.Powder,
            verticalDirection: -1,
            canMoveVertical: true,
            canMoveDiagonal: true,
            canMoveHorizontal: false,
            horizontalSearchDistance: 1,
            moveProbability: 0.9,
            lateralProbability: 0.65,
            canBeDisplaced: true,
            blocksPlayer: false,
            playerDamagePerSecond: 0,
            playerSpeedMultiplier: 1,
            consumesLifetime: true,
            lifetimeDecay: 1,
            heatEmission: 0,
            igniteTemperature: 0,
            flammability: 0,
            burnMaterial: MaterialType.Fire,
            burnoutMaterial: MaterialType.Air,
            alternateBurnoutMaterial: MaterialType.Air,
            alternateBurnoutChance: 0,
            burnLifetimeMin: 1,
            burnLifetimeMax: 1,
        };
    }

    /** 获取材料定义 */
    public static get(type: MaterialType): MaterialDefinition {
        const index = Number(type);
        if (index < 0 || index >= this.definitions.length) {
            return this.definitions[MaterialType.Air];
        }
        return this.definitions[index];
    }
    /** 创建像素*/
    public static createPixel(type: MaterialType): any {
        const definition = this.get(type);
        return {
            materialType: definition.type,
            density: definition.density,
            temperature: definition.startTemperature,
            lifetime: definition.startLifetime,
            color: definition.color.clone(),
            updatedThisFrame: false,
            fallingFrames: 0,
            velocityX: 0,
            velocityY: 0,
            decayMaterial: definition.burnoutMaterial,
            isCreatureBody: false,
            isPlayerSpell: false
        };
    }
    /** 获取环境温度 */
    public static get Ambient(): number {
        return this.AmbientTemperature;
    }
}
