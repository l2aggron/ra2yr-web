import { Palette } from '../../data/Palette';
import { ShpFile } from '../../data/ShpFile';
import { ImageUtils } from '../gfx/ImageUtils';
import type { VirtualFileSystem } from '../../data/vfs/VirtualFileSystem';

export function shpToPng(vfs: VirtualFileSystem, file: string, palette: string): Promise<Blob> {
    return ImageUtils.convertShpToPng(new ShpFile(vfs.openFile(file)), new Palette(vfs.openFile(palette)));
}
