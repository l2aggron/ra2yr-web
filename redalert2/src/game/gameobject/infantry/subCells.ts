/**
 * The sub-cells an infantryman can stand on. Its own module: MoveTask reads it, and an import of Infantry there
 * reaches a class that extends MoveTask before MoveTask is defined.
 */
export const SUB_CELLS = [2, 4, 3];
