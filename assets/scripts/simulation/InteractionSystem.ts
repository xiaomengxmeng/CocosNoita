import { Color } from "cc";
import { MaterialDatabase, MaterialDefinition } from "./MaterialDatabase";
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

        // 0) 灭火：火被水或冰直接浇灭 → 立即变烟
        if (pixel.materialType === MaterialType.Fire &&
            this.hasNeighborOfType(grid, x, y, [MaterialType.Water, MaterialType.Ice])) {
            grid.setMaterial(x, y, MaterialType.Smoke);
            grid.markChangedAt(x, y);
            return;
        }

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

        // 3a) 水沸腾蒸发（>100°C → 水蒸气）
        if (pixel.materialType === MaterialType.Water && pixel.temperature >= 100) {
            grid.setMaterial(x, y, MaterialType.Steam);
            grid.markChangedAt(x, y);
            return;
        }

        // 3c) 水蒸气冷却冷凝（<100°C → 水，重新落下，形成水循环）
        if (pixel.materialType === MaterialType.Steam && pixel.temperature < 100) {
            grid.setMaterial(x, y, MaterialType.Water);
            grid.markChangedAt(x, y);
            return;
        }

        // 3b) 熔岩冷却凝固（<300°C → 石头）
        if (pixel.materialType === MaterialType.Lava && pixel.temperature < 300) {
            grid.setMaterial(x, y, MaterialType.Stone);
            grid.markChangedAt(x, y);
            return;
        }

        // 4) 冻结：水温 ≤ 0 结冰
        if (pixel.materialType === MaterialType.Water && pixel.temperature <= 0) {
            this.freezeToIce(grid, x, y);
            return;
        }
        // 4b) 融化：冰被加热到 0°C 以上融化为水（与冻结阈值 0°C 统一，由高度温度场驱动）
        if (pixel.materialType === MaterialType.Ice && pixel.temperature > 0) {
            this.meltToWater(grid, x, y);
            return;
        }

        // 5) 温度回落与环境散热已由 conductHeat 内的传导 + 牛顿冷却统一处理

        // 6) 易挥发材料随寿命染色（火临终变暗 / 烟淡出）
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
     *  - 冷源（冰）维持自身低温冻结邻水，被加热到环境以上则交还融化逻辑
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
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            for (const [dx, dy] of dirs) {
                const nx = x + dx;
                const ny = y + dy;
                if (!grid.inBounds(nx, ny)) continue;
                const n = grid.getCell(nx, ny);
                if (!n) continue;
                flux += n.temperature - pixel.temperature;
            }
            newTemp = pixel.temperature
                + InteractionSystem.THERMAL_DIFFUSION * flux
                + InteractionSystem.AMBIENT_RELAX * (ambient - pixel.temperature);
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
        // 冷源：维持低温冻结邻水；一旦被加热超过环境则交还给融化逻辑
        if (def.isColdSource && newTemp <= ambient) {
            newTemp = Math.max(newTemp, def.startTemperature);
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

    /** 水结冰 */
    private freezeToIce(grid: PixelGrid, x: number, y: number): void {
        grid.setMaterial(x, y, MaterialType.Ice);
        const p = grid.getCell(x, y);
        if (p) p.updatedThisFrame = true;
        grid.markChangedAt(x, y);
    }

    /** 冰融化 */
    private meltToWater(grid: PixelGrid, x: number, y: number): void {
        grid.setMaterial(x, y, MaterialType.Water);
        const p = grid.getCell(x, y);
        if (p) p.updatedThisFrame = true;
        grid.markChangedAt(x, y);
    }

    /** 邻格是否包含指定类型之一 */
    private hasNeighborOfType(grid: PixelGrid, x: number, y: number, types: MaterialType[]): boolean {
        const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        for (const [dx, dy] of dirs) {
            const nx = x + dx;
            const ny = y + dy;
            if (!grid.inBounds(nx, ny)) continue;
            const neighbor = grid.getCell(nx, ny);
            if (neighbor && types.indexOf(neighbor.materialType) >= 0) return true;
        }
        return false;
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
