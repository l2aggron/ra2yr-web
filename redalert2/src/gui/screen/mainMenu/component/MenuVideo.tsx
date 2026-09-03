import React from "react";
import { CompositeDisposable } from "../../../../util/disposable/CompositeDisposable";
const mimeTypeMap = new Map([
    ["mp4", "video/mp4"],
    ["webm", "video/webm"],
]);
interface MenuVideoProps {
    src: string | File | undefined;
}
interface MenuVideoState {
}
export class MenuVideo extends React.Component<MenuVideoProps, MenuVideoState> {
    private el: HTMLDivElement | null = null;
    private disposables: CompositeDisposable = new CompositeDisposable();
    private disposed: boolean = false;
    private timeoutId?: number;
    constructor(props: MenuVideoProps) {
        super(props);
    }
    render() {
        const src = this.props.src;
        let url: string;
        let mimeType: string;
        if (typeof src === "string") {
            url = src;
            mimeType = mimeTypeMap.get(src.split("?")[0].split(".").pop() ?? "") ?? "video/webm";
        }
        else if (src) {
            url = URL.createObjectURL(src);
            mimeType = src.type;
            this.disposables.add(() => {
                URL.revokeObjectURL(url);
            });
        }
        else {
            url = "";
            mimeType = "video/webm";
        }
        return React.createElement("div", {
            className: "video-wrapper",
            ref: (ref) => (this.el = ref as HTMLDivElement),
            dangerouslySetInnerHTML: {
                __html: `
          <video style="outline: none;" loop playsinline muted autoplay>
              <source src="${url}" type="${mimeType}" />
          </video>
        `,
            },
        });
    }
    componentDidMount() {
        const src = this.props.src;
        const video = this.el?.querySelector("video");
        if (!src || !video) {
            console.log('[MenuVideo] No video source provided');
            return;
        }
        if (src instanceof File && window.MediaSource) {
            const errorHandler = async () => {
                console.log('[MenuVideo] Video source error, trying MediaSource fallback');
                this.applyMediaSourceFallback(video, await src.arrayBuffer());
            };
            const source = video.querySelector("source");
            if (source) {
                source.addEventListener("error", errorHandler, { once: true });
                video.addEventListener("loadeddata", () => {
                    source.removeEventListener("error", errorHandler);
                    console.log('[MenuVideo] Video loaded successfully');
                });
            }
        }
        // The menu mounts this wrapper with display:none and reveals it only
        // once the screen is entered. An autoplay that could not start while
        // the element was unrendered is never retried on reveal, which left the
        // clip parked on frame 0 with readyState 4 — loaded, visible, paused.
        // So start it here: when the data arrives, and again each time the
        // element becomes visible.
        const play = () => {
            if (!video.paused) {
                return;
            }
            video.play()?.catch((e) => console.warn('[MenuVideo] play() was rejected', e));
        };
        video.addEventListener("loadeddata", () => {
            console.log('[MenuVideo] Video data loaded');
            play();
        });
        if (video.readyState >= video.HAVE_CURRENT_DATA) {
            play();
        }
        const visibility = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                play();
            }
        });
        visibility.observe(video);
        this.disposables.add(() => visibility.disconnect());
        // Two more ways to arrive at the menu with nothing playing, neither of
        // which produces an intersection change. The launcher opens the browser
        // and the boot takes long enough to switch away from it: a tab that is
        // hidden when the clip is revealed does not start, and coming back to
        // it is a document-visibility event, not a layout one. And a browser
        // set to require a gesture before any media rejects the play() above,
        // with no further trigger on this screen. play() returns immediately
        // once it is running, so both listeners are idle after the first one
        // that works.
        const retry = () => play();
        const onVisibilityChange = () => {
            if (document.visibilityState === "visible") {
                play();
            }
        };
        document.addEventListener("visibilitychange", onVisibilityChange);
        document.addEventListener("pointerdown", retry);
        document.addEventListener("keydown", retry);
        this.disposables.add(() => {
            document.removeEventListener("visibilitychange", onVisibilityChange);
            document.removeEventListener("pointerdown", retry);
            document.removeEventListener("keydown", retry);
        });
        video.addEventListener("error", (e) => {
            console.error('[MenuVideo] Video error:', e);
        });
    }
    private async applyMediaSourceFallback(video: HTMLVideoElement, buffer: ArrayBuffer): Promise<void> {
        if (!this.disposed) {
            const mediaSource = new MediaSource();
            mediaSource.addEventListener("sourceopen", () => {
                try {
                    const sourceBuffer = mediaSource.addSourceBuffer('video/webm; codecs="vp8"');
                    sourceBuffer.mode = "sequence";
                    sourceBuffer.appendBuffer(buffer);
                    this.timeoutId = setTimeout(() => this.processNextSegment(sourceBuffer, video, buffer), 1000);
                    this.disposables.add(() => {
                        if (this.timeoutId) {
                            clearTimeout(this.timeoutId);
                        }
                    });
                }
                catch (error) {
                    if ((error as Error).name !== "NotSupportedError") {
                        console.error(error);
                    }
                    return;
                }
            });
            const objectUrl = (video.src = URL.createObjectURL(mediaSource));
            this.disposables.add(() => {
                URL.revokeObjectURL(objectUrl);
            });
        }
    }
    private processNextSegment(sourceBuffer: SourceBuffer, video: HTMLVideoElement, buffer: ArrayBuffer): void {
        try {
            if (this.disposed || !sourceBuffer || sourceBuffer.updating) {
                return;
            }
            if (!sourceBuffer.buffered) {
                console.warn('[MenuVideo] SourceBuffer has been removed from MediaSource');
                return;
            }
            if (sourceBuffer.buffered.length > 0) {
                if (sourceBuffer.buffered.end(sourceBuffer.buffered.length - 1) - video.currentTime < 10) {
                    sourceBuffer.appendBuffer(buffer);
                }
                if (video.paused) {
                    video.play()?.catch((error) => console.error(error));
                }
            }
        }
        catch (error) {
            console.error('[MenuVideo] Error in processNextSegment:', error);
            return;
        }
        if (!this.disposed) {
            this.timeoutId = setTimeout(() => this.processNextSegment(sourceBuffer, video, buffer), 1000);
        }
    }
    componentWillUnmount() {
        this.disposables.dispose();
        this.disposed = true;
    }
}
