/**
 * Whether this tab has moved between pages inside Enhakkore since it was
 * opened, so a Back button can return to the page the person came from
 * (and only fall back to a fixed page when they arrived from outside).
 */
let moves = 0;
export const noteNavigation = () => { moves += 1; };
export const cameFromInsideApp = () => moves > 0 && typeof window !== 'undefined' && window.history.length > 1;
