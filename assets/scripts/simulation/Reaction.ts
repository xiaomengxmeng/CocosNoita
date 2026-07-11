import { MaterialType } from "./MaterialType";
import type { MaterialDefinition } from "./MaterialDatabase";
import type { Pixel } from "./Pixel";
import type { PixelGrid } from "./PixelGrid";

/**
 * 数据驱动反应引擎
 * ----------------
 * 用「触发条件 when + 效果回调 effect」描述材料间的互动，替代原 stepCell 中的硬编码 if 分支。
 * 所有行为差异都收敛到可复用的 Effects 构造器，未来加新行为（导电/腐蚀染色等）只需新增一个
 * Effects 函数，无需改动引擎分发逻辑。
 */

/** 反应触发条件：所有给定的字段都满足才触发（未给的字段不参与判断） */
export interface ReactionCondition {
    /** 自身温度 ≥ */
    tempGte?: number;
    /** 自身温度 >（严格，用于边界不抖动，如冰融化 tempGt:0） */
    tempGt?: number;
    /** 自身温度 ≤ */
    tempLte?: number;
    /** 自身温度 <（严格，如蒸汽冷凝 tempLt:100） */
    tempLt?: number;
    /** 4 邻格中至少含其一 */
    hasNeighborOf?: MaterialType[];
    /** 正上方 (x, y+1) 邻格的材料类型之一（用于区分表层/冰下，如水面 vs 冰下）。越界视作空气 */
    topIs?: MaterialType[];
    /** 是否处于高空（网格顶部约 40% 区域）；true=仅高空触发，false=仅低处触发，未给不判断 */
    highAltitude?: boolean;
    /** 限定季节（命中当前季节才触发，Season 为数值枚举，用 number[] 避免循环依赖）；未给不判断 */
    seasonIn?: number[];
    /** 自身生命周期 ≤ */
    lifetimeLte?: number;
}

/** 反应执行上下文：封装本格与邻格操作，effect 不直接依赖 grid 内部 API */
export interface ReactionContext {
    grid: PixelGrid;
    x: number;
    y: number;
    pixel: Pixel;
    def: MaterialDefinition;
    /** 当前季节（数值枚举）：供季节相关反应判定，避免 Reaction 与 MaterialDatabase 形成循环依赖 */
    season: number;
    /** 遍历 4 邻格 */
    neighbors(): { x: number; y: number; pixel: Pixel | null }[];
    /** 本格变为指定材料（等效原 grid.setMaterial + markChanged） */
    setSelf(type: MaterialType): void;
    /** 指定邻格变为指定材料 */
    setNeighbor(nx: number, ny: number, type: MaterialType): void;
    /** 在 (sx, sy) 生成材料并唤醒其参与下一帧模拟 */
    spawn(type: MaterialType, sx: number, sy: number): void;
    /** 以本格为中心爆炸（复用 grid.explodeCircle，会清除自身） */
    explode(radius: number): void;
}

/** 效果回调：返回 true 表示本格已变/已清，立即终止（等效原 stepCell 的 return） */
export type ReactionEffect = (ctx: ReactionContext) => boolean | void;

/** 一条反应 = 触发条件 + 效果 */
export interface Reaction {
    when: ReactionCondition;
    effect: ReactionEffect;
}

/** 可复用效果构造器：集中实现一次，所有材料的数据引用它们 */
export class Effects {
    /** 自身状态转换：满足条件 → 本格变 become（终止型） */
    static transformTo(type: MaterialType): ReactionEffect {
        return (ctx) => { ctx.setSelf(type); return true; };
    }

    /**
     * 延时点燃：本格在触发条件命中（邻格有火/燃烧中的导火索/熔岩）期间，
     * 每步把自身 lifetime 减 1，减到 0 才转为 become（终止型）。
     * lifetime 即"点燃倒计时"，由材料 startLifetime 设定。延迟使点燃不会在本帧内沿索级联，
     * 从而消除"左→右爆燃、右→左正常"的扫描方向不对称。
     */
    static igniteDelay(become: MaterialType): ReactionEffect {
        return (ctx) => {
            ctx.pixel.lifetime -= 1;
            if (ctx.pixel.lifetime <= 0) {
                ctx.setSelf(become);
                return true;
            }
            return false;
        };
    }

    /** 对邻居作用：遍历 4 邻，命中 targetTypes 按 chance 概率变为 become（非终止型） */
    static affectNeighbors(types: MaterialType[], chance: number, become: MaterialType): ReactionEffect {
        return (ctx) => {
            for (const n of ctx.neighbors()) {
                if (n.pixel && types.indexOf(n.pixel.materialType) >= 0 && Math.random() < chance) {
                    ctx.setNeighbor(n.x, n.y, become);
                }
            }
        };
    }

    /** 爆炸：以本格为中心清场并喷碎屑/烟/火（终止型，复用 grid.explodeCircle） */
    static explode(radius: number): ReactionEffect {
        return (ctx) => { ctx.explode(radius); return true; };
    }

    /** 生长：邻格含 need 且有 into 空位时，按 chance 在空位生成 become（非终止型） */
    static grow(need: MaterialType, into: MaterialType[], chance: number, become: MaterialType): ReactionEffect {
        return (ctx) => {
            const neigh = ctx.neighbors();
            if (!neigh.some(n => n.pixel && n.pixel.materialType === need)) return;
            const spots = neigh.filter(n => n.pixel && into.indexOf(n.pixel.materialType) >= 0);
            if (spots.length && Math.random() < chance) {
                const s = spots[(Math.random() * spots.length) | 0];
                ctx.spawn(become, s.x, s.y);
            }
        };
    }

    /** 腐蚀并自耗：遍历 4 邻，命中 targetTypes 按 chance 变为 become；每次成功溶解扣本格 lifetime（costPerHit），
     *  耗尽后本格变 exhaustTo（终止型）。酸等"用多少耗多少"的材料使用，不依赖每帧自动衰减。 */
    static corrode(types: MaterialType[], chance: number, become: MaterialType, costPerHit: number, exhaustTo: MaterialType): ReactionEffect {
        return (ctx) => {
            for (const n of ctx.neighbors()) {
                if (n.pixel && types.indexOf(n.pixel.materialType) >= 0 && Math.random() < chance) {
                    ctx.setNeighbor(n.x, n.y, become);
                    ctx.pixel.lifetime -= costPerHit;
                }
            }
            if (ctx.pixel.lifetime <= 0) {
                ctx.setSelf(exhaustTo);
                return true;
            }
        };
    }

    /** 正下方 (x, y-1) 生成材料：仅当下方为空（空气）时按 chance 落下一格（非终止型）。
     *  云在高空滴雨/雪、将天气元素从云底"掉"出来时使用。 */
    static spawnBelow(type: MaterialType, chance: number): ReactionEffect {
        return (ctx) => {
            // 降水预算：云用尽后不再下（precipBudget<0 表示不限，如非云材料）
            const budget = ctx.pixel.precipBudget;
            if (budget === 0) return;
            if (Math.random() >= chance) return;
            const ny = ctx.y - 1;
            if (ny < 0) return;
            const below = ctx.grid.getCell(ctx.x, ny);
            if (below && below.materialType !== MaterialType.Air) return;
            ctx.spawn(type, ctx.x, ny);
            if (budget > 0) ctx.pixel.precipBudget = budget - 1; // 用掉一份预算
        };
    }

    /**
     * 吸收邻格材料并充能：遍历 4 邻，命中 neighborTypes 按 chance 变为 become，
     * 同时给本格充能（charge 累加 chargeAdd，封顶 maxCharge）。云吸收蒸汽用。
     */
    static absorb(neighborTypes: MaterialType[], become: MaterialType, chargeAdd: number, maxCharge: number, chance: number): ReactionEffect {
        return (ctx) => {
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            for (const [dx, dy] of dirs) {
                const nx = ctx.x + dx;
                const ny = ctx.y + dy;
                const n = ctx.grid.getCell(nx, ny);
                if (n && neighborTypes.indexOf(n.materialType) >= 0 && Math.random() < chance) {
                    ctx.setNeighbor(nx, ny, become);
                    if (ctx.pixel.lifetime < maxCharge) {
                        ctx.pixel.lifetime = Math.min(maxCharge, ctx.pixel.lifetime + chargeAdd);
                    }
                }
            }
        };
    }

    /**
     * 邻格蓄能（不消耗邻格）：邻格含 need 时按 chance 给本格充能（charge 累加 chargeAdd，封顶 maxCharge）。
     * 植物旁有水时缓慢积累开花能量用。
     */
    static chargeFrom(need: MaterialType[], chargeAdd: number, maxCharge: number, chance: number): ReactionEffect {
        return (ctx) => {
            if (Math.random() >= chance) return;
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            let found = false;
            for (const [dx, dy] of dirs) {
                const n = ctx.grid.getCell(ctx.x + dx, ctx.y + dy);
                if (n && need.indexOf(n.materialType) >= 0) { found = true; break; }
            }
            if (!found) return;
            ctx.pixel.lifetime = Math.min(maxCharge, ctx.pixel.lifetime + chargeAdd);
        };
    }

    /**
     * 充能降雨：仅当本格充能 ≥ threshold 且仍有降水预算，按季节/温度从云底 (x, y-1) 滴落雨/雪。
     * 每次扣 1 份预算与 cost 点充能。云需先吸收蒸汽充能才会降雨（不再一生成就下）。
     */
    static rain(rainType: MaterialType, snowType: MaterialType, snowSeasons: number[], threshold: number, cost: number, chance: number): ReactionEffect {
        return (ctx) => {
            const charge = ctx.pixel.lifetime;
            if (charge < threshold) return;
            const budget = ctx.pixel.precipBudget;
            if (budget === 0) return;
            if (Math.random() >= chance) return;
            const winter = snowSeasons.indexOf(ctx.season) >= 0;
            const type = (winter && ctx.pixel.temperature <= 0) ? snowType : rainType;
            const ny = ctx.y - 1;
            if (ny < 0) return;
            const below = ctx.grid.getCell(ctx.x, ny);
            if (below && below.materialType !== MaterialType.Air) return;
            ctx.spawn(type, ctx.x, ny);
            if (budget > 0) ctx.pixel.precipBudget = budget - 1;
            ctx.pixel.lifetime = charge - cost;
        };
    }

    /**
     * 过度充能分裂：充能 ≥ threshold 时按 chance 在相邻空气处长出新 become（扣 cost 充能），避免过度分裂。
     * 云在大量蒸汽旁过度充能后分裂出新小云用。
     */
    static splitOut(become: MaterialType, threshold: number, cost: number, chance: number): ReactionEffect {
        return (ctx) => {
            if (ctx.pixel.lifetime < threshold) return;
            if (Math.random() >= chance) return;
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            const spots: { x: number; y: number }[] = [];
            for (const [dx, dy] of dirs) {
                const nx = ctx.x + dx;
                const ny = ctx.y + dy;
                const n = ctx.grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Air) spots.push({ x: nx, y: ny });
            }
            if (spots.length === 0) return;
            const s = spots[(Math.random() * spots.length) | 0];
            ctx.spawn(become, s.x, s.y);
            ctx.pixel.lifetime = ctx.pixel.lifetime - cost;
        };
    }

    /**
     * 消散：仅当降水预算耗尽（已下完雨）时按 chance 变空气，形成空洞直至整朵云消失。
     */
    static dissipate(chance: number): ReactionEffect {
        return (ctx) => {
            if (ctx.pixel.precipBudget > 0) return;
            if (Math.random() < chance) {
                ctx.setSelf(MaterialType.Air);
                return true;
            }
        };
    }

    /**
     * 开花：充能 ≥ threshold 时按 chance 在相邻空气处长出 become 小苗（blobCount 像素的小团），
     * 并把充能清零以便反复开花。植物用。
     */
    static bloom(become: MaterialType, threshold: number, chance: number, blobCount: number): ReactionEffect {
        return (ctx) => {
            if (ctx.pixel.lifetime < threshold) return;
            if (Math.random() >= chance) return;
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            const spots: { x: number; y: number }[] = [];
            for (const [dx, dy] of dirs) {
                const nx = ctx.x + dx;
                const ny = ctx.y + dy;
                const n = ctx.grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Air) spots.push({ x: nx, y: ny });
            }
            if (spots.length === 0) return;
            const s = spots[(Math.random() * spots.length) | 0];
            let placed = 0;
            ctx.spawn(become, s.x, s.y);
            placed++;
            const ring = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]];
            for (const [dx, dy] of ring) {
                if (placed >= blobCount) break;
                const nx = s.x + dx;
                const ny = s.y + dy;
                const n = ctx.grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Air) {
                    ctx.spawn(become, nx, ny);
                    placed++;
                }
            }
            ctx.pixel.lifetime = 0;
        };
    }

    /**
     * 释放储存物：仅当本格已蓄能(lifetime>0)时，按 chance 在相邻空气处生成 storedType(如水)，
     * 并扣减 lifetime(cost)。用于海绵受热"挤"出水。lifetime 降至 0 后停止释放(干海绵)。
     */
    static release(storedType: MaterialType, chance: number, cost: number): ReactionEffect {
        return (ctx) => {
            if (ctx.pixel.lifetime <= 0) return;
            if (Math.random() >= chance) return;
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            const spots: { x: number; y: number }[] = [];
            for (const [dx, dy] of dirs) {
                const nx = ctx.x + dx;
                const ny = ctx.y + dy;
                const c = ctx.grid.getCell(nx, ny);
                if (c && c.materialType === MaterialType.Air) spots.push({ x: nx, y: ny });
            }
            if (spots.length === 0) return;
            const s = spots[(Math.random() * spots.length) | 0];
            ctx.spawn(storedType, s.x, s.y);
            ctx.pixel.lifetime = Math.max(0, ctx.pixel.lifetime - cost);
        };
    }
}
