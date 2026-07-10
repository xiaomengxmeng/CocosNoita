  import { Color } from "cc";
import { MaterialDatabase, Season } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";
import { Pixel } from "./Pixel";
import { PixelGrid } from "./PixelGrid";
import { MovementSystem } from "./MovementSystem";

// ===================== 调参常量 =====================
const CONDENSE_THRESHOLD = 3;   // 高空蒸汽邻域密度达到即凝结成云
const CONDENSE_R = 4;            // 归入最近未满云团的搜索半径
const COLD_THRESHOLD = 18;       // 高空成云的温度上限（环境温 ≤ 此值才算冷区）
const CHARGE_CAP = 140;          // 云充能上限（仅作硬上限，降雨不再依赖 charge）
const BUDGET_CAP = 180;          // 云存水(precipBudget)硬上限，守恒
const CLOUD_MIN_GAP = 7;         // 新云核与现存云团的最小间距 → 分散成多朵、不粘连
const CLOUD_TARGET_BUDGET = 140; // 单朵大云目标存水量，达到即饱和封顶，定形为大云
const RAIN_START_BUDGET = 90;    // 攒够这么多份存水才开始降雨（不是一有水就下）
const RAIN_RESERVE = 60;         // 降雨降到这保留量即停，带底水的云继续飘、不消散
const RAIN_PROB = 0.12;          // 满足降雨条件时每帧滴落概率（细雨感）
const WISP_MAX_AGE = 240;        // 始终攒不够的小水雾最大存活帧，超时淡出，避免永久卡住
const CLOUD_MAX_AGE = 3600;      // 已成形云寿命(帧≈60s)：飘太久缓慢消散腾位，避免越堆越多
const CLOUD_PUFF_R = 2;          // 蒸汽凝结成云时局部盖章半径 → 实心圆团而非羽流薄壳
const PLANT_CAP = 80;            // 植物单株能量帽（防铺满）
const MAX_PLANT_SIZE = 160;      // 植物单株像素数硬上限（防铺满）
const COST_PER_STEM = 3;         // 每抽一根枝耗能量
const DRINK_PROB = 0.25;         // 植物邻水时每帧喝掉一格的概率
const GROW_PROB = 0.5;           // 有能量且找到端点时每帧抽一根的概率
const DIFF_THRESHOLD = 0.8;      // 接近能量帽即分化叶/花

const DIRS4: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0]];
const DIRS8: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];
// 抽枝方向索引（对应 DIRS8）：UP=上, UR=右上, UL=左上
const DIR_UP = 0, DIR_UR = 4, DIR_UL = 5;

/**
 * 实体系统（单例）：把同一团云 / 同一株植物视为一个对象，共享一份状态统一驱动。
 *  - 云：由高空冷区的蒸汽逐格 accretion 长成（不再是模板盖章），整团缓慢漂移、整团降雨、下完淡出；
 *  - 植物：玩家落种子起，逐格向上抽枝（带方向记忆防回卷），端点分化叶/花，邻水喝水蓄能，单株能量帽防铺满。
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

    /** 每帧调用：驱动所有实体（先蒸汽凝结成形，再行为 + 整团位移） */
    public step(grid: PixelGrid): void {
        // 蒸汽在高空冷区自然凝结成云（accretion 成形），本帧新成团会立即参与后续行为
        this.condenseClouds(grid);

        const ids = Array.from(this.entities.keys());
        for (const id of ids) {
            const e = this.entities.get(id);
            if (!e) continue;

            // 局部扫描成员，自愈被外部擦除/燃烧的像素（过滤同组且同类型）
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

            e.age++;

            // 云边缘修整：填洞 + 去刺，让云保持实心圆润
            if (e.type === MaterialType.Cloud && !e.dissipating) {
                this.smoothCloud(grid, e, members);
            }

            if (e.type === MaterialType.Cloud) {
                this.behaveCloud(grid, e, members);
            } else if (e.type === MaterialType.Plant) {
                this.behavePlant(grid, e, members);
            }

            // 整团位移：云上升飘动；植物静止
            if (e.type === MaterialType.Cloud && !e.dissipating) {
                this.driftCloud(grid, e);
            }
        }
    }

    // ===================== 云：accretion 成形 =====================
    /** 扫描高空冷区蒸汽，密度够则凝结成云像素并归入最近云团（把水存在云里） */
    private condenseClouds(grid: PixelGrid): void {
        const top = Math.floor(grid.height * 0.6); // 顶部 40% 视为高空（与 Reaction.highAltitude 一致）
        for (let y = top; y < grid.height; y++) {
            if (MaterialDatabase.ambientAt(y, grid.height) > COLD_THRESHOLD) continue; // 仅冷区凝结
            for (let x = 0; x < grid.width; x++) {
                const p = grid.getCell(x, y);
                if (!p || p.materialType !== MaterialType.Steam) continue;
                // 统计 8 邻蒸汽/云密度，并定位最近"未满"云团（只有仍可吸收蒸汽的团才作为并入目标）
                let density = 0;
                let nearestGroup = 0;
                let nearestDist = Infinity;
                for (const [dx, dy] of DIRS8) {
                    const nx = x + dx, ny = y + dy;
                    if (!grid.inBounds(nx, ny)) continue;
                    const n = grid.getCell(nx, ny);
                    if (!n) continue;
                    if (n.materialType === MaterialType.Steam || n.materialType === MaterialType.Cloud) density++;
                    if (n.materialType === MaterialType.Cloud && n.groupId > 0) {
                        const cand = this.entities.get(n.groupId);
                        // 仅未满(仍可吸收蒸汽)且未消散的团才纳入并入候选
                        if (cand && cand.type === MaterialType.Cloud && !cand.dissipating
                            && cand.precipBudget < CLOUD_TARGET_BUDGET) {
                            const dist = Math.abs(nx - x) + Math.abs(ny - y);
                            if (dist < nearestDist) { nearestDist = dist; nearestGroup = n.groupId; }
                        }
                    }
                }
                if (density < CONDENSE_THRESHOLD) continue;

                // 决定归属：并入最近未满团 → 否则在远离所有云团处开新核 → 否则留蒸汽等风吹散
                let groupId = 0;
                let entity: EntityState | undefined;
                if (nearestGroup > 0 && nearestDist <= CONDENSE_R) {
                    entity = this.entities.get(nearestGroup);
                    groupId = nearestGroup;
                } else if (this.farFromAllClouds(x, y, CLOUD_MIN_GAP)) {
                    // 与所有现存云团都拉开距离 → 落成新云核，保证分散成多朵
                    groupId = this.nextId++;
                    entity = this.createCloudState(groupId, x, y);
                    this.entities.set(groupId, entity);
                } else {
                    continue; // 离团太近又并入不了：留蒸汽，等风把它吹到别处再成核
                }
                // 容量限制：饱和封顶(定形)或电荷/存水硬上限 → 留蒸汽自行循环（守恒）
                if (entity.charge >= CHARGE_CAP
                    || entity.precipBudget >= CLOUD_TARGET_BUDGET
                    || entity.precipBudget >= BUDGET_CAP) continue;

                // 凝结：蒸汽 → 云，把这份水存在云里（charge+1, precipBudget+1）
                grid.setMaterial(x, y, MaterialType.Cloud);
                const cp = grid.getCell(x, y)!;
                cp.groupId = groupId;
                cp.precipBudget = -1;
                entity.charge++;
                entity.precipBudget++;

                // 盖章成团：以该蒸汽像素为中心盖一个 CLOUD_PUFF_R 半径的圆盘，
                // 把周围空气/蒸汽也转成同组云，使云团长得实心圆润而非沿羽流薄壳
                this.puffCloud(x, y, grid, entity, groupId);
            }
        }
    }

    /** 云团状态（precipBudget 初始 0，由蒸汽 accretion 积累） */
    private createCloudState(id: number, x: number, y: number): EntityState {
        return {
            id, type: MaterialType.Cloud,
            charge: 0, precipBudget: 0,
            anchorX: x, anchorY: y, radius: CONDENSE_R,
            memberCount: 0, dissipating: false, fade: 255,
            cap: 0, bloomStage: 0, age: 0,
        };
    }

    /** 该格是否与所有现存云团都相距 > gap（用锚点曼哈顿距离），保证新云核分散成多朵 */
    private farFromAllClouds(x: number, y: number, gap: number): boolean {
        for (const e of this.entities.values()) {
            if (e.type !== MaterialType.Cloud) continue;
            if (Math.abs(e.anchorX - x) + Math.abs(e.anchorY - y) <= gap) return false;
        }
        return true;
    }

    /** 以蒸汽凝结点为中心盖一个 CLOUD_PUFF_R 圆盘，把周围空气/蒸汽转为同组云，让云长得实心圆润 */
    private puffCloud(cx: number, cy: number, grid: PixelGrid, entity: EntityState, groupId: number): void {
        const r = CLOUD_PUFF_R;
        const rSq = r * r;
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx === 0 && dy === 0) continue; // seed already converted
                if (dx * dx + dy * dy > rSq) continue;
                if (entity.charge >= CHARGE_CAP
                    || entity.precipBudget >= CLOUD_TARGET_BUDGET
                    || entity.precipBudget >= BUDGET_CAP) return;
                const nx = cx + dx, ny = cy + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const cell = grid.getCell(nx, ny);
                if (!cell || (cell.materialType !== MaterialType.Steam && cell.materialType !== MaterialType.Air)) continue;
                grid.setMaterial(nx, ny, MaterialType.Cloud);
                const np = grid.getCell(nx, ny)!;
                np.groupId = groupId;
                np.precipBudget = -1;
                entity.charge++;
                entity.precipBudget++;
            }
        }
    }

    /** 云边缘修整：填洞 + 去刺，让云始终保持实心圆润的棉花团轮廓 */
    private smoothCloud(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        if (members.length === 0) return;

        // 构建快速成员查找 Set（key = y * width + x）
        const gridW = grid.width;
        const set = new Set<number>();
        for (const m of members) set.add(m.y * gridW + m.x);

        // 1) 填洞：被同组云至少 3 个四邻包围的空气格 → Cloud
        for (const m of members) {
            for (const [dx, dy] of DIRS4) {
                const nx = m.x + dx, ny = m.y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const key = ny * gridW + nx;
                if (set.has(key)) continue;
                const n = grid.getCell(nx, ny);
                if (!n || n.materialType !== MaterialType.Air) continue;

                let surround = 0;
                for (const [ddx, ddy] of DIRS4) {
                    const ax = nx + ddx, ay = ny + ddy;
                    if (set.has(ay * gridW + ax)) surround++;
                }
                if (surround >= 3) {
                    grid.setMaterial(nx, ny, MaterialType.Cloud);
                    const np = grid.getCell(nx, ny)!;
                    np.groupId = e.id;
                    np.precipBudget = -1;
                    e.charge++;
                    e.precipBudget++;
                    set.add(key); // 加入 set 供后续检查
                }
            }
        }

        // 2) 去刺：同组云像素中 8 邻内同组邻居 < 2 的孤立像素 → 蒸汽（扣存水，守恒）
        const spikes: { x: number; y: number }[] = [];
        for (const m of members) {
            if (m.pixel.materialType !== MaterialType.Cloud) continue;
            let count = 0;
            for (const [dx, dy] of DIRS8) {
                const nx = m.x + dx, ny = m.y + dy;
                if (set.has(ny * gridW + nx)) count++;
            }
            if (count < 2) spikes.push({ x: m.x, y: m.y });
        }
        for (const s of spikes) {
            grid.setMaterial(s.x, s.y, MaterialType.Steam);
            e.charge = Math.max(0, e.charge - 1);
            e.precipBudget = Math.max(0, e.precipBudget - 1);
        }
    }

    // ===================== 云行为 =====================
    private behaveCloud(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        // 正在消散：整体同步淡出（全程无洞），淡出结束后整朵一次性清除
        if (e.dissipating) {
            this.fadeOutCloud(grid, e, members);
            return;
        }

        // 1) 降雨/雪：攒够 RAIN_START_BUDGET 才下；降到 RAIN_RESERVE 即停（带底水的云保留下来继续飘）
        if (e.precipBudget >= RAIN_START_BUDGET && e.precipBudget > RAIN_RESERVE) {
            if (Math.random() < RAIN_PROB) {
                let bottom = members[0];
                for (const m of members) if (m.y < bottom.y) bottom = m; // y 小=低处（雨从底部落下）
                const tx = bottom.x, ty = bottom.y - 1;
                if (grid.inBounds(tx, ty) && grid.isAir(tx, ty)) {
                    const drop = MaterialDatabase.currentSeasonValue === Season.Winter
                        ? MaterialType.Snow : MaterialType.Rain;
                    grid.setMaterial(tx, ty, drop);
                    e.precipBudget -= 1; // 与凝结 1:1 守恒（仅扣存水，charge 仅作硬上限）
                }
            }
        }

        // 2) 消散：仅 彻底耗尽 / 攒不够的小水雾超时 / 飘太久寿命到 才淡出；
        //    带底水的成形云(仍 ≥ RAIN_START_BUDGET 或介于 RAIN_RESERVE 之间)不下也不散，继续飘
        const isWisp = e.precipBudget < RAIN_START_BUDGET;
        if (e.precipBudget <= 0 || (isWisp && e.age > WISP_MAX_AGE) || e.age > CLOUD_MAX_AGE) {
            e.dissipating = true;
        }
    }

    /** 整朵云同步淡出：约 0.5 秒内所有像素 alpha 由 255 降到 0，全程无洞；淡出结束后整朵清除 */
    private fadeOutCloud(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        const FADE_STEP = 255 / 30; // ~30 帧 ≈ 0.5s（按 60fps 估算）
        e.fade -= FADE_STEP;
        if (e.fade <= 0) {
            // 淡出完成：整朵一次性清除
            for (const m of members) grid.setMaterial(m.x, m.y, MaterialType.Air);
            return;
        }
        const a = Math.max(0, Math.round(e.fade));
        for (const m of members) m.pixel.color.a = a;
    }

    // ===================== 植物：生长自动机 =====================
    private behavePlant(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        // 1) 喝水蓄能：邻水把水「喝掉」(Water→Air，消耗水)，茎像素 charge+1（封顶 cap）
        for (const m of members) {
            if (m.pixel.plantPart !== 0) continue; // 叶/花不再吸水抽枝
            for (const [dx, dy] of DIRS4) {
                const nx = m.x + dx, ny = m.y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (n && n.materialType === MaterialType.Water) {
                    if (Math.random() < DRINK_PROB && e.charge < e.cap) {
                        grid.setMaterial(nx, ny, MaterialType.Air); // 喝掉水（消耗）
                        e.charge++;
                    }
                }
            }
        }

        // 2) 抽枝：有能量且未达规模上限，找端点茎像素向上/侧抽新茎（growthDir 防回卷、续趋势）
        if (e.charge > 0 && members.length < MAX_PLANT_SIZE) {
            const tips = this.collectTips(grid, members);
            if (tips.length > 0 && Math.random() < GROW_PROB) {
                const tip = tips[Math.floor(Math.random() * tips.length)];
                const idx = this.pickGrowDir(tip);
                const dir = DIRS8[idx];
                const tx = tip.x + dir[0], ty = tip.y + dir[1];
                if (grid.inBounds(tx, ty) && grid.isAir(tx, ty)) {
                    grid.setMaterial(tx, ty, MaterialType.Plant);
                    const np = grid.getCell(tx, ty)!;
                    np.groupId = e.id;
                    np.plantPart = 0;
                    np.growthDir = idx + 1;
                    e.charge -= COST_PER_STEM;
                }
            }
        }

        // 3) 分化：接近能量帽或规模够，端点分化叶/花（达规模上限则强制全面开花后停长）
        if ((e.charge >= e.cap * DIFF_THRESHOLD || members.length >= MAX_PLANT_SIZE)) {
            this.differentiate(grid, e, members);
        }
    }

    /** 端点茎像素：上方是空气、仍可往上长的茎，作为抽枝起点 */
    private collectTips(grid: PixelGrid, members: { x: number; y: number; pixel: Pixel }[]): { x: number; y: number; pixel: Pixel }[] {
        const tips: { x: number; y: number; pixel: Pixel }[] = [];
        for (const m of members) {
            if (m.pixel.plantPart !== 0) continue;
            if (grid.isAir(m.x, m.y + 1)) tips.push(m);
        }
        return tips;
    }

    /** 选生长方向：有历史方向则高概率延续（防回卷），否则主向上、偶尔侧枝分叉 */
    private pickGrowDir(tip: { pixel: Pixel }): number {
        if (tip.pixel.growthDir > 0) {
            const prev = tip.pixel.growthDir - 1;
            if (Math.random() < 0.8) return prev;
            return Math.random() < 0.5 ? DIR_UL : DIR_UR;
        }
        if (Math.random() < 0.7) return DIR_UP;
        return Math.random() < 0.5 ? DIR_UL : DIR_UR;
    }

    /** 端点分化：部分变叶（亮绿），部分变花（季节彩）；全面开花后停长 */
    private differentiate(grid: PixelGrid, e: EntityState, members: { x: number; y: number; pixel: Pixel }[]): void {
        let changed = false;
        for (const m of members) {
            if (m.pixel.plantPart !== 0) continue;
            if (!grid.isAir(m.x, m.y + 1)) continue; // 仅端点（上方空气）分化，保主干
            if (Math.random() < 0.5) {
                if (Math.random() < 0.7) {
                    m.pixel.plantPart = 1; // 叶
                    m.pixel.color = new Color(90, 200, 80, 255);
                } else {
                    m.pixel.plantPart = 2; // 花
                    m.pixel.color = this.flowerColor();
                }
                changed = true;
            }
        }
        if (changed) e.bloomStage = Math.min(2, e.bloomStage + 1);
        if (members.length >= MAX_PLANT_SIZE) e.bloomStage = 2; // 达规模上限：停长（仅开花点缀）
    }

    /** 花色按季节取色 */
    private flowerColor(): Color {
        switch (MaterialDatabase.currentSeasonValue) {
            case Season.Spring: return new Color(255, 150, 200, 255); // 春·粉
            case Season.Summer: return new Color(255, 220, 80, 255);  // 夏·黄
            case Season.Autumn: return new Color(230, 140, 60, 255);  // 秋·橙
            default: return new Color(210, 230, 255, 255);            // 冬·淡蓝
        }
    }

    // ===================== 入口：落种子（替代模板盖章） =====================
    /** 种下一株植物：落 1~3 个茎像素（基 + 向上），分配 groupId，建生长状态 */
    public plantSeed(grid: PixelGrid, x: number, y: number): void {
        const id = this.nextId++;
        const seeds: [number, number][] = [[x, y]];
        if (grid.inBounds(x, y + 1) && grid.isAir(x, y + 1)) seeds.push([x, y + 1]);
        if (grid.inBounds(x + 1, y) && grid.isAir(x + 1, y) && seeds.length < 3) seeds.push([x + 1, y]);
        let placed = 0;
        for (const [sx, sy] of seeds) {
            if (!grid.inBounds(sx, sy) || !grid.isAir(sx, sy)) continue;
            grid.setMaterial(sx, sy, MaterialType.Plant);
            const p = grid.getCell(sx, sy)!;
            p.groupId = id;
            p.plantPart = 0;
            p.growthDir = 0;
            placed++;
        }
        if (placed === 0) { this.nextId--; return; } // 没落下任何像素：回收 id
        const e: EntityState = {
            id, type: MaterialType.Plant,
            charge: 0, precipBudget: -1,
            anchorX: x, anchorY: y, radius: 3,
            memberCount: placed, dissipating: false, fade: 255,
            cap: PLANT_CAP, bloomStage: 0, age: 0,
        };
        this.entities.set(id, e);
    }

    /** 落一个云种子（高空）：后续靠 condenseClouds 吸收蒸汽长胖；给予少量存水可立即下雨 */
    public spawnCloudSeed(grid: PixelGrid, x: number, y: number): void {
        const id = this.nextId++;
        if (!grid.inBounds(x, y) || !grid.isAir(x, y)) { this.nextId--; return; }
        grid.setMaterial(x, y, MaterialType.Cloud);
        const p = grid.getCell(x, y)!;
        p.groupId = id;
        p.precipBudget = -1;
        const e = this.createCloudState(id, x, y);
        e.precipBudget = 8;
        e.charge = 8;
        this.entities.set(id, e);
    }

    // ===================== 公共查询 =====================
    /** 局部扫描：收集本实体成员（同组且同类型）。半径自适应扩展，确保覆盖生长中变大的实体 */
    private collectMembers(grid: PixelGrid, e: EntityState): { x: number; y: number; pixel: Pixel }[] {
        let out: { x: number; y: number; pixel: Pixel }[] = [];
        for (let attempt = 0; attempt < 5; attempt++) {
            const r = Math.ceil(e.radius);
            out = [];
            let hitEdge = false;
            for (let y = e.anchorY - r; y <= e.anchorY + r; y++) {
                for (let x = e.anchorX - r; x <= e.anchorX + r; x++) {
                    if (!grid.inBounds(x, y)) continue;
                    const p = grid.getCell(x, y);
                    if (p && p.groupId === e.id && p.materialType === e.type) {
                        out.push({ x, y, pixel: p });
                        if (Math.abs(x - e.anchorX) >= r || Math.abs(y - e.anchorY) >= r) hitEdge = true;
                    }
                }
            }
            if (!hitEdge || out.length === 0) return out;
            e.radius = Math.max(e.radius, r + 3); // 触边则扩大半径，下一轮重扫
        }
        return out;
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

/** 一个整体实体的状态：云团/植物共享一份充能与预算，每帧只做一次决策 */
interface EntityState {
    id: number;
    type: MaterialType;
    /** 充能值（云=吸收蒸汽积累；植物=喝水蓄能） */
    charge: number;
    /** 降水预算：云剩余可降水份数；-1 表示不限（植物用） */
    precipBudget: number;
    /** 锚点（质心），用于局部扫描与整团位移 */
    anchorX: number;
    anchorY: number;
    /** 局部扫描半径（覆盖整团） */
    radius: number;
    /** 当前成员数（每帧重算，自愈被擦除/燃烧的像素） */
    memberCount: number;
    /** 是否正在消散淡出 */
    dissipating: boolean;
    /** 当前淡出 alpha（255=不透明，消散时递减到 0） */
    fade: number;
    /** 植物能量帽：单株蓄能达到此值即停止抽枝、进入分化（防铺满） */
    cap: number;
    /** 开花阶段：0=生长中 1=部分分化 2=全面开花/休眠（停长） */
    bloomStage: number;
    /** 实体存活帧数（用于小水雾超时消散等） */
    age: number;
}
