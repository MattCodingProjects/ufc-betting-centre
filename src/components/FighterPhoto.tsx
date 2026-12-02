interface Props {
  src: string | null;
  /** "" when the fighter's name is rendered next to the photo (decorative). */
  alt: string;
  className?: string;
  inColor?: boolean;
}

export default function FighterPhoto({
  src,
  alt,
  className,
  inColor = false,
}: Props) {
  if (!src) {
    return (
      <div
        aria-hidden="true"
        className={`w-full h-full bg-ufc-darker flex items-center justify-center font-mono text-label-sm uppercase text-ufc-gray-2 ${className ?? ""}`}
      >
        NO PHOTO
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={`${inColor ? "color-photo" : "bw-photo"} ${className ?? ""}`}
    />
  );
}
