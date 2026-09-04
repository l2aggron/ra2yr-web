import * as THREE from "three";
import { jsx } from "@/gui/jsx/jsx";
import { UiObject } from "@/gui/UiObject";
import { UiComponent, UiComponentProps } from "@/gui/jsx/UiComponent";
import { HtmlContainer } from "@/gui/HtmlContainer";
import { SpriteUtils } from "@/engine/gfx/SpriteUtils";
import { CanvasUtils } from "@/engine/gfx/CanvasUtils";
type ColorType = {
    r: number;
    g: number;
    b: number;
    getHexString: () => string;
};
interface DebugTextProps extends UiComponentProps {
    x?: number;
    y?: number;
    width: number;
    height: number;
    zIndex?: number;
    color: ColorType;
    text: {
        value: string;
    };
    visible: {
        value: boolean;
    };
}
// Live scenarios write captions here; a recording is read at a distance, so
// the current two-line caption stays white at the top and the last few
// captions slide down, grey slightly, and fade rather than vanishing on
// the next swap. The wrap ratio was measured at 12 px.
const BASE_FONT_SIZE = 12;
const FONT_SIZE = 20;
const LINE_HEIGHT = Math.round((FONT_SIZE * 5) / 3);
const HISTORY_LINES = 6;
const SLIDE_SPEED = 4; // towards targetY per 30 Hz frame, as a fraction
const FADE_AFTER_MS = 6000;
const FADE_MS = 5000;

interface CaptionBlock {
    raw: string;
    lines: string[];
    born: number;
    y: number;
    targetY: number;
}

export class DebugText extends UiComponent<DebugTextProps> {
    declare ctx: CanvasRenderingContext2D | null;
    declare texture: THREE.Texture;
    declare mesh: THREE.Mesh;
    declare lastUpdate?: number;
    declare lastText?: string;
    private current?: CaptionBlock;
    private history: CaptionBlock[] = [];
    createUiObject(): UiObject {
        const obj = new UiObject(new THREE.Object3D(), new HtmlContainer());
        obj.setPosition(this.props.x || 0, this.props.y || 0);
        const width = this.props.width;
        const height = this.props.height;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        this.ctx = canvas.getContext("2d", { alpha: true });
        this.texture = this.createTexture(canvas);
        this.mesh = this.createMesh(width, height);
        return obj;
    }
    createTexture(canvas: HTMLCanvasElement): THREE.Texture {
        const texture = new THREE.Texture(canvas);
        texture.needsUpdate = true;
        texture.flipY = false;
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        return texture;
    }
    createMesh(width: number, height: number): THREE.Mesh {
        const geometry = SpriteUtils.createRectGeometry(width, height);
        SpriteUtils.addRectUvs(geometry, { x: 0, y: 0, width, height }, { width, height });
        geometry.translate(width / 2, height / 2, 0);
        const material = new THREE.MeshBasicMaterial({
            map: this.texture,
            side: THREE.DoubleSide,
            transparent: true,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        return mesh;
    }
    defineChildren() {
        return jsx("mesh", { zIndex: this.props.zIndex }, this.mesh);
    }
    onFrame(_t: number) {
        const now = performance.now();
        if (this.lastUpdate && now - this.lastUpdate < 1000 / 30) {
            return;
        }
        this.lastUpdate = now;
        if (this.props.visible.value !== this.getUiObject().isVisible()) {
            this.getUiObject().setVisible(this.props.visible.value);
        }
        const text = this.props.text.value ?? "";
        if (this.lastText !== text) {
            this.lastText = text;
            this.pushCaption(text, now);
        }
        this.layoutTargets();
        this.slideTowardTargets();
        this.pruneHistory(now);
        this.draw(now);
    }
    private wrapAll(text: string): string[] {
        const maxLineLen = Math.floor(((110 * this.props.width) / 600) * (BASE_FONT_SIZE / FONT_SIZE));
        const out: string[] = [];
        for (const line of text.split(/\r?\n/g)) {
            out.push(...this.wrapText(line, maxLineLen));
        }
        return out.length ? out : [""];
    }
    private blockHeight(block: CaptionBlock): number {
        return block.lines.length * LINE_HEIGHT;
    }
    private pushCaption(text: string, now: number) {
        if (this.current && this.current.raw !== "") {
            this.history.unshift(this.current);
        }
        const lines = text === "" ? [] : this.wrapAll(text);
        this.current = {
            raw: text,
            lines,
            born: now,
            y: 0,
            targetY: 0,
        };
    }
    private layoutTargets() {
        let y = 0;
        if (this.current) {
            this.current.targetY = 0;
            y = this.blockHeight(this.current);
        }
        for (const block of this.history) {
            block.targetY = y;
            y += this.blockHeight(block);
        }
    }
    private slideTowardTargets() {
        const nudge = (block: CaptionBlock) => {
            block.y += (block.targetY - block.y) * SLIDE_SPEED * 0.25;
            if (Math.abs(block.targetY - block.y) < 0.5) {
                block.y = block.targetY;
            }
        };
        if (this.current) {
            nudge(this.current);
        }
        for (const block of this.history) {
            nudge(block);
        }
    }
    private historyLineCount(): number {
        return this.history.reduce((n, block) => n + block.lines.length, 0);
    }
    private pruneHistory(now: number) {
        while (this.history.length && this.historyLineCount() > HISTORY_LINES) {
            this.history.pop();
        }
        this.history = this.history.filter((block) => {
            const age = now - block.born;
            return age < FADE_AFTER_MS + FADE_MS + 200;
        });
    }
    private draw(now: number) {
        if (!this.ctx) {
            return;
        }
        this.ctx.clearRect(0, 0, this.props.width, this.props.height);
        if (this.current && this.current.raw !== "") {
            this.drawBlock(this.current, this.props.color, 1);
        }
        let lineIndex = 0;
        for (const block of this.history) {
            const age = now - block.born;
            let alpha = 1;
            if (age > FADE_AFTER_MS) {
                alpha = Math.max(0, 1 - (age - FADE_AFTER_MS) / FADE_MS);
            }
            // First history row stays close to white; the sixth is grey but
            // still readable. Index 0 → 0.88, index 5 → 0.62.
            const shade = 0.88 - 0.045 * Math.min(lineIndex, HISTORY_LINES - 1);
            const color = new THREE.Color(shade, shade, shade + 0.02);
            this.drawBlock(block, color, alpha * (0.95 - 0.05 * Math.min(lineIndex, 5)));
            lineIndex += block.lines.length;
        }
        this.texture.needsUpdate = true;
    }
    private drawBlock(block: CaptionBlock, color: ColorType, alpha: number) {
        if (!this.ctx || alpha <= 0) {
            return;
        }
        this.ctx.save();
        this.ctx.globalAlpha = alpha;
        let y = block.y;
        for (const line of block.lines) {
            y += this.drawLine(line, color, y);
        }
        this.ctx.restore();
    }
    drawLine(text: string, color: ColorType, y: number): number {
        const style = {
            fontFamily: "'Fira Sans Condensed', Arial, sans-serif",
            fontSize: FONT_SIZE,
            fontWeight: "400",
            paddingTop: Math.round(FONT_SIZE / 2),
            height: LINE_HEIGHT,
        };
        const outlineColor = 0.5 < 0.299 * color.r + 0.587 * color.g + 0.114 * color.b
            ? "black"
            : "white";
        return CanvasUtils.drawText(this.ctx!, text, 0, y, {
            color: "#" + color.getHexString(),
            outlineColor,
            outlineWidth: 2,
            ...style,
            paddingLeft: 4,
            paddingRight: 4,
        }).height;
    }
    wrapText(text: string, maxLen: number): string[] {
        const lines: string[] = [];
        while (text.length > maxLen) {
            let idx = text.slice(0, maxLen).search(/\s[^\s]*$/);
            if (idx === -1 || idx === 0)
                idx = Math.min(text.length, maxLen);
            lines.push(text.substr(0, idx));
            text = text.slice(idx);
        }
        if (text.length)
            lines.push(text);
        return lines;
    }
    onDispose() {
        (this.mesh.geometry as THREE.BufferGeometry).dispose();
        (this.mesh.material as THREE.Material).dispose();
        this.texture.dispose();
    }
}
export default DebugText;
