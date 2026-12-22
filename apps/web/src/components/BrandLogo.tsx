export function BrandLogo({ size = 36 }: { size?: number }) {
  return (
    <img
      src="/icon-192.png"
      alt="Pudimcoin"
      width={size}
      height={size}
      className="rounded-xl object-contain"
    />
  );
}
