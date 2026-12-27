import { SideType } from "@/game/SideType";

export async function loadDialogBackdrop(side: SideType, convert: (file: string, palette: string) => Promise<Blob>) {
    const suffix = side === SideType.Yuri ? "y" : side === SideType.GDI ? "a" : "s";
    const file = `pudlgbg${suffix}.shp`;
    const palette = side === SideType.Yuri ? "dialogy.pal" : "dialog.pal";
    try {
        return await convert(file, palette);
    } catch (error) {
        console.warn(`Cannot load ${file} with ${palette}, keeping the menu backdrop`, error);
    }
}

export function installDialogBackdrop(style: Pick<CSSStyleDeclaration, "getPropertyValue" | "setProperty">, blob: Blob) {
    const key = "--res-dlg-bgn";
    const boot = style.getPropertyValue(key);
    const url = URL.createObjectURL(blob);
    style.setProperty(key, `url("${url}")`);
    return () => {
        style.setProperty(key, boot);
        URL.revokeObjectURL(url);
    };
}
