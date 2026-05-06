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
      ? "text-white border-b-2 border-ufc-red pb-[2px]"
      : "text-ufc-gray-2 hover:text-white transition-colors";
  }

  return (
    <nav className="border-b-2 border-white px-7 py-3.5 flex justify-between items-center">
      <div className="flex items-center gap-6">
        <Link
          href="/"
          className="font-display text-[22px] text-white tracking-wider"
        >
          UFC<span className="text-ufc-red">·</span>BC
        </Link>
        <div className="flex gap-5 font-mono text-[11px] tracking-[2px]">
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
      <div className="font-mono text-[10px] text-ufc-gray-2">
        LAST SYNC · {now}
      </div>
    </nav>
  );
}
