'use client';

/**
 * Print, or "Save as PDF" from the browser's print dialog. No PDF library: the page is the document.
 * The tab title is the name the PDF is saved under, so it carries today's date while printing (owner, 8 Dec 2026).
 */
export function PrintButton({ filename }: { filename?: string }) {
  const print = () => {
    const previous = document.title;
    if (filename) document.title = filename.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    window.addEventListener('afterprint', () => (document.title = previous), { once: true });
    window.print();
  };
  return (
    <button type="button" className="btn pri" onClick={print}>
      Print or save as PDF
    </button>
  );
}
