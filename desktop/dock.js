'use strict';

// Geometry for the assistant view that is embedded in the GeoGebra window.
//
// The renderer reports the free area below the Algebra input in CSS pixels.
// Electron view bounds are whole device-independent pixels, so the edges are
// rounded once here and the result is clamped to the window content.

// Below this height the panel would only show its toolbar and composer, so the
// GeoGebra window is left alone instead.
const MIN_DOCK_HEIGHT = 120;

function dockBounds(anchor, content) {
  if (!anchor || !content) {
    return null;
  }
  const x = Number(anchor.x);
  const y = Number(anchor.y);
  const width = Number(anchor.width);
  const height = Number(anchor.height);
  const contentWidth = Number(content.width);
  const contentHeight = Number(content.height);
  if (![x, y, width, height, contentWidth, contentHeight].every(Number.isFinite)) {
    return null;
  }
  if (width <= 0 || height <= 0 || contentWidth <= 0 || contentHeight <= 0) {
    return null;
  }

  const left = Math.min(Math.max(0, Math.round(x)), Math.round(contentWidth) - 1);
  const top = Math.min(Math.max(0, Math.round(y)), Math.round(contentHeight) - 1);
  const right = Math.min(Math.max(left + 1, Math.round(x + width)), Math.round(contentWidth));
  const bottom = Math.min(Math.max(top + 1, Math.round(y + height)), Math.round(contentHeight));
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

module.exports = { MIN_DOCK_HEIGHT, dockBounds };
