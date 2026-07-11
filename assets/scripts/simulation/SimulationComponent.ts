import {
    _decorator, Component, Sprite, Label, Node, UITransform, Vec2, Vec3,
    EventTouch, EventMouse, input, Input, KeyCode,
    Enum, Graphics, Color
} from "cc";
import { PixelSimulation } from "./PixelSimulation";
import { PixelRenderer } from "./PixelRenderer";
import { MaterialDatabase, MaterialDefinition, SEASON_NAMES } from "./MaterialDatabase";
import { MaterialType } from "./MaterialType";
import { PixelSimulationMode } from "./PixelSimulationMode";

const { ccclass, property } = _decorator;

@ccclass("SimulationComponent")
export class SimulationComponent extends Component {

    @property
    public gridWidth: number = 200;
    @property
    public gridHeight: number = 150;
    @property({ type: Enum(PixelSimulationMode) })
    public simMode: PixelSimulationMode = PixelSimulationMode.FullScan;

    /** Inspector 初始预设材料（运行时可用热键/格子覆盖） */
    @property({ type: Enum(MaterialType) })
    public paintMaterial: MaterialType = MaterialType.Sand;

    /** 调色板容器（可选；不填则自动在底部生成） */
    @property(Node)
    public paletteContainer: Node = null!;

    /** HUD 文字（可选） */
    @property(Label)
    public hudLabel: Label = null!;
    /** HUD 颜色块（可选） */
    @property(Sprite)
    public hudSwatch: Sprite = null!;

    @property
    public brushRadius: number = 3;
    /** 导火索专用笔刷半径（引线通常画细一些，避免太粗） */
    @property
    public fuseBrushRadius: number = 2;
    @property
    public brushAmount: number = 12;
    /** 右键释放的"一大团"尺寸（远大于左键笔刷，落一大坨选定元素） */
    @property
    public blobRadius: number = 12;
    @property
    public blobAmount: number = 140;
    @property
    public igniteRadius: number = 8;
    @property
    public explodeRadius: number = 10;
    /** 像素缩放（固定为 2，不在编辑器调整） */
    public pixelScale: number = 2;
    @property
    public paletteCellSize: number = 52;
    @property
    public paletteSpacing: number = 6;
    /** 调色板每排格子数（超过则自动换行） */
    @property
    public paletteCols: number = 12;

    /** 调色板顺序（对应格子从左到右） */
    private palette: MaterialType[] = [
        MaterialType.Sand, MaterialType.Water, MaterialType.Wood, MaterialType.Stone,
        MaterialType.Fire, MaterialType.Lava, MaterialType.Poison, MaterialType.Ice,
        MaterialType.Smoke, MaterialType.Steam, MaterialType.Debris,
        MaterialType.Oil, MaterialType.Acid, MaterialType.Gunpowder, MaterialType.Plant,
        MaterialType.Snow, MaterialType.Cloud, MaterialType.Rain, MaterialType.Hail,         MaterialType.Wind,
        MaterialType.Sponge, MaterialType.DryIce, MaterialType.Fuse,
    ];

    private sim!: PixelSimulation;
    private renderer!: PixelRenderer;
    private sprite!: Sprite;
    private shiftDown: boolean = false;
    private isPainting: boolean = false;
    private lastPaintPos: Vec2 | null = null;
    private paintButton: number = EventMouse.BUTTON_LEFT;
    private lastEntitySpawn: Vec2 | null = null;
    /** 整体对象（云/植物）连续生成的最小间距，避免拖动/长按叠出碎云 */
    private entitySpawnGap: number = 8;
    private paletteCells: Map<MaterialType, Node> = new Map();
    /** 季节切换按钮（显示当前季节名，点击切下一季） */
    private seasonLabel: Label | null = null;

    onLoad(): void {
        this.sim = new PixelSimulation(this.gridWidth, this.gridHeight, this.simMode);
        this.renderer = new PixelRenderer(this.sim.grid);

        this.sprite = this.getComponent(Sprite);
        if (!this.sprite) this.sprite = this.addComponent(Sprite);
        this.sprite.spriteFrame = this.renderer.spriteFrame;
        this.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        const uiTransform = this.sprite.node.getComponent(UITransform)!;
        uiTransform.setContentSize(
            this.gridWidth * this.pixelScale * PixelRenderer.SUB,
            this.gridHeight * this.pixelScale * PixelRenderer.SUB
        );

        // 给地图加边框，便于在纯黑背景上辨认可玩区域
        this.addMapBorder(
            this.gridWidth * this.pixelScale * PixelRenderer.SUB,
            this.gridHeight * this.pixelScale * PixelRenderer.SUB
        );

        // 绘画输入：按下开始，移动跟随，松开停止（连续生成）
        this.sprite.node.on(Node.EventType.TOUCH_START, this.onPaintStart, this);
        this.sprite.node.on(Node.EventType.TOUCH_MOVE, this.onPaintMove, this);
        this.sprite.node.on(Node.EventType.TOUCH_END, this.onPaintEnd, this);
        this.sprite.node.on(Node.EventType.TOUCH_CANCEL, this.onPaintEnd, this);
        this.sprite.node.on(Node.EventType.MOUSE_DOWN, this.onPaintMouseDown, this);
        this.sprite.node.on(Node.EventType.MOUSE_MOVE, this.onPaintMouseMove, this);
        this.sprite.node.on(Node.EventType.MOUSE_UP, this.onPaintEnd, this);
        this.sprite.node.on(Node.EventType.MOUSE_LEAVE, this.onPaintEnd, this);

        // 全局：滚轮 / 热键
        input.on(Input.EventType.MOUSE_WHEEL, this.onWheel, this);
        input.on(Input.EventType.KEY_DOWN, this.onKey, this);
        input.on(Input.EventType.KEY_UP, this.onKey, this);

        // 整体上移模拟区，给底部调色板留空间，避免遮挡边界与误触
        this.node.setPosition(0, 24, 0);
        this.buildPalette();
        this.buildSeasonButton();
        this.selectMaterial(this.paintMaterial);
    }

    update(): void {
        if (this.isPainting && this.lastPaintPos) {
            this.applyBrush(this.lastPaintPos.x, this.lastPaintPos.y);
        }
        this.sim.step();
        this.renderer.draw();
    }

    onDestroy(): void {
        this.sprite?.node.off(Node.EventType.TOUCH_START, this.onPaintStart, this);
        this.sprite?.node.off(Node.EventType.TOUCH_MOVE, this.onPaintMove, this);
        this.sprite?.node.off(Node.EventType.TOUCH_END, this.onPaintEnd, this);
        this.sprite?.node.off(Node.EventType.TOUCH_CANCEL, this.onPaintEnd, this);
        this.sprite?.node.off(Node.EventType.MOUSE_DOWN, this.onPaintMouseDown, this);
        this.sprite?.node.off(Node.EventType.MOUSE_MOVE, this.onPaintMouseMove, this);
        this.sprite?.node.off(Node.EventType.MOUSE_UP, this.onPaintEnd, this);
        this.sprite?.node.off(Node.EventType.MOUSE_LEAVE, this.onPaintEnd, this);
        input.off(Input.EventType.MOUSE_WHEEL, this.onWheel, this);
        input.off(Input.EventType.KEY_DOWN, this.onKey, this);
        input.off(Input.EventType.KEY_UP, this.onKey, this);
        this.renderer?.destroy();
    }

    // ========== 调色板格子面板 ==========

    /** 颜色已是 0~255，直接克隆使用 */
    private toColor(def: MaterialDefinition): Color {
        return def.color.clone();
    }

    /** 在模拟区下方生成可点击的格子（纯 Graphics 绘制，颜色按 0~255 编码），超出每排数量自动换行 */
    private   buildPalette(): void {
        const cell = this.paletteCellSize;
        const gap = this.paletteSpacing;
        const n = this.palette.length;
        const cols = Math.max(1, Math.min(this.paletteCols, n));
        const rows = Math.ceil(n / cols);
        const maxRowW = cols * cell + (cols - 1) * gap;
        const totalH = rows * cell + (rows - 1) * gap;

        let container = this.paletteContainer;
        if (!container) {
            container = new Node("MaterialPalette");
            container.parent = this.node.parent;
            const simBottom = this.node.position.y - (this.gridHeight * this.pixelScale * PixelRenderer.SUB) / 2;
            container.setPosition(0, simBottom - totalH / 2 - gap - 10, 0);
        }

        // 背景条：半透明深色，覆盖所有排（0~255 编码）
        const bg = new Node("bg");
        bg.parent = container;
        const bgUi = bg.addComponent(UITransform);
        bgUi.setContentSize(maxRowW + gap * 2, totalH + gap * 2);
        const bgG = bg.addComponent(Graphics);
        bgG.fillColor = new Color(20, 20, 24, 200);
        bgG.fillRect(-(maxRowW + gap * 2) / 2, -(totalH + gap * 2) / 2, maxRowW + gap * 2, totalH + gap * 2);
        bg.setPosition(0, 0, -1);

        this.palette.forEach((type, i) => {
            const def = MaterialDatabase.get(type);
            const col = this.toColor(def);
            const row = Math.floor(i / cols);
            const colInRow = i % cols;
            const countInRow = Math.min(cols, n - row * cols);
            const rowW = countInRow * cell + (countInRow - 1) * gap;
            const startX = -rowW / 2 + cell / 2;
            const x = startX + colInRow * (cell + gap);
            const y = totalH / 2 - cell / 2 - row * (cell + gap);

            const cellNode = new Node(`palette_${def.displayName}`);
            const ui = cellNode.addComponent(UITransform);
            ui.setContentSize(cell, cell);
            cellNode.parent = container;
            cellNode.setPosition(x, y, 0);

            // 颜色填充：Graphics 即时绘制，颜色按 0~255 编码，零纹理依赖
            const g = cellNode.addComponent(Graphics);
            g.fillColor = col;
            g.fillRect(-cell / 2, -cell / 2, cell, cell);
            g.lineWidth = 2;
            g.strokeColor = new Color(255, 255, 255, 255);
            g.rect(-cell / 2, -cell / 2, cell, cell);
            g.stroke();

            // 名称：白字 + 黑描边，任何底色上都清晰可读
            const labelNode = new Node("name");
            labelNode.parent = cellNode;
            const lui = labelNode.addComponent(UITransform);
            lui.setContentSize(cell, cell);
            const label = labelNode.addComponent(Label);
            label.string = def.displayName;
            label.fontSize = Math.max(12, Math.floor(cell * 0.32));
            label.lineHeight = label.fontSize;
            label.horizontalAlign = Label.HorizontalAlign.CENTER;
            label.verticalAlign = Label.VerticalAlign.CENTER;
            label.enableOutline = true;
            label.outlineColor = new Color(0, 0, 0, 255);
            label.outlineWidth = 3;
            label.color = new Color(255, 255, 255, 255);
            labelNode.setPosition(0, 0, 2);

            // 选中高亮：黄圈（运行时显隐）
            const hl = new Node("highlight");
            hl.parent = cellNode;
            const hg = hl.addComponent(Graphics);
            hg.lineWidth = 3;
            hg.strokeColor = new Color(255, 221, 0, 255);
            hg.rect(-cell / 2 - 3, -cell / 2 - 3, cell + 6, cell + 6);
            hg.stroke();
            hl.setPosition(0, 0, 3);
            hl.active = false;

            // 点击/触摸选中（节点带 UITransform，必定命中并冒泡到 cellNode）
            cellNode.on(Node.EventType.MOUSE_DOWN, () => this.selectMaterial(type), this);
            cellNode.on(Node.EventType.TOUCH_START, () => this.selectMaterial(type), this);

            this.paletteCells.set(type, cellNode);
        });
    }

    private selectMaterial(type: MaterialType): void {
        this.paintMaterial = type;
        this.lastEntitySpawn = null; // 切材料后允许立即生成，避免被节流挡掉
        this.updateHud();
        this.updateSelectionHighlight();
    }

    private updateSelectionHighlight(): void {
        this.paletteCells.forEach((node, type) => {
            const selected = type === this.paintMaterial;
            node.setScale(selected ? 1.15 : 1.0, selected ? 1.15 : 1.0, 1);
            const hl = node.getChildByName("highlight");
            if (hl) hl.active = selected;
        });
    }

    private updateHud(): void {
        const def = MaterialDatabase.get(this.paintMaterial);
        const seasonName = SEASON_NAMES[MaterialDatabase.currentSeasonValue];
        if (this.hudLabel) this.hudLabel.string = `当前: ${def.displayName} | 季节: ${seasonName}`;
        if (this.hudSwatch) this.hudSwatch.color = this.toColor(def);
    }

    // ========== 季节切换按钮 ==========

    /** 构建季节切换按钮：放到画布上边框之外的顶部（与底部调色板对称），点击循环切换，热键 F 亦可 */
    private buildSeasonButton(): void {
        const H = this.gridHeight * this.pixelScale * PixelRenderer.SUB;
        const btnW = 112, btnH = 36;
        const node = new Node("SeasonButton");
        node.parent = this.node.parent; // 挂到屏幕根，置于画布外
        // 画布顶部上边界（父空间）= 模拟节点 y + 半个画布高；按钮置于其上方，不与玩法区重叠
        const topEdge = this.node.position.y + H / 2;
        node.setPosition(0, topEdge + btnH / 2 + 12, 10);

        const ui = node.addComponent(UITransform);
        ui.setContentSize(btnW, btnH);

        const g = node.addComponent(Graphics);
        g.fillColor = new Color(28, 40, 60, 230);
        g.fillRect(-btnW / 2, -btnH / 2, btnW, btnH);
        g.lineWidth = 2;
        g.strokeColor = new Color(120, 180, 240, 255);
        g.rect(-btnW / 2, -btnH / 2, btnW, btnH);
        g.stroke();

        const labelNode = new Node("seasonLabel");
        labelNode.parent = node;
        const lui = labelNode.addComponent(UITransform);
        lui.setContentSize(btnW, btnH);
        const label = labelNode.addComponent(Label);
        label.fontSize = 22;
        label.lineHeight = label.fontSize;
        label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER;
        label.color = new Color(255, 255, 255, 255);
        labelNode.setPosition(0, 0, 1);

        node.on(Node.EventType.MOUSE_DOWN, () => this.cycleSeason(), this);
        node.on(Node.EventType.TOUCH_START, () => this.cycleSeason(), this);

        this.seasonLabel = label;
        this.refreshSeasonButton();
    }

    /** 切换季节并刷新按钮文字与 HUD */
    private cycleSeason(): void {
        MaterialDatabase.cycleSeason();
        this.refreshSeasonButton();
        this.updateHud();
    }

    /** 刷新季节按钮上显示的季节名 */
    private refreshSeasonButton(): void {
        if (this.seasonLabel) {
            this.seasonLabel.string = `季节:${SEASON_NAMES[MaterialDatabase.currentSeasonValue]}`;
        }
    }

    /** 在模拟区边缘画一圈矩形边框 */
    private addMapBorder(w: number, h: number): void {
        const border = new Node("MapBorder");
        border.parent = this.sprite.node;
        const g = border.addComponent(Graphics);
        g.lineWidth = 2;
        g.strokeColor = new Color(180, 180, 180, 255);
        g.rect(-w / 2, -h / 2, w, h);
        g.stroke();
    }

    // ========== 热键 / 滚轮 ==========

    private onKey(event: any): void {
        const down = event.type === Input.EventType.KEY_DOWN;
        if (event.keyCode === KeyCode.SHIFT_LEFT || event.keyCode === KeyCode.SHIFT_RIGHT) {
            this.shiftDown = down;
            return;
        }
        if (!down) return;
        const code = event.keyCode;
        let idx = -1;
        if (code >= KeyCode.DIGIT_1 && code <= KeyCode.DIGIT_9) idx = code - KeyCode.DIGIT_1;
        else if (code === KeyCode.DIGIT_0) idx = 9;
        else if (code === KeyCode.KEY_Q) { this.cyclePalette(-1); return; }
        else if (code === KeyCode.KEY_E) { this.cyclePalette(1); return; }
        else if (code === KeyCode.KEY_F) { this.cycleSeason(); return; }
        if (idx >= 0 && idx < this.palette.length) this.selectMaterial(this.palette[idx]);
    }

    private onWheel(event: any): void {
        this.cyclePalette(event.getScrollY() > 0 ? 1 : -1);
    }

    private cyclePalette(dir: number): void {
        let idx = this.palette.indexOf(this.paintMaterial);
        if (idx < 0) idx = 0;
        idx = (idx + dir + this.palette.length) % this.palette.length;
        this.selectMaterial(this.palette[idx]);
    }

    // ========== 绘画 / 点火 / 爆炸 ==========

    /** 屏幕坐标 -> 网格坐标（越界 clamp 到边界，允许边缘绘制） */
    private screenToGrid(event: EventTouch | EventMouse): Vec2 {
        const pos = event.getUILocation();
        const node = this.sprite.node;
        const ui = node.getComponent(UITransform)!;
        const local = ui.convertToNodeSpaceAR(new Vec3(pos.x, pos.y, 0));
        const w = ui.width;
        const h = ui.height;
        const gx = Math.floor((local.x + w / 2) / w * this.gridWidth);
        const gy = Math.floor((local.y + h / 2) / h * this.gridHeight);
        const cx = Math.max(0, Math.min(this.gridWidth - 1, gx));
        const cy = Math.max(0, Math.min(this.gridHeight - 1, gy));
        return new Vec2(cx, cy);
    }

    private applyBrush(gx: number, gy: number): void {
        if (this.paintButton === EventMouse.BUTTON_RIGHT) {
            // 右键：释放一大团当前选定的元素（大半径 + 大数量），一次性落一大坨
            if (this.paintMaterial === MaterialType.Cloud) {
                this.sim.spawnCloud(gx, gy);
            } else if (this.paintMaterial === MaterialType.Plant) {
                this.sim.spawnPlant(gx, gy);
            } else {
                this.sim.spawn(gx, gy, this.paintMaterial, this.blobAmount, this.blobRadius);
            }
        } else if (this.shiftDown) {
            this.sim.explode(gx, gy, this.explodeRadius);
        } else if (this.paintMaterial === MaterialType.Cloud) {
            // 画云：生成一朵有形状的云（整体实体，约 30 像素，整团行动）
            this.trySpawnEntity(gx, gy, () => this.sim.spawnCloud(gx, gy));
        } else if (this.paintMaterial === MaterialType.Plant) {
            // 画植物：生成一株有形状的植物（整体实体，约 16 像素，整株行动）
            this.trySpawnEntity(gx, gy, () => this.sim.spawnPlant(gx, gy));
        } else {
            const r = this.paintMaterial === MaterialType.Fuse ? this.fuseBrushRadius : this.brushRadius;
            this.sim.spawn(gx, gy, this.paintMaterial, this.brushAmount, r);
        }
    }

    /** 整体对象节流生成：按下时（lastEntitySpawn 已清空）必生成；拖动/长按仅当移动 ≥ entitySpawnGap 才再盖一朵 */
    private trySpawnEntity(gx: number, gy: number, spawn: () => void): void {
        if (this.lastEntitySpawn) {
            const dx = gx - this.lastEntitySpawn.x;
            const dy = gy - this.lastEntitySpawn.y;
            if (dx * dx + dy * dy < this.entitySpawnGap * this.entitySpawnGap) return;
        }
        spawn();
        this.lastEntitySpawn = new Vec2(gx, gy);
    }

    private onPaintStart(event: EventTouch): void {  
        this.isPainting = true;
        this.paintButton = EventMouse.BUTTON_LEFT;
        this.lastEntitySpawn = null; // 强制本次按下生成一朵，避免长按每帧叠加
        const g = this.screenToGrid(event);
        this.lastPaintPos = g;
        this.applyBrush(g.x, g.y);
    }

    private onPaintMove(event: EventTouch): void {
        if (!this.isPainting) return;
        const g = this.screenToGrid(event);
        this.lastPaintPos = g;
        this.applyBrush(g.x, g.y);
    }

    private onPaintMouseDown(event: EventMouse): void {
        this.isPainting = true;
        this.paintButton = event.getButton();
        this.lastEntitySpawn = null; // 强制本次按下生成一朵，避免长按每帧叠加
        const g = this.screenToGrid(event);
        this.lastPaintPos = g;
        this.applyBrush(g.x, g.y);
    }

    private onPaintMouseMove(event: EventMouse): void {
        if (!this.isPainting) return;
        const g = this.screenToGrid(event);
        this.lastPaintPos = g;
        this.applyBrush(g.x, g.y);
    }

    private onPaintEnd(): void {
        this.isPainting = false;
        this.lastPaintPos = null;
    }
}
