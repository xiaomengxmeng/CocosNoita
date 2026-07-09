import { MaterialType } from "./MaterialType";

/**
 * 整体对象的形状模板。
 * 每个模板是一个以 (0,0) 居中的 0/1 掩码（1=填充），落笔时按掩码盖章，天然呈现物体轮廓。
 * main = 笔刷生成的主物体（较大、有形状）；small = 分裂/开花产生的子物体（小号、同样有形状）。
 */
export class MaterialTemplate {
    private static readonly mainTemplates: Partial<Record<MaterialType, number[][]>> = {
        // 云：双顶鼓包 + 饱满中段 + 略平底部（约 30 像素，比原 8 像素大），呈现蓬松云朵轮廓
        [MaterialType.Cloud]: [
            [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
            [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
            [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
        ],
        // 植物：灌木冠 + 细茎（约 16 像素），一眼是株植物
        [MaterialType.Plant]: [
            [0, 0, 1, 1, 0, 0],
            [0, 1, 1, 1, 1, 0],
            [1, 1, 1, 1, 1, 1],
            [0, 0, 1, 1, 0, 0],
            [0, 0, 1, 0, 0, 0],
            [0, 0, 1, 0, 0, 0],
        ],
    };

    private static readonly smallTemplates: Partial<Record<MaterialType, number[][]>> = {
        // 小云（分裂产生，约 11 像素），同样保持云形
        [MaterialType.Cloud]: [
            [0, 1, 1, 1, 0],
            [1, 1, 1, 1, 1],
            [0, 1, 1, 1, 0],
        ],
        // 小苗（开花产生，约 8 像素），完整小植物轮廓
        [MaterialType.Plant]: [
            [0, 1, 1, 0],
            [1, 1, 1, 1],
            [0, 1, 0, 0],
            [0, 1, 0, 0],
        ],
    };

    /** 取模板；small=true 返回小号版。无对应模板返回 null */
    public static get(type: MaterialType, small = false): number[][] | null {
        const t = small ? MaterialTemplate.smallTemplates[type] : MaterialTemplate.mainTemplates[type];
        return t ? t : null;
    }
}
