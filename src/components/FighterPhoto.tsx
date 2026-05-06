interface Props {
  src: string | null;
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
        className={`w-full h-full bg-ufc-darker flex items-center justify-center font-mono text-[10px] text-ufc-gray-2 tracking-[2px] ${className ?? ""}`}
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
