import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

export const MIN_LEFT_PANEL_WIDTH = 280;
const DEFAULT_LEFT_PANEL_WIDTH = 400;
const MAX_LEFT_PANEL_CAP = 800;
const RESIZE_KEY_STEP = 24;

function getMaxLeftPanelWidth(): number {
  const viewportWidth =
    typeof window !== 'undefined' ? window.innerWidth : 1280;
  return Math.max(
    MIN_LEFT_PANEL_WIDTH,
    Math.min(MAX_LEFT_PANEL_CAP, Math.floor(viewportWidth * 0.6))
  );
}

function clampLeftPanelWidth(width: number): number {
  return Math.min(getMaxLeftPanelWidth(), Math.max(MIN_LEFT_PANEL_WIDTH, width));
}

export interface UsePanelResizeResult {
  leftPanelWidth: number;
  maxLeftPanelWidth: number;
  MIN_LEFT_PANEL_WIDTH: number;
  handleResizerPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  handleResizerPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  stopResizing: (e: React.PointerEvent<HTMLDivElement>) => void;
  handleResizerKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

export function usePanelResize(
  initialWidth = DEFAULT_LEFT_PANEL_WIDTH
): UsePanelResizeResult {
  const [leftPanelWidth, setLeftPanelWidth] = useState(() =>
    clampLeftPanelWidth(initialWidth)
  );
  const [maxLeftPanelWidth, setMaxLeftPanelWidth] = useState(() =>
    getMaxLeftPanelWidth()
  );
  const isResizingRef = useRef(false);

  useEffect(() => {
    const handleWindowResize = () => {
      setMaxLeftPanelWidth(getMaxLeftPanelWidth());
      setLeftPanelWidth((prev) => clampLeftPanelWidth(prev));
    };

    window.addEventListener('resize', handleWindowResize);
    return () => {
      window.removeEventListener('resize', handleWindowResize);
      if (isResizingRef.current) {
        isResizingRef.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    };
  }, []);

  const handleResizerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isResizingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    },
    []
  );

  const handleResizerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizingRef.current) return;
      setLeftPanelWidth(clampLeftPanelWidth(e.clientX));
    },
    []
  );

  const stopResizing = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizingRef.current) return;
      isResizingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    },
    []
  );

  const handleResizerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setLeftPanelWidth((prev) => clampLeftPanelWidth(prev - RESIZE_KEY_STEP));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setLeftPanelWidth((prev) => clampLeftPanelWidth(prev + RESIZE_KEY_STEP));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setLeftPanelWidth(MIN_LEFT_PANEL_WIDTH);
      } else if (e.key === 'End') {
        e.preventDefault();
        setLeftPanelWidth(getMaxLeftPanelWidth());
      }
    },
    []
  );

  return {
    leftPanelWidth,
    maxLeftPanelWidth,
    MIN_LEFT_PANEL_WIDTH,
    handleResizerPointerDown,
    handleResizerPointerMove,
    stopResizing,
    handleResizerKeyDown,
  };
}
