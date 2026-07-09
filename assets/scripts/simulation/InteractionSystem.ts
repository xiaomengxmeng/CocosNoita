import { Color } from "cc";
import { MaterialDatabase, MaterialDefinition } from "./MaterialDatabase";
import { ReactionCondition, ReactionContext } from "./Reaction";
import { MaterialType } from "./MaterialType";
import { Pixel } from "./Pixel";
import { PixelGrid } from "./PixelGrid";
import { PixelSimulationMode } from "./PixelSimulationMode";

/**
 * 相互作用系统
 * 处理寿命衰减、热量传播、点燃与温度回落
 */
export class InteractionSystem {
    private rand(): number {
        return Math.random();
    }

    /** 邻域传导系数（满足 4·D + G < 1 保证显式差分稳定） */
    private static readonly THERMAL_DIFFUSION = 0.06;
    /** 全局牛顿冷却系数：所有材料向环境温度回落 */
    private static readonly AMBIENT_RELAX = 0.04;
    /** 热源向相邻非空气材料的直接传热比例（优化模式下的蔓延兜底） */
    private static readonly DIRECT_TRANSFER = 0.10;

    public step(grid: PixelGrid, mode: PixelSimulationMode, maxPixelsPerStep: number): void {
        if (mode === PixelSimulationMode.ActivePixels) {
            this.stepActivePixels(grid, maxPixelsPerStep);
        } else if (mode === PixelSimulationMode.ChunkBased) {
            this.stepActiveChunks(grid, maxPixelsPerStep);
        } else {
            this.stepFullScan(grid, maxPixelsPerStep);
        }
    }

    private stepFullScan(grid: PixelGrid, maxPixelsPerStep: number): void {
        for (let y = 0; y < grid.height; y++) {
            for (let x = 0; x < grid.width; x++) {
                if (grid.tryConsumePixelBudget(maxPixelsPerStep) === false) return;
                this.stepCell(grid, x, y);
            }
        }
    }

    private stepActivePixels(grid: PixelGrid, maxPixelsPerStep: number): void {
        const count = grid.getActivePixelCount();
        for (let i = 0; i < count; i++) {
            if (grid.tryConsumePixelBudget(maxPixelsPerStep) === false) return;
            const cell = grid.getActiveCell(i);
            this.stepCell(grid, cell.x, cell.y);
        }
    }

    private stepActiveChunks(grid: PixelGrid, maxPixelsPerStep: number): void {
        const count = grid.getActiveChunkCount();
        for (let i = 0; i < count; i++) {
            const chunk = grid.getActiveChunk(i);
            const minX = chunk.x * grid.chunkSize;
            const maxX = Math.min(minX + grid.chunkSize, grid.width);
            const minY = chunk.y * grid.chunkSize;
            const maxY = Math.min(minY + grid.chunkSize, grid.height);
            for (let y = minY; y < maxY; y++) {
                for (let x = minX; x < maxX; x++) {
                    if (grid.tryConsumePixelBudget(maxPixelsPerStep) === false) return;
                    this.stepCell(grid, x, y);
                }
            }
        }
    }

    /**
     * 处理单个像素的相互作用
     */
    private stepCell(grid: PixelGrid, x: number, y: number): void {
        const pixel = grid.getCell(x, y);
        if (!pixel) return;

        const def = MaterialDatabase.get(pixel.materialType);

        // 1) 寿命衰减：烟、火、碎片等会随时间消失
        if (def.consumesLifetime) {
            pixel.lifetime -= def.lifetimeDecay;
            if (pixel.lifetime <= 0) {
                this.burnOut(grid, x, y, def);
                return;
            }
        }

        // 2) 统一热传导：所有材料按与邻格、环境的温差交换热量（高→低，符合现实）
        this.conductHeat(grid, x, y, def);

        // 3) 点燃：达到点燃温度的可燃材料有概率被点燃
        if (MaterialDatabase.isFlammable(def) &&
            pixel.temperature >= def.igniteTemperature) {
            if (this.rand() < def.flammability) {
                this.ignite(grid, x, y, def);
                return;
            }
        }

        // 4) 数据驱动反应引擎：遍历本格材料定义的 reactions，命中条件即执行效果。
        //    effect 返回 true 表示本格已变/已清，立即终止（等效原 stepCell 的 return）。
        if (def.reactions) {
            const ctx = this.makeReactionContext(grid, x, y, pixel, def);
            for (const r of def.reactions) {
                if (this.matches(r.when, pixel, grid, x, y)) {
                    if (r.effect(ctx) === true) return;
                }
            }
        }

        // 5) 易挥发材料随寿命染色（火临终变暗 / 烟淡出）
        this.tintVolatilePixel(pixel, def);
    }

    /** 寿命耗尽后的材质转换：优先使用像素自身的 decayMaterial（如木头烧完留灰） */
    private burnOut(grid: PixelGrid, x: number, y: number, def: MaterialDefinition): void {
        const pixel = grid.getCell(x, y);
        const result = (pixel && pixel.decayMaterial !== MaterialType.Air)
            ? pixel.decayMaterial
            : def.burnoutMaterial;
        grid.setCell(x, y, MaterialDatabase.createPixel(result));
        grid.markChangedAt(x, y);
    }

    /** 统一热传导：所有材料按与邻格、环境的温差交换热量（高→低，符合现实）
     *  - 热源（火/熔岩）维持自身高温，持续向外传热
     *  - 冰为普通可导热固体：冷季靠扩散把冷从上往下传，暖季被环境回温加热后自然融化
     *  - 隔热：被水/冰/固体包裹的材料不再被环境强行拉冷，只与邻格热扩散平衡（深湖不冻透）
     *  - 空气作为真实介质参与传导，形成热/冷气泡
     */
    private conductHeat(grid: PixelGrid, x: number, y: number, def: MaterialDefinition): void {
        const pixel = grid.getCell(x, y);
        if (!pixel) return;
        const ambient = MaterialDatabase.ambientAt(y, grid.height);

        // 4 邻域（含空气）显式差分传导 + 全局牛顿冷却回归环境
        let newTemp: number;
        if (def.coolingRate > 0) {
            // 指定缓慢冷却速率的材料（熔岩、水蒸气）：线性降温，避免光速凝固 / 过快消散
            if (pixel.materialType === MaterialType.Lava) {
                // ② 暴露度冷却：接触空气越多冷却越快。
                //   · 下落中的熔岩（四周空气）→ 快速预冷
                //   · 落底后顶面/侧面接触空气 → 先结壳；被包裹内核慢冷、高温持久
                //   · 低处地热平衡>300 → 永不凝固保持熔融；高地热消失 → 自然冷却凝固
                const lavaEq = MaterialDatabase.lavaEquilibrium(y, grid.height);
                newTemp = Math.max(lavaEq, pixel.temperature - def.coolingRate * this.lavaExposure(grid, x, y));
            } else {
                // 水蒸气等仍用均匀慢冷，避免异常
                newTemp = Math.max(ambient, pixel.temperature - def.coolingRate);
            }
        } else {
            let flux = 0;
            let exposedToAir = false;
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            for (const [dx, dy] of dirs) {
                const nx = x + dx;
                const ny = y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (!n) continue;
                flux += n.temperature - pixel.temperature;
                if (MaterialDatabase.isAir(MaterialDatabase.get(n.materialType))) exposedToAir = true;
            }
            // 隔热：只有本格 4 邻里有空气（暴露在空气中）时才向环境温回落。
            // 被水/冰/固体包裹的水不再被环境强行拉冷，只靠与邻格热扩散平衡，
            // 因此深湖维持相对暖、只在表层附近结冰，符合真实分层。
            const relax = exposedToAir ? InteractionSystem.AMBIENT_RELAX : 0;
            newTemp = pixel.temperature
                + InteractionSystem.THERMAL_DIFFUSION * flux
                + relax * (ambient - pixel.temperature);
        }

        // 热源：火钳制回起始高温；熔岩允许自然冷却（已由 coolingRate 处理）
        if (def.isHeatSource) {
            if (def.coolingRate <= 0 && pixel.materialType !== MaterialType.Lava) {
                newTemp = Math.max(newTemp, def.startTemperature);
            }
            // 在仅处理活跃像素的优化模式下，直接给相邻非空气材料按温差传热，保证蔓延。
            // 用熔岩当前温度而非固定起始温度，降温后传热自然减弱，避免“僵尸高温”一直蒸发水
            this.transferToNeighbors(grid, x, y, pixel.temperature);
        }

        pixel.temperature = newTemp;

        // ③ 熔岩按当前温度染色：760°C 亮黄 → 300°C 暗红，让冷却过程可见。
        // 变石头时 setMaterial(Stone) 会重置为石头色，不影响凝固表现。
        if (pixel.materialType === MaterialType.Lava) {
            const t = Math.min(1, Math.max(0, (pixel.temperature - 300) / (760 - 300)));
            const hot  = new Color(255, 205, 70, 255); // 高温亮黄白
            const mid  = new Color(255, 90, 25, 255);  // 中温橙红
            const cold = new Color(140, 28, 16, 255);  // 低温暗红
            pixel.color = t > 0.5
                ? this.lerpColor(mid, hot, (t - 0.5) * 2)
                : this.lerpColor(cold, mid, t * 2);
        }

        // ① 修复活跃剔除：仍在冷却/传热的材料主动维持自身下一帧活跃。
        // 否则蒸干周围水后失去非空气邻居，transferToNeighbors 不再唤醒它，
        // stepCell 停跑、温度冻结，熔岩永远到不了 <300°C 的凝固阈值。
        // 冷却/传热结束后（石头 coolingRate=0 且非热源）不再自激活，活跃自然消退。
        if (def.coolingRate > 0 || def.isHeatSource) {
            grid.markNextActiveCell(x, y);
        }
    }

    /**
     * 熔岩"距表面深度"冷却系数：实现自上而下的冷却前沿。
     *  - 沿 4 个方向分别数"要走几格熔岩才碰到非熔岩(空气/已凝固石头)"，取最小值 = 暴露深度 depth。
     *    depth=0 表示直接贴边(表层)；越大越被包裹。
     *  - 表层最快、随深度指数衰减；深层几乎保温、保持高温。
     *  - 表层凝固成石头后下一层 depth 变 0，冷却前沿逐层向下推进。
     *  - 下落中的熔岩四周多空气 → depth 多为 0/1，自然预冷。
     */
    private lavaExposure(grid: PixelGrid, x: number, y: number): number {
        const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        let depth = 99;
        const MAX_SCAN = 16; // 扫描上限，超深池按"无限深"处理（全保温）
        for (const [dx, dy] of dirs) {
            let d = 0;
            let cx = x + dx, cy = y + dy;
            while (d < MAX_SCAN && grid.inBounds(cx, cy)) {
                const c = grid.getCell(cx, cy);
                if (!c || c.materialType !== MaterialType.Lava) break; // 碰到空气/石头 = 边界
                d++; cx += dx; cy += dy;
            }
            if (d < depth) depth = d;
        }
        // 表层倍率与衰减均为可调旋钮：
        const SURFACE_BOOST = 8.0;  // 表层冷却倍率（越大表层凝固越快）
        const FALLOFF = 0.5;        // 每深一层的衰减（越大次表层/深层也参与冷却，壳层更厚实）
        return Math.max(0.06, SURFACE_BOOST * Math.pow(FALLOFF, depth));
    }

    /** 热源向相邻非空气材料按温差直接传热（非固定喷发），用于优化模式下的稳定蔓延 */
    private transferToNeighbors(grid: PixelGrid, x: number, y: number, sourceTemp: number): void {
        const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        for (const [dx, dy] of dirs) {
            const nx = x + dx;
            const ny = y + dy;
            if (!grid.inBounds(nx, ny)) continue;
            const n = grid.getCell(nx, ny);
            if (!n || n.isCreatureBody) continue;
            const nd = MaterialDatabase.get(n.materialType);
            if (MaterialDatabase.isAir(nd)) continue;
            const delta = (sourceTemp - n.temperature) * InteractionSystem.DIRECT_TRANSFER;
            if (delta <= 0) continue;
            n.temperature += delta;
            grid.markChangedAt(nx, ny);
        }
    }

    /** 判断反应触发条件是否全部满足 */
    private matches(when: ReactionCondition, pixel: Pixel, grid: PixelGrid, x: number, y: number): boolean {
        if (when.tempGte !== undefined && !(pixel.temperature >= when.tempGte)) return false;
        if (when.tempGt !== undefined && !(pixel.temperature > when.tempGt)) return false;
        if (when.tempLte !== undefined && !(pixel.temperature <= when.tempLte)) return false;
        if (when.tempLt !== undefined && !(pixel.temperature < when.tempLt)) return false;
        if (when.lifetimeLte !== undefined && !(pixel.lifetime <= when.lifetimeLte)) return false;
        // 高空判定：网格顶部约 40% 视为高空（高度归一化 t∈[0,1]，t≥0.6 即顶部 40%）
        if (when.highAltitude !== undefined) {
            const t = grid.height <= 1 ? 0 : y / (grid.height - 1);
            const isHigh = t >= 0.6;
            if (isHigh !== when.highAltitude) return false;
        }
        // 季节限定：当前季节在 seasonIn 列表内才触发
        if (when.seasonIn !== undefined) {
            if (when.seasonIn.indexOf(MaterialDatabase.currentSeasonValue) < 0) return false;
        }
        if (when.hasNeighborOf !== undefined) {
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            let found = false;
            for (const [dx, dy] of dirs) {
                const n = grid.getCell(x + dx, y + dy);
                if (n && when.hasNeighborOf.indexOf(n.materialType) >= 0) { found = true; break; }
            }
            if (!found) return false;
        }
        // 正上方 (x, y+1) 材料判定（用于表层/冰下区分）。越界视作空气（暴露）。
        if (when.topIs !== undefined) {
            const up = grid.getCell(x, y + 1);
            const upType = up ? up.materialType : MaterialType.Air;
            if (when.topIs.indexOf(upType) < 0) return false;
        }
        return true;
    }

    /** 构造反应上下文，封装本格/邻格操作，使 effect 不直接依赖 grid 内部 API */
    private makeReactionContext(grid: PixelGrid, x: number, y: number, pixel: Pixel, def: MaterialDefinition): ReactionContext {
        const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        return {
            grid, x, y, pixel, def, season: MaterialDatabase.currentSeasonValue,
            neighbors: () => {
                const result: { x: number; y: number; pixel: Pixel | null }[] = [];
                for (const [dx, dy] of dirs) {
                    const nx = x + dx;
                    const ny = y + dy;
                    result.push({ x: nx, y: ny, pixel: grid.getCell(nx, ny) });
                }
                return result;
            },
            setSelf: (type: MaterialType) => { grid.setMaterial(x, y, type); },
            setNeighbor: (nx: number, ny: number, type: MaterialType) => { grid.setMaterial(nx, ny, type); },
            spawn: (type: MaterialType, sx: number, sy: number) => {
                grid.setMaterial(sx, sy, type);
                grid.markNextActiveCell(sx, sy);
            },
            explode: (radius: number) => { grid.explodeCircle(x, y, radius); },
        };
    }

    /** 点燃：把当前格子替换为一个燃烧的火像素（保持高温） */
    private ignite(grid: PixelGrid, x: number, y: number, def: MaterialDefinition): void {
        const burning = MaterialDatabase.createBurningPixel(def.type);
        grid.setCell(x, y, burning);
        grid.markChangedAt(x, y);
    }



    /** 易挥发材料按寿命染色：火临终由亮橙转暗红，烟随寿命淡出 */
    private tintVolatilePixel(pixel: Pixel, def: MaterialDefinition): void {
        if (!def.consumesLifetime || def.startLifetime <= 0) return;
        const life01 = Math.min(1, Math.max(0, pixel.lifetime / def.startLifetime));
        if (pixel.materialType === MaterialType.Fire) {
            // 新生成（life01=1）用原色亮橙，临终（life01→0）转暗红
            pixel.color = this.lerpColor(
                new Color(120, 26, 12, 255),
                def.color,
                life01
            );
        } else if (pixel.materialType === MaterialType.Smoke) {
            const c = def.color.clone();
            c.a = Math.round(this.lerp(35, def.color.a, life01));
            pixel.color = c;
        } else if (pixel.materialType === MaterialType.Ash) {
            // 临终淡出，像随风消散
            const c = def.color.clone();
            c.a = Math.round(this.lerp(0, def.color.a, life01));
            pixel.color = c;
        }
    }

    private lerp(a: number, b: number, t: number): number {
        return a + (b - a) * t;
    }

    private lerpColor(a: Color, b: Color, t: number): Color {
        return new Color(
            this.lerp(a.r, b.r, t),
            this.lerp(a.g, b.g, t),
            this.lerp(a.b, b.b, t),
            this.lerp(a.a, b.a, t)
        );
    }
}
