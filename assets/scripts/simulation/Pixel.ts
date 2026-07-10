import { Color } from "cc";
import { MaterialType } from "./MaterialType";


export interface Pixel{
    /** 像素类型 */
    materialType:MaterialType;
    /** 密度 */
    density:number;
    /**温度*/
    temperature:number;
    /** 生命周期 */
    lifetime:number;
    /** 颜色 */
    color:Color;
    /** 是否更新本帧 */
    updatedThisFrame:boolean;
    /** 是否是落下帧 */
    fallingFrames:number;
    /** 速度X */
    velocityX:number;
    /** 速度Y */
    velocityY:number;
    /** 流动性水平方向惯性，0=无，1=右，-1=左 */
    flowDirection:number;
    /** 衰变材料 */
    decayMaterial:MaterialType;
    /** 是否是生物体 */
    isCreatureBody:boolean;
    /** 是否是玩家法术 */
    isPlayerSpell:boolean;
    /** 每像素移动概率覆盖（-1 = 使用材料定义；木头燃烧火焰设为低值以缓慢上升） */
    moveProbability:number;
    /** 降水预算：云剩余可降水份数；-1 表示不限（如非云材料）。用尽(0)后不再下 */
    precipBudget:number;
    /** 实体分组 ID：0=未分组；>0 表示属于某个整体实体(云团/植物)，由 EntitySystem 统一驱动 */
    groupId:number;
    /** 植物部件：0=茎 1=叶 2=花 3=芽（仅 Plant 使用，其余材料恒 0） */
    plantPart:number;
    /** 上次生长方向（DIRS8 索引+1，0=无）：用于防回卷与延续抽枝趋势（仅 Plant 使用） */
    growthDir:number;
}
export namespace Pixel{
    //从材料类型创建像素
    export function createFromMaterial(materialType:MaterialType):Pixel{
        return {
            materialType: materialType,
            density: 0,
            temperature: 0,
            lifetime: 0,
            color: Color.WHITE,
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
        }
    }
}