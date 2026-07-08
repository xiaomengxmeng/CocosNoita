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
    private static readonly THERMAL_DIFFUSION = 0.1;
    /** 全局牛顿冷却系数：所有材料向环境温度回落 */
    private static readonly AMBIENT_RELAX = 0.04;
    /** 热源向相邻非空气材料的直接传热比例（优化模式下的蔓延兜底） */
    private static readonly DIRECT_TRANSFER = 0.18;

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
        // 4b) 融化：冰被加热到环境温度以上（受火/熔岩加热）才融化为水
        if (pixel.materialType === MaterialType.Ice && pixel.temperature > MaterialDatabase.Ambient) {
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
        const ambient = MaterialDatabase.Ambient;

        // 4 邻域（含空气）显式差分传导 + 全局牛顿冷却回归环境
        let newTemp: number;
        if (def.coolingRate > 0) {
            // 指定缓慢冷却速率的材料（熔岩、水蒸气）：线性降温，避免光速凝固 / 过快消散
            newTemp = Math.max(ambient, pixel.temperature - def.coolingRate);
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
            // 在仅处理活跃像素的优化模式下，直接给相邻非空气材料按温差传热，保证蔓延
            this.transferToNeighbors(grid, x, y, def.startTemperature);
        }
        // 冷源：维持低温冻结邻水；一旦被加热超过环境则交还给融化逻辑
        if (def.isColdSource && newTemp <= ambient) {
            newTemp = Math.max(newTemp, def.startTemperature);
        }

        pixel.temperature = newTemp;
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
