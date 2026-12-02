"use client";

import { useEffect, useRef, useState } from "react";
import { pageTitle } from "@/lib/pageTitle";

// Upper bound on re-mounts, so two titles can never chase each other forever.
const MAX_REMOUNTS = 20;

/**
 * Document title for a client page: "<title> | UFC Betting Centre".
 *
 * React 19 hoists <title> into <head>, but document.title reads the first
 * <title> there, and Next streams the root layout's metadata <title> in after
 * hydration, inserting it ahead of ours. When that happens this re-mounts its
 * <title> (a new key), and React inserts a freshly mounted title before the
 * existing ones, so the page title wins whatever the timing.
 */
export default function PageTitle({ title }: { title?: string | null }) {
  const text = pageTitle(title);
  const ref = useRef<HTMLTitleElement>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const head = document.head;
    const ensureFirst = () => {
      if (ref.current && head.querySelector("title") !== ref.current) {
        setGeneration((g) => (g < MAX_REMOUNTS ? g + 1 : g));
      }
    };
    ensureFirst();
    const observer = new MutationObserver(ensureFirst);
    observer.observe(head, { childList: true });
    return () => observer.disconnect();
  }, []);

  return (
    <title key={`${generation}:${text}`} ref={ref}>
      {text}
    </title>
  );
}
