import { ChannelType } from '@/engine/sound/ChannelType';
import { pad } from '@/util/string';
export class TauntPlayback {
    private static readonly COUNTRY_CODES = new Map([
        ['Americans', 'am'],
        ['French', 'fr'],
        ['Germans', 'ge'],
        ['British', 'br'],
        ['Russians', 'ru'],
        ['Confederation', 'cu'],
        ['Africans', 'li'],
        ['Arabs', 'ir'],
        ['Alliance', 'ko'],
        ['YuriCountry', 'yu'],
    ]);
    private readonly pending: { play?: () => void }[] = [];
    private current?: { stop(): void };

    constructor(private audioSystem: any, private taunts: any) {}

    stop(): void {
        this.pending.length = 0;
        this.current?.stop();
        this.current = undefined;
    }

    async playTaunt(player: { name: string; country?: { name: string } }, tauntNumber: number): Promise<void> {
        if (!player.country) return;
        const fileName = this.getTauntFileName(player.country.name, tauntNumber);
        const request: { play?: () => void } = {};
        this.pending.push(request);
        try {
            const file = await this.taunts.get(fileName);
            if (!file) {
                console.warn(`Taunt file "${fileName}" not found.`);
            } else {
                request.play = () => {
                    try {
                        this.current?.stop();
                        this.current = this.audioSystem.playWavFile(file, ChannelType.Voice);
                    } catch (error) {
                        console.warn(`Cannot play taunt "${fileName}".`, error);
                    }
                };
            }
        } catch (error) {
            console.warn(`Cannot load taunt "${fileName}".`, error);
        }
        const index = this.pending.indexOf(request);
        if (index < 0) return;
        // A valid file supersedes older loads. A miss only removes its own request.
        if (request.play) this.pending.splice(0, index);
        else this.pending.splice(index, 1);
        const play = this.pending.at(-1)?.play;
        if (play) {
            this.pending.length = 0;
            play();
        }
    }

    private getTauntFileName(countryName: string, tauntNumber: number): string {
        const countryCode = TauntPlayback.COUNTRY_CODES.get(countryName);
        return `tau${countryCode}${pad(tauntNumber, '00')}.wav`;
    }
}
