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
            moveProbability: -1
        }
    }
}