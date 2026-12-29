'use client';

import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Shows email HTML without running anything in it: the frame is sandboxed with scripts off. It grows to fit
 * its content (same-origin lets the page read the height; scripts stay blocked).
 */
export function HtmlFrame({ html, title, className, width, maxHeight }: { html: string; title: string; className?: string; width?: number; maxHeight?: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(200);
  const fit = () => {
    const doc = ref.current?.contentDocument;
    if (!doc) return;
    const h = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
    setHeight(maxHeight ? Math.min(h, maxHeight) : h);
  };
  return (
    <iframe
      ref={ref}
      title={title}
      sandbox="allow-same-origin"
      srcDoc={html}
      onLoad={fit}
      referrerPolicy="no-referrer"
      className={cn('block border-0 bg-white', className)}
      style={{ height, width: width ?? '100%', maxWidth: '100%' }}
    />
  );
}
