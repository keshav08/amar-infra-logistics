'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Pages drawn at most: a scan of more than this is downloaded instead of filling a phone's memory. */
const MAX_PAGES = 30;
/** Widest a page is drawn, in device pixels: sharp when zoomed, within what a phone's canvas can hold. */
const MAX_PAGE_PIXELS = 2000;

/**
 * What the reader fetches when a PDF needs it, copied from pdfjs-dist into public/pdfjs (a test keeps the copy the same as
 * the package). A scanner's black-and-white or JPEG 2000 pages cannot be read without them, and came out blank.
 */
const readerFiles = (folder: 'wasm' | 'standard_fonts' | 'iccs') => new URL(`/pdfjs/${folder}/`, window.location.origin).toString();

/** The PDF reader, loaded only when a PDF is opened. The "legacy" build runs on the older phones at the sites too. */
async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  return pdfjs.getDocument({ data: bytes, wasmUrl: readerFiles('wasm'), standardFontDataUrl: readerFiles('standard_fonts'), iccUrl: readerFiles('iccs') }).promise as Promise<PDFDocumentProxy>;
}

function PdfPage({ doc, number }: { doc: PDFDocumentProxy; number: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stopped = false;
    let task: { cancel: () => void } | undefined;
    void (async () => {
      const page = await doc.getPage(number);
      const canvas = ref.current;
      if (stopped || !canvas) return;
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_PAGE_PIXELS / Math.max(natural.width, natural.height) });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const render = page.render({ canvas, viewport });
      task = render;
      await render.promise;
      if (!stopped) canvas.dataset.drawn = 'true';
    })().catch(() => {
      // Closed while the page was being drawn
    });
    return () => {
      stopped = true;
      task?.cancel();
    };
  }, [doc, number]);
  return <canvas ref={ref} data-testid="pdf-page" aria-label={`Page ${number}`} role="img" className="block w-full h-auto bg-white rounded-lg shadow-2xl" />;
}

/**
 * A PDF's pages, one under another, drawn by the app itself: Chrome cannot show a PDF as a picture, and Android's
 * Chrome cannot show one inside a page at all.
 */
export function PdfPages({ bytes, scale, onFail }: { bytes: Uint8Array; scale: number; onFail: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const failRef = useRef(onFail);
  useEffect(() => {
    failRef.current = onFail;
  });
  useEffect(() => {
    let stopped = false;
    let opened: PDFDocumentProxy | undefined;
    // The reader takes the bytes over, so it is given a copy
    openPdf(bytes.slice())
      .then((d) => {
        opened = d;
        if (stopped) void d.loadingTask.destroy();
        else setDoc(d);
      })
      .catch(() => {
        if (!stopped) failRef.current();
      });
    return () => {
      stopped = true;
      void opened?.loadingTask.destroy();
    };
  }, [bytes]);

  if (!doc) return <p className="text-sm text-zinc-300">Opening the PDF…</p>;
  const shown = Math.min(doc.numPages, MAX_PAGES);
  return (
    <div className="mx-auto space-y-3" style={{ width: `${scale * 100}%`, maxWidth: `${scale * 56}rem` }}>
      {Array.from({ length: shown }, (_, i) => (
        <PdfPage key={i} doc={doc} number={i + 1} />
      ))}
      {doc.numPages > shown && <p className="text-center text-sm text-zinc-300">Showing {shown} of {doc.numPages} pages. Download the file to read the rest.</p>}
    </div>
  );
}
