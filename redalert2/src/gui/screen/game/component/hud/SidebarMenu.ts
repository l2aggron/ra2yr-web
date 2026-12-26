import * as THREE from "three";
import { jsx, createRef } from "@/gui/jsx/jsx";
import { MenuButton } from "@/gui/component/MenuButton";
import { UiObject } from "@/gui/UiObject";
import { HtmlContainer } from "@/gui/HtmlContainer";
import type { HtmlReactElement } from "@/gui/HtmlReactElement";
import { HtmlView } from "@/gui/jsx/HtmlView";
import { UiComponent, UiComponentProps } from "@/gui/jsx/UiComponent";
type SidebarMenuButton = {
    label: string;
    disabled?: boolean;
    tooltip?: string;
    isBottom?: boolean;
    onClick?: () => void;
};
type SidebarMenuProps = UiComponentProps & {
    buttons: SidebarMenuButton[];
    buttonImg: any;
    buttonPal?: any;
    menuHeight: number;
};
export class SidebarMenu extends UiComponent<SidebarMenuProps> {
    createUiObject(): UiObject {
        return new UiObject(new THREE.Object3D(), new HtmlContainer());
    }
    defineChildren() {
        return this.props.buttons.map((btn, idx) => this.createButton(btn, idx));
    }
    createButton(btn: SidebarMenuButton, idx: number) {
        const img = this.props.buttonImg;
        let pos = { x: 0, y: idx * img.height };
        if (btn.isBottom) {
            pos.y = this.props.menuHeight - img.height;
        }
        const box = { x: pos.x, y: pos.y, width: img.width, height: img.height };
        const spriteRef = createRef<any>();
        let label: HtmlReactElement;
        const buttonElement = () => label.getElement()?.firstElementChild as HTMLElement | null;
        const hover = (type: "mouseover" | "mouseout") =>
            buttonElement()?.dispatchEvent(new Event(type, { bubbles: true }));
        const press = () => {
            spriteRef.current.setFrame(1);
            document.addEventListener("mouseup", () => spriteRef.current.setFrame(0), { once: true, capture: true });
        };
        return jsx("fragment", null, jsx("sprite", {
            image: img,
            palette: this.props.buttonPal,
            x: pos.x,
            y: pos.y,
            ref: spriteRef,
            tooltip: btn.tooltip,
            onMouseEnter: () => hover("mouseover"),
            onMouseLeave: () => hover("mouseout"),
            onMouseDown: ({ button }: { button: number }) => {
                if (!btn.disabled && button === 0) press();
            },
            // Pointer lock targets the canvas. Use the label's click path for React and the UI sound.
            onClick: ({ button }: { button: number }) => {
                if (btn.disabled || button !== 0) return;
                buttonElement()?.click();
            },
        }), jsx(HtmlView, {
            component: MenuButton,
            innerRef: (element: HtmlReactElement) => { label = element; },
            props: {
                buttonConfig: { label: btn.label, tooltip: btn.tooltip, disabled: !!btn.disabled },
                box: { x: box.x, y: box.y, width: box.width, height: box.height },
                onMouseDown: press,
                onClick: (e: any) => {
                    btn.onClick && btn.onClick();
                },
            },
        }));
    }
}
export default SidebarMenu;
