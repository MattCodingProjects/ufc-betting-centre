import Link from "next/link";

export default function Navbar() {
  return (
    <nav className="bg-ufc-dark border-b-2 border-ufc-gold px-6 py-3 flex items-center gap-8">
      <Link href="/" className="text-ufc-red font-black text-xl tracking-widest">
        UFC BETTING CENTRE
      </Link>
      <Link
        href="/"
        className="text-gray-400 hover:text-white font-semibold transition-colors"
      >
        Events
      </Link>
      <Link
        href="/critics"
        className="text-gray-400 hover:text-white font-semibold transition-colors"
      >
        Critics Hub
      </Link>
    </nav>
  );
}
