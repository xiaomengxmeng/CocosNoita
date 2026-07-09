import { MaterialDatabase, Season } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";
import { Pixel } from "./Pixel";
import { PixelGrid } from "./PixelGrid";
import { MaterialTemplate } from "./MaterialTemplate";
import { MovementSystem } from "./MovementSystem";

/** 一个整体实体的状态：云团/植物共享一份充能与预算，每帧只做一次决策 */
interface EntityState {
    id: number;
    type: MaterialType;
    /** 充能值（云=吸收蒸汽积累；植物=旁水蓄能） */
    charge: number;
    /** 降水预算：云剩余可降水份数；-1 表示不限（植物用） */
    precipBudget: number;
    /** 锚点（质心），用于局部扫描与整团位移 */
    anchorX: number;
    anchorY: number;
    /** 局部扫描半径（由模板尺寸决定，覆盖整团） */
    radius: number;
    /** 当前成员数（每帧重算，自愈被擦除/燃烧的像素） */
    memberCount: number;
}

const DIRS4: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0]];
const DIRS8: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/**
 * 实体系统（单例）：把同一团云 / 同一株植物视为一个对象。
 *  - 共享一份状态（充能、降水预算），每帧只做一次降雨/开花/分裂/消散决策；
 *  - 云作为刚性整体一起上升飘动，始终不散开，保持云团形状；
 *  - 植物天然静止，旁有水蓄能后长出新的整团小苗。
 */
export class EntitySystem {
    private static _instance: EntitySystem | null = null;
    public static get instance(): EntitySystem {
        if (!EntitySystem._instance) EntitySystem._instance = new EntitySystem();
        return EntitySystem._instance;
    }

    private entities: Map<number, EntityState> = new Map();
    private nextId = 1;

    /** 清空所有实体（新建关卡/重置时调用） */
    public reset(): void {
        this.entities.clear();
        this.nextId = 1;
    }

    /** 生成一个整体对象（云/植物）。small=分裂/开花产生的小号版本 */
    public spawnBlob(grid: PixelGrid, type: MaterialType, cx: number, cy: number, small = false): EntityState | null {
        const template = MaterialTemplate.get(type, small);
        if (!template) return null;
        const id = this.nextId++;
        const placed = grid.paintTemplate(cx, cy, type, template, id);
        if (placed <= 0) {
            this.nextId--; // 没落下任何像素：回收 id
            return null;
        }
        const def = MaterialDatabase.get(type);
        const radius = Math.max(template.length, template[0].length) / 2 + 3;
        const entity: EntityState = {
            id,
            type,
            charge: 0,
            precipBudget: def.startPrecip,
            anchorX: cx,
            anchorY: cy,
            radius,
            memberCount: placed,
        };
        this.entities.set(id, entity);
        return entity;
    }

    /** 每帧调用：驱动所有实体（行为 + 整团位移） */
    public step(grid: PixelGrid): void {
        const ids = Array.from(this.entities.keys());
        for (const id of ids) {
            const e = this.entities.get(id);
            if (!e) continue;

            // 局部扫描成员，自愈被外部擦除/燃烧的像素（过滤同组且同类型，避免点燃后的火像素串入）
            const members = this.collectMembers(grid, e);
            e.memberCount = members.length;
            if (members.length === 0) {
                this.entities.delete(id);
                continue;
            }

            // 重算锚点为质心，使消散/漂移后仍居中
            let sx = 0, sy = 0;
            for (const m of members) { sx += m.x; sy += m.y; }
            e.anchorX = Math.round(sx / members.length);
            e.anchorY = Math.round(sy / members.length);

            if (e.type === MaterialType.Cloud) {
                this.behaveCloud(grid, e, members);
            } else if (e.type === MaterialType.Plant) {
                this.behavePlant(grid, e, members);
            }

            // 整团位移：云上升飘动；植物静止
            if (e.type === MaterialType.Cloud) {
                this.driftCloud(grid, e);
            }
        }
    }

    /** 局部扫描：收集本实体成员（同组且同类型） */
    private collectMembers(grid: PixelGrid, e: EntityState): { x: number; y: number; pixel: Pixel }[] {
        const out: { x: number; y: number; pixel: Pixel }[] = [];
        const r = Math.ceil(e.radius);
        for (let y = e.anchorY - r; y <= e.anchorY + r; y++) {
            for (let x = e.anchorX - r; x <= e.anchorX + r; x++) {
                if (!grid.inBounds(x, y)) continue;
                const p = grid.getCell(x, y);
                if (p && p.groupId === e.id && p.materialType === e.type) {
                    out.push({ x, y, pixel: p });
                }
            }
        }
        return out;
    }

    /** 在成员邻格找一个空气格（用于分裂/开花落子） */
    private findAdjacentAir(grid: PixelGrid, members: { x: number; y: number }[]): { x: number; y: number } | null {
        const cands: { x: number; y: number }[] = [];
        for (const m of members) {
            for (const [dx, dy] of DIRS8) {
                const nx = m.x + dx, ny = m.y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Air) cands.push({ x: nx, y: ny });
            }
        }
        if (cands.length === 0) return null;
        return cands[Math.floor(Math.random() * cands.length)];
    }

    // ===================== 云行为 =====================
    private behaveCloud(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        // 1) 吸收蒸汽充能（蒸汽→空气，整团充能 +1，上限 30）
        let adjacentSteam = false;
        for (const m of members) {
            for (const [dx, dy] of DIRS4) {
                const nx = m.x + dx, ny = m.y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Steam) {
                    adjacentSteam = true;
                    if (Math.random() < 0.5 && e.charge < 30) {
                        grid.setMaterial(nx, ny, MaterialType.Air);
                        e.charge++;
                    }
                }
            }
        }

        // 2) 降雨/雪：仅当充能≥5 且仍有预算，才从云底滴雨/雪；每次扣预算与 3 点充能
        if (e.charge >= 5 && e.precipBudget > 0) {
            if (Math.random() < 0.2) {
                let bottom = members[0];
                for (const m of members) if (m.y < bottom.y) bottom = m; // y 小=低处（雨从底部落下）
                const tx = bottom.x, ty = bottom.y - 1;
                if (grid.inBounds(tx, ty) && grid.isAir(tx, ty)) {
                    const drop = MaterialDatabase.currentSeasonValue === Season.Winter
                        ? MaterialType.Snow : MaterialType.Rain;
                    grid.setMaterial(tx, ty, drop);
                    e.charge -= 3;
                    e.precipBudget -= 1;
                }
            }
        }

        // 3) 消散：下完雨(预算=0)后，每帧随机蚀去一个成员，形成空洞直至整朵消失
        if (e.precipBudget <= 0) {
            if (Math.random() < 0.08) {
                const m = members[Math.floor(Math.random() * members.length)];
                grid.setMaterial(m.x, m.y, MaterialType.Air);
            }
        }

        // 4) 分裂：过度充能(≥24)且旁有蒸汽，概率在相邻空气处长出新整团小云，扣 6 充能
        if (e.charge >= 24 && adjacentSteam && Math.random() < 0.03) {
            const spot = this.findAdjacentAir(grid, members);
            if (spot) {
                const child = this.spawnBlob(grid, MaterialType.Cloud, spot.x, spot.y, true);
                if (child) e.charge -= 6;
            }
        }
    }

    // ===================== 植物行为 =====================
    private behavePlant(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        // 蓄能：旁有水时缓慢积累（充能 +1，上限 10），不消耗水
        for (const m of members) {
            for (const [dx, dy] of DIRS4) {
                const nx = m.x + dx, ny = m.y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Water) {
                    if (Math.random() < 0.25 && e.charge < 10) e.charge++;
                }
            }
        }
        // 开花：蓄能达到 10 后，在相邻空气处长出新整团小苗，清理蓄能，可反复开花
        if (e.charge >= 10 && Math.random() < 0.5) {
            const spot = this.findAdjacentAir(grid, members);
            if (spot) {
                const child = this.spawnBlob(grid, MaterialType.Plant, spot.x, spot.y, true);
                if (child) e.charge = 0;
            }
        }
    }

    // ===================== 整团位移 =====================
    /** 云飘动：缓慢上升，阵风期概率带水平漂移；整体同移一格，保持云形 */
    private driftCloud(grid: PixelGrid, e: EntityState): void {
        let dx = 0, dy = 0;
        if (Math.random() < 0.12) dy = 1; // 缓慢上升
        const g = MovementSystem.getGust();
        if (g > 0.15 && Math.random() < 0.4) {
            dx = Math.random() < 0.5 ? -1 : 1;
        } else if (Math.random() < 0.08) {
            dx = Math.random() < 0.5 ? -1 : 1;
        }
        if (dx === 0 && dy === 0) return;
        this.moveGroup(grid, e, dx, dy);
    }

    /** 整团刚性位移：全员按 (dx,dy) 同时移动（先快照，再清空旧格，最后写入新格） */
    private moveGroup(grid: PixelGrid, e: EntityState, dx: number, dy: number): void {
        const members = this.collectMembers(grid, e);
        if (members.length === 0) return;

        // 校验目标：须为空气或同组队友（会腾出），否则整团不移动
        for (const m of members) {
            const tx = m.x + dx, ty = m.y + dy;
            if (!grid.inBounds(tx, ty)) return;
            const t = grid.getCell(tx, ty);
            if (!t) return;
            if (t.materialType === MaterialType.Air) continue;
            if (t.groupId === e.id && t.materialType === e.type) continue;
            return; // 被其它材料挡住
        }

        // 快照成员像素对象
        const cells = members.map(m => ({ x: m.x, y: m.y, pixel: m.pixel }));
        // 清空旧位（先全部清空，避免写入时互相覆盖）
        for (const o of cells) grid.setMaterial(o.x, o.y, MaterialType.Air);
        // 写入新位（保留 groupId 与材料，整团同移）
        for (const o of cells) {
            const tx = o.x + dx, ty = o.y + dy;
            grid.setCell(tx, ty, o.pixel);
            o.pixel.groupId = e.id;
            o.pixel.updatedThisFrame = true;
            grid.markChangedAt(tx, ty);
        }
        e.anchorX += dx;
        e.anchorY += dy;
    }
}
