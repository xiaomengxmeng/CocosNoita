import { MaterialType } from "./MaterialType";

/**
 * 整体对象的形状模板（0/1 掩码盖章）已于 2026-07-10 的涌现式重构中弃用。
 * 云改为由高空冷区的蒸汽逐格 accretion 长成（见 EntitySystem.condenseClouds）；
 * 植物改为玩家落种子后逐格抽枝生长（见 EntitySystem.plantSeed / behavePlant）。
 * 本文件保留为通用模板工具，但云/植物不再使用任何模板。
 */
export class MaterialTemplate {
    /** 主模板（已弃用：云/植物不再使用） */
    private static readonly mainTemplates: Partial<Record<MaterialType, number[][]>> = {};
    /** 小模板（已弃用：云/植物不再使用） */
    private static readonly smallTemplates: Partial<Record<MaterialType, number[][]>> = {};

    /** 取模板；small=true 返回小号版。已弃用，恒返回 null（云/植物走涌现成形） */
    public static get(type: MaterialType, small = false): number[][] | null {
        const t = small ? MaterialTemplate.smallTemplates[type] : MaterialTemplate.mainTemplates[type];
        return t ? t : null;
    }
}
