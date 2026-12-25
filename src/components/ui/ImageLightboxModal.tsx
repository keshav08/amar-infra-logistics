'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { documentKindOf, documentKindOfBytes, downloadName, type DocumentKind } from '@/lib/document-kind';
import { saveDocument } from '@/lib/share-file';
import { PdfPages } from './PdfPages';
import {
  X,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Contrast,
  RotateCcw,
  Download,
  Maximize2,
  Minimize2,
  FileText,
  Clock,
} from 'lucide-react';

type FilterMode = 'normal' | 'high_contrast' | 'invert' | 'brightness_boost';

/** A file as the viewer opens it: a photo by its address, a PDF by its bytes, or why it cannot be opened. */
type Opened = { url: string; kind?: DocumentKind; bytes?: Uint8Array; problem?: string };

const PROBLEM = {
  missing: 'This file is not in storage. Ask the person who uploaded it to attach it again.',
  offline: 'This file needs the internet to open. Check the connection and try again.',
  signedOut: 'Sign in again to open this file.',
  unreadable: 'This file cannot be shown here. Download it to open it.',
};

async function readFile(url: string): Promise<Opened> {
  try {
    const res = await fetch(url);
    if (!res.ok) return { url, problem: res.status === 401 ? PROBLEM.signedOut : res.status === 404 ? PROBLEM.missing : PROBLEM.unreadable };
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { url, kind: documentKindOfBytes(bytes), bytes };
  } catch {
    return { url, problem: PROBLEM.offline };
  }
}

export function ImageLightboxModal() {
  const { currentImage: opened, isOpen, closeLightbox } = useLightbox();
  // Which of the record's files is shown: the one tapped, until the person steps to another
  const [step, setStep] = useState<{ of: typeof opened; index: number } | null>(null);
  const files = opened?.files && opened.files.length > 1 ? opened.files : opened ? [{ url: opened.url }] : [];
  const fileIndex = step && step.of === opened ? step.index : Math.max(0, files.findIndex((f) => f.url === opened?.url));
  const fileUrl = files[fileIndex]?.url;
  const currentImage = opened && fileUrl ? { ...opened, url: fileUrl } : null;
  const showFile = (index: number) => setStep({ of: opened, index });

  const [file, setFile] = useState<Opened | null>(null);
  const current = file && file.url === fileUrl ? file : null;
  const kind = fileUrl ? (current?.kind ?? documentKindOf(fileUrl)) : undefined;
  // A photo is drawn from its address. A PDF, and a file whose address does not say what it is, is read first
  useEffect(() => {
    if (!isOpen || !fileUrl || documentKindOf(fileUrl) === 'image') return;
    let stopped = false;
    void readFile(fileUrl).then((f) => {
      if (!stopped) setFile(f);
    });
    return () => {
      stopped = true;
    };
  }, [isOpen, fileUrl]);
  // A photo that does not load: it may be a PDF under a photo's name, or the file may be gone
  const photoFailed = async () => {
    if (!fileUrl) return;
    const read = await readFile(fileUrl);
    setFile(read.kind === 'image' ? { url: fileUrl, problem: PROBLEM.unreadable } : read);
  };

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen: isOpen && Boolean(currentImage),
    onDismiss: closeLightbox,
    modalId: 'image-lightbox-modal',
    priority: 30,
  });

  const [scale, setScale] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [filterMode, setFilterMode] = useState<FilterMode>('normal');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);

  const handleZoomIn = () => {
    setScale((prev) => Math.min(prev + 0.35, 5));
  };

  const handleZoomOut = () => {
    setScale((prev) => {
      const next = Math.max(prev - 0.35, 0.5);
      if (next <= 1) setPosition({ x: 0, y: 0 });
      return next;
    });
  };

  const handleRotateCw = () => {
    setRotation((prev) => (prev + 90) % 360);
  };

  const handleRotateCcw = () => {
    setRotation((prev) => (prev - 90 + 360) % 360);
  };

  const handleReset = () => {
    setScale(1);
    setRotation(0);
    setPosition({ x: 0, y: 0 });
    setFilterMode('normal');
  };

  const cycleFilter = () => {
    setFilterMode((prev) => {
      if (prev === 'normal') return 'high_contrast';
      if (prev === 'high_contrast') return 'invert';
      if (prev === 'invert') return 'brightness_boost';
      return 'normal';
    });
  };

  // Reset transform when a new image is loaded
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      setScale(1);
      setRotation(0);
      setPosition({ x: 0, y: 0 });
      setFilterMode('normal');
    }, 0);
    return () => clearTimeout(t);
  }, [isOpen, currentImage?.url]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeLightbox();
      } else if (e.key === '+' || e.key === '=') {
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        handleZoomOut();
      } else if (e.key === 'r' || e.key === 'R') {
        handleRotateCw();
      } else if (e.key === '0') {
        handleReset();
      } else if (e.key === 'c' || e.key === 'C') {
        cycleFilter();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, scale, rotation, filterMode, closeLightbox]);

  if (!isOpen || !currentImage) return null;

  const isPdf = kind === 'pdf';

  const handleWheel = (e: React.WheelEvent) => {
    if (isPdf) return; // scrolls its pages
    e.preventDefault();
    if (e.deltaY < 0) {
      handleZoomIn();
    } else {
      handleZoomOut();
    }
  };

  // Dragging logic
  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Touch handlers for mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && scale > 1) {
      setIsDragging(true);
      setDragStart({
        x: e.touches[0].clientX - position.x,
        y: e.touches[0].clientY - position.y,
      });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isDragging || e.touches.length !== 1) return;
    setPosition({
      x: e.touches[0].clientX - dragStart.x,
      y: e.touches[0].clientY - dragStart.y,
    });
  };

  const handleTouchEnd = () => {
    setIsDragging(false);
  };

  // The file is read before it is saved, so one that cannot be had says why instead of saving nothing or an error page
  const handleDownload = async () => {
    const { url, title } = currentImage;
    const read = current?.bytes ? current : await readFile(url);
    if (!read.bytes || !read.kind) {
      setFile(read);
      return;
    }
    const name = downloadName(title, read.kind, url);
    const type = read.kind === 'pdf' ? 'application/pdf' : `image/${/\.(png|webp)$/.exec(name)?.[1] ?? 'jpeg'}`;
    await saveDocument({ name, type, bytes: read.bytes }, title ?? name);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Determine CSS filter based on filterMode
  const getFilterStyle = () => {
    switch (filterMode) {
      case 'high_contrast':
        return 'grayscale(100%) contrast(220%) brightness(105%)';
      case 'invert':
        return 'invert(100%) contrast(160%) brightness(95%) hue-rotate(180deg)';
      case 'brightness_boost':
        return 'brightness(140%) contrast(140%) saturate(120%)';
      case 'normal':
      default:
        return 'none';
    }
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-100 bg-zinc-950/95 backdrop-blur-md flex flex-col justify-between select-none overflow-hidden text-zinc-100"
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top Header Bar */}
      <div className="relative z-20 flex items-center justify-between px-3 sm:px-6 py-3 bg-zinc-900/90 border-b border-zinc-800/80 backdrop-blur-lg">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-white truncate flex items-center gap-2">
              <span>{currentImage.title || 'Site Document & Evidence'}</span>
              {filterMode !== 'normal' && (
                <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/40">
                  {filterMode.replace('_', ' ')}
                </span>
              )}
            </h3>
            {(currentImage.subtitle || currentImage.timestamp) && (
              <div className="flex items-center gap-2 text-xs text-zinc-400 truncate">
                {currentImage.subtitle && <span>{currentImage.subtitle}</span>}
                {currentImage.subtitle && currentImage.timestamp && <span>•</span>}
                {currentImage.timestamp && (
                  <span className="flex items-center gap-1 font-mono text-amber-400/90">
                    <Clock className="w-3 h-3" />
                    {currentImage.timestamp}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-all hidden sm:flex items-center justify-center"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            onClick={() => void handleDownload()}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-all flex items-center justify-center"
            title="Download Document"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            onClick={closeLightbox}
            className="px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold transition-all flex items-center gap-1.5"
            title="Back (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <button
            onClick={closeLightbox}
            className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 hover:text-white border border-rose-500/30 transition-all flex items-center justify-center"
            title="Close Lightbox (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {files.length > 1 && (
        <div className="relative z-20 flex items-center justify-center gap-3 py-2 text-sm text-zinc-200" data-testid="viewer-files">
          <button type="button" onClick={() => showFile(fileIndex - 1)} disabled={fileIndex === 0} aria-label="Previous file" className="p-2 rounded-xl bg-zinc-800 disabled:opacity-40">
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="truncate max-w-[60vw]">
            File {fileIndex + 1} of {files.length}
            {opened?.files?.[fileIndex]?.name ? `: ${opened.files[fileIndex].name}` : ''}
          </span>
          <button type="button" onClick={() => showFile(fileIndex + 1)} disabled={fileIndex === files.length - 1} aria-label="Next file" className="p-2 rounded-xl bg-zinc-800 disabled:opacity-40">
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main Viewport Stage */}
      {current?.problem ? (
        <div role="alert" data-testid="viewer-problem" className="flex-1 flex items-center justify-center p-6 text-center text-sm text-zinc-200">
          <p className="max-w-sm">{current.problem}</p>
        </div>
      ) : isPdf || !kind ? (
        <div className="relative flex-1 min-h-0 overflow-auto p-2 sm:p-6" data-testid="viewer-pdf">
          {current?.bytes ? (
            <PdfPages key={current.url} bytes={current.bytes} scale={scale} onFail={() => setFile({ url: current.url, problem: PROBLEM.unreadable })} />
          ) : (
            <p className="text-center text-sm text-zinc-300">Opening the file…</p>
          )}
        </div>
      ) : (
      <div
        className={`relative flex-1 flex items-center justify-center overflow-hidden p-2 sm:p-6 ${
          scale > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
        }`}
        onMouseDown={handleMouseDown}
        onTouchStart={handleTouchStart}
      >
        <div
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale}) rotate(${rotation}deg)`,
            transition: isDragging ? 'none' : 'transform 0.15s ease-out',
            filter: getFilterStyle(),
          }}
          className="relative max-w-full max-h-full flex items-center justify-center transition-filter duration-200"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={currentImage.url}
            alt={currentImage.title || 'Site slip evidence'}
            onError={() => void photoFailed()}
            className="max-h-[75vh] max-w-[90vw] object-contain rounded-lg shadow-2xl pointer-events-none select-none border border-zinc-800"
            draggable={false}
          />
        </div>
      </div>
      )}

      {/* Floating Toolbar Controls */}
      <div className="relative z-20 pb-4 pt-2 flex flex-col items-center gap-2 px-3">
        <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 p-1.5 rounded-2xl bg-zinc-900/90 border border-zinc-800 shadow-2xl backdrop-blur-md">
          {/* Zoom Out */}
          <button
            onClick={handleZoomOut}
            disabled={scale <= 0.5}
            className="p-2 rounded-xl hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 hover:text-white transition-all active:scale-95"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          {/* Zoom Percent indicator */}
          <button
            onClick={handleReset}
            className="px-2.5 py-1 text-xs font-mono font-bold text-amber-400 hover:text-amber-300 transition-colors"
            title="Reset Zoom & Pan (0)"
          >
            {Math.round(scale * 100)}%
          </button>

          {/* Zoom In */}
          <button
            onClick={handleZoomIn}
            disabled={scale >= 5}
            className="p-2 rounded-xl hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 hover:text-white transition-all active:scale-95"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          {!isPdf && (
            <>
          <div className="h-5 w-px bg-zinc-800 mx-1" />

          {/* Rotate Counter-Clockwise */}
          <button
            onClick={handleRotateCcw}
            className="p-2 rounded-xl hover:bg-zinc-800 text-zinc-300 hover:text-white transition-all active:scale-95"
            title="Rotate Left 90°"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {/* Rotate Clockwise */}
          <button
            onClick={handleRotateCw}
            className="p-2 rounded-xl hover:bg-zinc-800 text-zinc-300 hover:text-white transition-all active:scale-95"
            title="Rotate Right 90° (R)"
          >
            <RotateCw className="w-4 h-4" />
          </button>

          <div className="h-5 w-px bg-zinc-800 mx-1" />

          {/* Carbon Copy Contrast Filter Toggle */}
          <button
            onClick={cycleFilter}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all active:scale-95 ${
              filterMode !== 'normal'
                ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 shadow-sm'
                : 'hover:bg-zinc-800 text-zinc-300 border-transparent hover:border-zinc-700'
            }`}
            title="Toggle Slip Filter (Carbon Copy, Invert, Brightness)"
          >
            <Contrast className="w-4 h-4" />
            <span className="text-xs hidden sm:inline">
              {filterMode === 'normal' && 'Filter'}
              {filterMode === 'high_contrast' && 'High Contrast'}
              {filterMode === 'invert' && 'Inverted Neg'}
              {filterMode === 'brightness_boost' && 'Boost Brightness'}
            </span>
          </button>
            </>
          )}

          {/* Reset All */}
          <button
            onClick={handleReset}
            className="px-2.5 py-1.5 rounded-xl text-xs text-zinc-400 hover:text-white hover:bg-zinc-800 transition-all active:scale-95"
            title="Reset Transform (0)"
          >
            Reset
          </button>
        </div>

        {/* Helpful Hint on desktop */}
        <p className="text-xs text-zinc-400 hidden sm:block">
          {isPdf ? 'Scroll to read the pages • + and - to zoom • Esc to close' : 'Use mouse wheel to zoom • Drag to pan when zoomed • R to rotate • C to cycle filters • Esc to close'}
        </p>
      </div>
    </div>
  );
}

