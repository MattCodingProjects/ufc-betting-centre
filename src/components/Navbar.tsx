"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export default function Navbar() {
  const pathname = usePathname();
  const [now, setNow] = useState<string>("");

  useEffect(() => {
    function tick() {
      const d = new Date();
      const hh = String(d.getUTCHours()).padStart(2, "0");
      const mm = String(d.getUTCMinutes()).padStart(2, "0");
      setNow(`${hh}:${mm} GMT`);
    }
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  function navLinkClass(active: boolean) {
    return active
      ? "text-white border-b-2 border-ufc-red pb-1"
      : "text-ufc-gray-2 hover:text-white hover:underline hover:underline-offset-4 transition-colors duration-fast ease-mech";
  }

  return (
    <nav className="border-b-2 border-white px-4 sm:px-8 py-4 flex justify-between items-center">
      <div className="flex items-center gap-4 sm:gap-6">
        <Link
          href="/"
          className="font-display text-display-sm text-white"
        >
          UFC<span className="text-ufc-red">·</span>BC
        </Link>
        <div className="flex gap-3 sm:gap-6 font-mono text-label-sm">
          <Link href="/" className={navLinkClass(isActive("/") && pathname === "/")}>
            EVENTS
          </Link>
          <Link href="/parlay" className={navLinkClass(isActive("/parlay"))}>
            PARLAY
          </Link>
          <Link href="/critics" className={navLinkClass(isActive("/critics"))}>
            CRITICS
          </Link>
          <Link href="/fighters" className={navLinkClass(isActive("/fighters"))}>
            FIGHTERS
          </Link>
        </div>
      </div>
      <div className="hidden sm:block font-mono text-label-sm text-ufc-gray-2">
        LAST SYNC · {now}
      </div>
    </nav>
  );
}
