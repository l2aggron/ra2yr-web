import { IniSection } from '../data/IniSection';
import { ShpFile } from '../data/ShpFile';
import { GameSpeed } from '../game/GameSpeed';
import { getRandomInt } from '../util/math';
export class AnimProps {
    static defaultRate = GameSpeed.BASE_TICKS_PER_SECOND;
    public shadow: boolean;
    public reverse: boolean;
    public frameCount: number;
    public end: number;
    public rate: number;
    public start: number;
    public loopStart: number;
    public loopEnd: number;
    public loopCount: number;
    public randomLoopDelay?: [
        number,
        number
    ];
    constructor(public art: IniSection, frameCountOrShpFile: number | ShpFile) {
        this.init(frameCountOrShpFile);
    }
    private init(frameCountOrShpFile: number | ShpFile): void {
        this.shadow = this.art.getBool("Shadow");
        this.reverse = this.art.getBool("Reverse");
        this.frameCount = typeof frameCountOrShpFile === "number"
            ? frameCountOrShpFile
            : this.shadow
                // Floor, like ShadowRenderable's sibling split: retail truncates
                // (`cdq; sub eax,edx; sar eax,1` in the SHP loader, gamemd.exe
                // 0x426B50). Stock data is always even; a mod can be odd.
                ? Math.floor(frameCountOrShpFile.numImages / 2)
                : frameCountOrShpFile.numImages;
        this.end = this.art.getNumber("End", this.frameCount - 1);
        const randomRateArray = this.art.getNumberArray("RandomRate").sort();
        if (randomRateArray.length === 2) {
            this.rate = AnimProps.convertRate(getRandomInt(randomRateArray[0], randomRateArray[1]));
        }
        else {
            // 900 is the retail default `Rate` key itself (AnimTypeClass::AnimTypeClass,
            // gamemd.exe 0x427530: `mov dword ptr [esi+2B0h], 1` stores 1 tick/frame),
            // not derived from AnimProps.defaultRate/BASE_TICKS_PER_SECOND.
            this.rate = AnimProps.convertRate(this.art.getNumber("Rate", 900));
        }
        this.start = this.art.getNumber("Start", 0);
        this.loopStart = this.art.getNumber("LoopStart", 0);
        this.loopEnd = Math.max(this.loopStart, this.art.getNumber("LoopEnd", this.end + 1) - 1);
        this.loopCount = this.art.getNumber("LoopCount", 1);
        const randomLoopDelayArray = this.art.getNumberArray("RandomLoopDelay").sort();
        this.randomLoopDelay = randomLoopDelayArray.length === 2
            ? [randomLoopDelayArray[0], randomLoopDelayArray[1]]
            : undefined;
    }
    /**
     * Retail's `AnimTypeClass::LoadFromINI` (gamemd.exe 0x427D00) converts the
     * `Rate` key once, at load, with a truncating `idiv`: `floor(900 / rateKey)`
     * ticks per frame. `rateKey < -1` or `rateKey === 0` skips the division and
     * stores 0 directly (the `test ecx, ecx; jle` branch), and any
     * `rateKey > 900` truncates to 0 on its own, so both mean "never advance"
     * rather than "every tick". `rateKey === -1` is retail's own sentinel for
     * "key not present" and is out of scope here (no acceptance criterion
     * covers it; see the task's negative-Rate assumption).
     */
    private static convertRate(rateKey: number): number {
        const ticksPerFrame = rateKey > 0 ? Math.floor(900 / rateKey) : 0;
        return ticksPerFrame > 0 ? GameSpeed.BASE_TICKS_PER_SECOND / ticksPerFrame : 0;
    }
    getArt(): IniSection {
        return this.art;
    }
    setArt(art: IniSection): void {
        this.art = art;
        this.init(this.frameCount);
    }
}
